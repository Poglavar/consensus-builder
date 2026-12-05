// Unit tests for frontend/js/record-about.js: the reader's summary at the top of a vote's, an
// agreement's and a plan's panel, and the view of the check a vote records (street code or mansard
// eligibility), over records shaped like the published Strong Suburbs, Create Mews and Living
// Tradition example votes. Rendered with the real English dictionary.
import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { createRequire } from 'node:module';
import { testI18n } from './helpers/i18n.js';

const require = createRequire(import.meta.url);
const about = require('../../frontend/js/record-about.js');
const i18n = testI18n();
const tr = (key, fallback, params = {}) => {
    const value = i18n.t(key, params);
    return value && value !== key ? value : fallback;
};

const PLAN_CID = 'bafkreidvri22dstdworpngdnpaeh4tyobnff6cbsenpawljlzmt5i7mewa';
const house = (way, unknown) => ({ kind: 'existing', index: way, design: 0, factId: `osm:way/${way}`, failing: [], unknown, excluded: [], verdict: 'unknown' });
// The Strong Suburbs street vote: every building's check is still unknown.
const strongSuburbs = {
    rule: { id: 'gb-street-vote-strong-suburbs', version: '2026-11-27' },
    street: { name: 'Calbourne Avenue', part: 'segment', side: 'both', osmWayIds: ['7413430'],
        from: { kind: 'branch', names: ['Coronation Drive'], point: [0.2017126, 51.5460014] },
        to: { kind: 'branch', names: ['Maylands Avenue'], point: [0.2033362, 51.5490836] } },
    codeHashes: ['a', 'b', 'c', 'd', 'e'], households: [['a', 'b'], ['c'], ['d', 'e']],
    streetCode: { set: { id: 'gb-strong-suburbs-street-code', version: '2021' }, street: null, planCid: PLAN_CID, checkedAt: '2026-11-28T16:43:26.580Z',
        buildings: [house(556530899, ['ssPre1918', 'ssLightPlanes']), house(556530900, ['ssCeilingMin'])] }
};
// The Create Mews block vote: new buildings that break only planes their neighbours may waive.
const createMews = {
    rule: { id: 'gb-block-vote-create-mews', version: '2026-11-27' },
    block: { parcelSourceId: 'gb', parcelIds: ['p1', 'p2', 'p3'] },
    codeHashes: ['a', 'b'],
    streetCode: { set: { id: 'gb-create-mews-block-code', version: '2022' }, street: null, planCid: PLAN_CID, checkedAt: '2026-11-28T16:11:03.430Z',
        buildings: [0, 1].map(design => ({ kind: 'new', index: 0, design, factId: null, failing: ['cmPlotPlane', 'cmPrivacyPlane'],
            unknown: ['cmTallest'], excluded: [], verdict: 'waivable' })) }
};
// The Living Tradition street vote records the eligibility of each covered house, by paragraph.
const livingTradition = {
    rule: { id: 'gb-street-vote-living-tradition', version: '2026-11-27' },
    codeHashes: ['a', 'b', 'c'],
    eligibility: { set: { id: 'gb-living-tradition-mansards', version: '2026-11-27' }, checkedAt: '2026-11-30T10:50:00.000Z',
        houses: [{ id: 'osm:way/71340995', verdict: 'eligible', failing: [], unknown: [] },
            { id: 'osm:way/71340998', verdict: 'ineligible', failing: ['17.2'], unknown: ['17.5'] }] }
};

describe('the recorded check of a vote', () => {
    it('groups a check whose every building is unknown, with each building\'s unknown tests by paragraph', () => {
        const check = about.recordedCheck(strongSuburbs);
        expect(check).toMatchObject({ kind: 'streetCode', set: { id: 'gb-strong-suburbs-street-code' }, total: 2,
            counts: { meets: 0, breaks: 0, excluded: 0, unknown: 2, waivable: 0 } });
        expect(check.groups.map(group => group.verdict)).toEqual(['unknown']);
        expect(check.groups[0].buildings[0].unknown).toEqual([{ id: 'ssPre1918', cite: '13' }, { id: 'ssLightPlanes', cite: '35' }]);
        // The opening names the code and the number of buildings; only the verdicts that occur are counted.
        expect(about.checkSentence(check, tr)).toBe('Checked against Strong Suburbs street code on 28 Nov 2026 (buildings: 2):');
        expect(about.verdictCounts(check, tr)).toEqual([['unknown', 'Not known yet: 2']]);
        expect(about.waiversSentence(check, tr)).toBe('');
    });

    it('says how many buildings meet the code only if neighbours waive, and which tests they fail', () => {
        const check = about.recordedCheck(createMews);
        expect(check.counts).toMatchObject({ waivable: 2, meets: 0 });
        // No "0 of 2 buildings meet the code": the reader is told what the neighbours are asked to waive.
        expect(about.checkSentence(check, tr)).toBe('Checked against Create Mews block plan code on 28 Nov 2026 (buildings: 2):');
        expect(about.verdictCounts(check, tr)).toEqual([['waivable', 'Meets the code if neighbours waive: 2']]);
        expect(check.waivers).toEqual([{ id: 'cmPlotPlane', cite: '26e', buildings: 2 }, { id: 'cmPrivacyPlane', cite: '26f', buildings: 2 }]);
        expect(about.waiversSentence(check, tr)).toBe('Neighbours’ waivers needed: 26e Under the 70° planes from the other plots (2); 26f Under the 40° privacy planes from the other plots (2).');
        const $ = load(about.aboutHtml(about.aboutOf({ voting: createMews }), tr));
        expect($('[data-record-about-verdicts] li').map((_, li) => $(li).text()).get()).toEqual(['Meets the code if neighbours waive: 2']);
        expect($('[data-record-about-waivers]').text()).toContain('26e Under the 70° planes from the other plots (2)');
        const group = $('[data-record-about-buildings] li[data-verdict="waivable"]');
        expect(group.find('> strong').text()).toBe('Meets the code if neighbours waive (2)');
        const first = group.find('.record-about__buildings > li').first();
        expect(first.find('> span').text()).toBe('New building 1 of design 1');
        expect(first.find('.record-about__tests li').map((_, li) => $(li).text()).get()).toEqual([
            'needs a neighbour’s waiver: 26e Under the 70° planes from the other plots; 26f Under the 40° privacy planes from the other plots',
            'unknown 26h At most 9 m above the block’s tallest building']);
    });

    it('shows a mansard vote\'s houses by eligibility, with the conditions a house fails or leaves unknown', () => {
        const check = about.recordedCheck(livingTradition);
        expect(check).toMatchObject({ kind: 'eligibility', total: 2, counts: { eligible: 1, ineligible: 1, unknown: 0 } });
        expect(check.groups.map(group => group.verdict)).toEqual(['ineligible', 'eligible']);
        expect(check.groups[0].buildings[0].failing).toEqual([{ id: 'parapet', cite: '17.2' }]);
        expect(about.checkSentence(check, tr)).toBe('Checked against Mansard storey (Living Tradition) on 30 Nov 2026 (buildings: 2):');
        expect(about.verdictCounts(check, tr)).toEqual([['eligible', 'Eligible: 1'], ['ineligible', 'Not eligible: 1']]);
        const $ = load(about.aboutHtml(about.aboutOf({ voting: livingTradition }), tr));
        const failing = $('li[data-verdict="ineligible"] .record-about__buildings > li');
        expect(failing.find('> span').text()).toBe('Building way/71340998');
        expect(failing.find('.record-about__tests').text()).toContain('fails 17.2 Parapet along the whole street front');
        expect(failing.find('.record-about__tests').text()).toContain('unknown 17.5 At least two storeys');
        expect($('li[data-verdict="eligible"] > strong').text()).toBe('Eligible (1)');
    });

    it('has nothing to show for a vote without a recorded check or with an unknown code', () => {
        expect(about.recordedCheck({ codeHashes: ['a'] })).toBeNull();
        expect(about.recordedCheck(null)).toBeNull();
        expect(about.recordedCheck({ streetCode: { ...strongSuburbs.streetCode, set: { id: 'no-such-code', version: '1' } } })).toBeNull();
        // A published record is anyone's content: rows that are not rows and lists that are not lists read as empty.
        const odd = about.recordedCheck({ streetCode: { ...strongSuburbs.streetCode, buildings: [null, 'x', { verdict: 'breaks', failing: 'ssDetached', unknown: null }] } });
        expect(odd.total).toBe(1);
        expect(odd.groups).toEqual([{ verdict: 'breaks', buildings: [expect.objectContaining({ failing: [], excluded: [], unknown: [] })] }]);
        expect(about.aboutHtml(about.aboutOf({ voting: { codeHashes: ['a'], streetCode: { ...strongSuburbs.streetCode, buildings: [null] } } }))).toContain('data-record-about-check');
        const $ = load(about.aboutHtml(about.aboutOf({ voting: { codeHashes: ['a'] } }), tr));
        expect($('[data-record-about-check]')).toHaveLength(0);
        expect($('[data-record-about-buildings]')).toHaveLength(0);
    });
});

describe('the reader\'s summary', () => {
    const plan = { cid: PLAN_CID, content: { title: 'Calbourne Avenue mansards', designCids: ['d1', 'd2'], codes: [{ id: 'gb-strong-suburbs-street-code', version: '2021' }] } };

    it('tells a vote\'s reader what is proposed, where, who votes, under whose code and how it is decided', () => {
        const description = 'Strong Suburbs street code: a mansard storey on each house of Calbourne Avenue. Example scheme; the residents and votes are made up.';
        const $ = load(about.aboutHtml(about.aboutOf({ designs: [{ description }, { description: ` ${description} ` }], plan, voting: strongSuburbs,
            deadline: '2027-01-31T12:00:00.000Z' }), tr));
        // Exact duplicates are shown once.
        expect($('[data-record-about-description]').map((_, p) => $(p).text()).get()).toEqual([description]);
        expect($('[data-record-about-place]').text()).toBe('Street: Calbourne Avenue · Between Coronation Drive and Maylands Avenue · Both sides');
        expect($('[data-record-about-voters]').text()).toBe('5 residents in 3 households hold a voting code.');
        expect($('[data-record-about-terms]')).toHaveLength(0);
        // Agreement terms: the same vote with no codes says nobody holds one, in place of the voters.
        const terms = load(about.aboutHtml(about.aboutOf({ plan, voting: { ...strongSuburbs, codeHashes: [], households: undefined } }), tr));
        expect(terms('[data-record-about-voters]')).toHaveLength(0);
        expect(terms('[data-record-about-terms]').text()).toBe('Agreement terms: nobody holds a voting code yet.');
        expect(terms('[data-record-about-rule]').text()).toBe('Ballot rule: Street vote — Strong Suburbs');
        // The code the plan claims and the code its check was made under are one line.
        expect($('[data-record-about-code]')).toHaveLength(1);
        expect($('[data-record-about-code]').text()).toContain('Rules: Strong Suburbs street code');
        expect($('[data-record-about-code] a').attr('href')).toBe('https://policyexchange.org.uk/wp-content/uploads/2022/10/Strong-Suburbs.pdf');
        expect($('[data-record-about-check]').text()).toBe('Checked against Strong Suburbs street code on 28 Nov 2026 (buildings: 2):');
        expect($('[data-record-about-verdicts] li').map((_, li) => $(li).text()).get()).toEqual(['Not known yet: 2']);
        expect($('[data-record-about-waivers]')).toHaveLength(0);
        expect($('[data-record-about-buildings] summary').text()).toBe('How each building fares');
        expect($('[data-record-about-rule]').text()).toBe('Ballot rule: Street vote — Strong Suburbs');
        expect($('[data-record-about-rule-source]').text()).toContain('at least 60% of votes cast in favour');
        expect($('[data-record-about-rule-source] a').text()).toBe('Policy Exchange, Strong Suburbs (2021), paras 2 and 4, p. 39');
        expect($('[data-record-about-deadline]').text()).toBe('Deadline: 31 Jan 2027');
        // The order a reader meets them in.
        expect($('[data-record-about] > *').map((_, el) => Object.keys(el.attribs).find(name => name.startsWith('data-record-about')) || el.tagName).get())
            .toEqual(['data-record-about-description', 'data-record-about-place', 'data-record-about-voters', 'data-record-about-code', 'data-record-about-check',
                'data-record-about-verdicts', 'data-record-about-buildings', 'data-record-about-rule', 'data-record-about-rule-source', 'data-record-about-deadline']);
    });

    it('names the block of a block vote', () => {
        const $ = load(about.aboutHtml(about.aboutOf({ voting: createMews }), tr));
        expect($('[data-record-about-place]').text()).toBe('The vote covers the block of 3 plots that holds the plan’s land.');
        expect($('[data-record-about-voters]').text()).toBe('2 residents in 2 households hold a voting code.');
    });

    it('shows three descriptions and puts the rest in a disclosure', () => {
        const designs = ['One', 'Two', 'Three', 'Four', 'Five'].map(description => ({ description }));
        const $ = load(about.aboutHtml(about.aboutOf({ designs, plan }), tr));
        expect($('[data-record-about] > [data-record-about-description]').map((_, p) => $(p).text()).get()).toEqual(['One', 'Two', 'Three']);
        expect($('[data-record-about] > details summary').text()).toBe('More descriptions (2)');
        expect($('[data-record-about] > details [data-record-about-description]').map((_, p) => $(p).text()).get()).toEqual(['Four', 'Five']);
    });

    it('stands in for missing descriptions with the plan\'s title and designs, and gives a plan no vote lines', () => {
        const $ = load(about.aboutHtml(about.aboutOf({ designs: [{ description: '' }, {}], plan }), tr));
        expect($('[data-record-about-plan]').text()).toBe('Plan: Calbourne Avenue mansards · Designs in the plan: 2');
        expect($('[data-record-about-code]').text()).toContain('Strong Suburbs street code');
        for (const hook of ['place', 'voters', 'check', 'rule', 'deadline']) expect($(`[data-record-about-${hook}]`)).toHaveLength(0);
    });

    it('shows nothing for a record with no description, no code and no vote', () => {
        expect(about.aboutHtml(about.aboutOf({ designs: [{ description: '  ' }], plan: { cid: PLAN_CID, content: { title: 'Plan', designCids: ['d1'] } } }), tr)).toBe('');
        expect(about.aboutHtml(about.aboutOf({}), tr)).toBe('');
    });

    it('escapes authored text', () => {
        const html = about.aboutHtml(about.aboutOf({ designs: [{ description: '<img src=x onerror=alert(1)>' }] }), tr);
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).not.toContain('<img');
    });
});
