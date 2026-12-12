// The short "about" block at the top of a vote's, an agreement's and a plan's panel: what is proposed
// (its designs' own descriptions), where a vote is held and who holds a code, under whose code, the
// check the vote records of it, and how the vote is decided. Everything comes from the record as it
// stands: the recorded check is shown, never recomputed, and nothing is read from the network.
// window.RecordAbout; backend/test/record-about.test.js covers the pure view model and its HTML.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') root.RecordAbout = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const eligibilityApi = () => root.BuildingEligibility || (typeof require === 'function' ? require('./planning/eligibility.js') : null);
    const rulesApi = () => root.CommunityBallotRules || (typeof require === 'function' ? require('./community/ballot-rules.js') : null);
    const formatApi = () => root.CbFormat || (typeof require === 'function' ? require('./format.js') : null);
    const streetsApi = () => root.StreetPicker || (typeof require === 'function' ? require('./streets/street-picker.js') : null);

    function t(key, fallback, params = {}) {
        let value = null;
        try {
            if (root.i18n && typeof root.i18n.t === 'function') {
                value = root.i18n.t(key, params);
                if (value === key) value = null;
            }
        } catch (error) {
            console.warn('[record-about] Using the fallback label for', key, error);
        }
        return String(value || fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }
    const esc = value => String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // The order a reader meets the verdicts in: what holds the vote back first, what passes last.
    const CODE_ORDER = ['breaks', 'excluded', 'waivable', 'unknown', 'meets'];
    const HOUSE_ORDER = ['ineligible', 'unknown', 'eligible'];
    // The order the counts are read in: what stands as drawn first, then what a neighbour or a fact still decides.
    const CODE_COUNT_ORDER = ['meets', 'waivable', 'unknown', 'breaks', 'excluded'];
    const HOUSE_COUNT_ORDER = ['eligible', 'unknown', 'ineligible'];
    const MAX_SHOWN_DESCRIPTIONS = 3;

    // The designs' authored descriptions, trimmed, each exact text once, in the designs' order.
    function descriptions(designs) {
        const seen = new Set();
        for (const design of designs || []) {
            const text = typeof design?.description === 'string' ? design.description.trim() : '';
            if (text) seen.add(text);
        }
        return [...seen];
    }

    /**
     * The check a vote records of the code it is held under, as a view model: the street code check
     * (`voting.streetCode`, planning/eligibility.js codeEvidence) or the eligibility check
     * (`voting.eligibility`, evidence). Each building carries the tests it fails, is excluded by or
     * leaves unknown, by id and paragraph. Null without a recorded check or with an unknown rule set.
     */
    function recordedCheck(voting) {
        const E = eligibilityApi();
        // The record is public content: a check that is not shaped as one reads as empty, never throws.
        const list = value => (Array.isArray(value) ? value : []);
        const rows = value => list(value).filter(row => row && typeof row === 'object');
        const group = (order, buildings) => order.map(verdict => ({ verdict, buildings: buildings.filter(row => row.verdict === verdict) }))
            .filter(row => row.buildings.length);
        const counts = (order, buildings) => Object.fromEntries(order.map(verdict => [verdict, buildings.filter(row => row.verdict === verdict).length]));
        const code = voting && voting.streetCode;
        if (code && code.set && Array.isArray(code.buildings)) {
            const set = E.get(code.set.id, code.set.version);
            if (!set) return null;
            const byId = id => ({ id, cite: set.tests.find(test => test.id === id)?.cite || '' });
            const buildings = rows(code.buildings).map(row => ({ verdict: row.verdict, factId: row.factId || null, kind: row.kind, design: row.design, index: row.index,
                failing: list(row.failing).map(byId), excluded: list(row.excluded).map(byId), unknown: list(row.unknown).map(byId) }));
            // The tests a neighbour may waive that some building fails, in the code's order, with how many buildings fail each.
            const waivers = set.tests.filter(test => test.effect === 'waivable')
                .map(test => ({ id: test.id, cite: test.cite || '', buildings: buildings.filter(row => row.failing.some(failed => failed.id === test.id)).length }))
                .filter(test => test.buildings);
            return { kind: 'streetCode', set: { id: set.id, version: set.version, name: set.text?.name || set.id }, checkedAt: code.checkedAt || null, total: buildings.length,
                counts: counts(CODE_ORDER, buildings), groups: group(CODE_ORDER, buildings), waivers };
        }
        const houses = voting && voting.eligibility;
        if (houses && houses.set && Array.isArray(houses.houses)) {
            const set = E.get(houses.set.id, houses.set.version);
            if (!set) return null;
            // The eligibility record names its tests by paragraph (17.2); the label is the test's.
            const byCite = cite => ({ id: set.tests.find(test => test.cite === cite)?.id || null, cite });
            const buildings = rows(houses.houses).map(row => ({ verdict: row.verdict, factId: row.id || null, kind: 'existing',
                failing: list(row.failing).map(byCite), excluded: [], unknown: list(row.unknown).map(byCite) }));
            return { kind: 'eligibility', set: { id: set.id, version: set.version, name: set.text?.name || set.id }, checkedAt: houses.checkedAt || null, total: buildings.length,
                counts: counts(HOUSE_ORDER, buildings), groups: group(HOUSE_ORDER, buildings), waivers: [] };
        }
        return null;
    }

    /**
     * What a reader is told about a record before anything else. `designs`: the plan's design records
     * (each with its `description`); `plan`: { cid, content } or null; `voting`: the vote's voting
     * record, or null when the record is not a vote; `deadline`: the vote's deadline (ISO) or null.
     */
    function aboutOf({ designs = [], plan = null, voting = null, deadline = null } = {}) {
        const E = eligibilityApi(), R = rulesApi();
        const check = recordedCheck(voting);
        // The codes the plan claims, then the one the vote's check was made under, each once.
        const claimed = [...(plan?.content?.codes || []), ...(check ? [check.set] : [])];
        const codes = [];
        for (const ref of claimed) {
            const set = ref && E.get(ref.id, ref.version);
            if (set && !codes.some(row => row.id === set.id)) codes.push({ id: set.id, version: set.version, source: set.source || null, fallback: set.text?.name || set.id });
        }
        const content = plan?.content || null;
        const vote = voting ? {
            street: voting.street || null,
            blockPlots: voting.block && Array.isArray(voting.block.parcelIds) ? voting.block.parcelIds.length : null,
            residents: Array.isArray(voting.codeHashes) ? voting.codeHashes.length : 0,
            // Agreement terms: the vote's rule with no voting codes yet (community/voting.js isTerms).
            terms: Array.isArray(voting.codeHashes) && voting.codeHashes.length === 0,
            households: Array.isArray(voting.codeHashes) ? R.householdsOf(voting).length : 0,
            rule: voting.rule ? R.get(voting.rule.id, voting.rule.version) : null,
            deadline: deadline || null
        } : null;
        return {
            descriptions: descriptions(designs),
            plan: content ? { title: content.title || '', designs: Array.isArray(content.designCids) ? content.designCids.length : (designs || []).length } : null,
            vote, codes, check
        };
    }

    // A building of a recorded check by the editor's words: its OpenStreetMap way, or a new building of a design.
    function buildingName(row, tr = t) {
        if (row.factId) return tr('voting.eligibility.house', 'Building {{id}}', { id: String(row.factId).replace(/^osm:/, '') });
        if (row.kind === 'new' && Number.isInteger(row.index) && Number.isInteger(row.design)) {
            return tr('voting.streetCode.newBuilding', 'New building {{index}} of design {{design}}', { index: row.index + 1, design: row.design + 1 });
        }
        return tr('voting.eligibility.house', 'Building {{id}}', { id: '?' });
    }

    // Literal keys, so the locale coverage test sees each one.
    const CODE_VERDICT = {
        meets: tr => tr('voting.streetCode.verdict.eligible', 'Meets the code'), breaks: tr => tr('voting.streetCode.verdict.ineligible', 'Breaks the code'),
        excluded: tr => tr('voting.streetCode.verdict.excluded', 'Excluded by the code'), unknown: tr => tr('voting.streetCode.verdict.unknown', 'Not known yet'),
        waivable: tr => tr('voting.streetCode.verdict.waivable', 'Meets the code if neighbours waive')
    };
    const HOUSE_VERDICT = {
        eligible: tr => tr('voting.eligibility.verdict.eligible', 'Eligible'), ineligible: tr => tr('voting.eligibility.verdict.ineligible', 'Not eligible'),
        unknown: tr => tr('voting.eligibility.verdict.unknown', 'Unknown')
    };

    // A code's and its tests' names, in the building card's words (planningViews.eligibility.*).
    const planningText = (key, fallback, tr) => tr(`planningViews.eligibility.${key}`, fallback);
    const testText = (test, tr) => [test.cite, test.id ? planningText(`test.${test.id}`, test.id, tr) : ''].filter(Boolean).join(' ');

    function testsText(tests, tr) {
        return tests.map(test => testText(test, tr)).join('; ');
    }

    // The line that opens the recorded check: the code it was made against by name, when, and of how many buildings.
    function checkSentence(check, tr = t) {
        const params = { code: planningText(`set.${check.set.id}`, check.set.name, tr), total: check.total,
            date: check.checkedAt ? formatApi().formatDate(check.checkedAt) : '' };
        return params.date ? tr('recordAbout.checked', 'Checked against {{code}} on {{date}} (buildings: {{total}}):', params)
            : tr('recordAbout.checkedUndated', 'Checked against {{code}} (buildings: {{total}}):', params);
    }

    // How many buildings stand under each verdict that occurs (none is listed with a zero), as [verdict, text].
    function verdictCounts(check, tr = t) {
        const street = check.kind === 'streetCode';
        const words = street ? CODE_VERDICT : HOUSE_VERDICT;
        return (street ? CODE_COUNT_ORDER : HOUSE_COUNT_ORDER).filter(verdict => check.counts[verdict])
            .map(verdict => [verdict, `${words[verdict](tr)}: ${check.counts[verdict]}`]);
    }

    // What the neighbours are asked to waive: each waivable test some building fails, with the number of buildings.
    function waiversSentence(check, tr = t) {
        if (!check.waivers.length) return '';
        return tr('recordAbout.waivers', 'Neighbours’ waivers needed: {{tests}}.',
            { tests: check.waivers.map(test => `${testText(test, tr)} (${test.buildings})`).join('; ') });
    }

    // Each building of the recorded check, grouped by verdict, with what it fails, is excluded by or leaves unknown.
    function buildingsHtml(check, tr = t) {
        const words = check.kind === 'streetCode' ? CODE_VERDICT : HOUSE_VERDICT;
        const waivable = new Set(check.waivers.map(test => test.id));
        const lists = row => [
            row.failing.some(test => !waivable.has(test.id)) ? tr('voting.eligibility.fails', 'fails {{tests}}', { tests: testsText(row.failing.filter(test => !waivable.has(test.id)), tr) }) : '',
            row.failing.some(test => waivable.has(test.id)) ? tr('recordAbout.needsWaiver', 'needs a neighbour’s waiver: {{tests}}', { tests: testsText(row.failing.filter(test => waivable.has(test.id)), tr) }) : '',
            row.excluded.length ? tr('recordAbout.excludedBy', 'excluded by {{tests}}', { tests: testsText(row.excluded, tr) }) : '',
            row.unknown.length ? tr('voting.eligibility.missingFacts', 'unknown {{tests}}', { tests: testsText(row.unknown, tr) }) : ''
        ].filter(Boolean);
        return `<details class="agreement-panel-disclosure" data-record-about-buildings><summary>${esc(tr('recordAbout.buildings', 'How each building fares'))}</summary>`
            + `<ul class="record-about__groups">${check.groups.map(group => `<li data-verdict="${esc(group.verdict)}"><strong>${esc(`${words[group.verdict](tr)} (${group.buildings.length})`)}</strong>`
                + `<ul class="record-about__buildings">${group.buildings.map(row => {
                    const items = lists(row);
                    return `<li><span>${esc(buildingName(row, tr))}</span>`
                        + (items.length ? `<ul class="record-about__tests">${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : '') + '</li>';
                }).join('')}</ul></li>`).join('')}</ul></details>`;
    }

    /**
     * The block's HTML, or '' when the record has nothing to say: no description, no code and no vote.
     * Without a description, a line built from the plan (its title and number of designs) stands in.
     */
    function aboutHtml(about, tr = t) {
        if (!about || (!about.descriptions.length && !about.codes.length && !about.vote)) return '';
        const line = (text, hook) => `<p class="agreement-panel-meta" ${hook}>${esc(text)}</p>`;
        const shown = about.descriptions.slice(0, MAX_SHOWN_DESCRIPTIONS), rest = about.descriptions.slice(MAX_SHOWN_DESCRIPTIONS);
        const proposal = shown.length
            ? shown.map(text => `<p data-record-about-description>${esc(text)}</p>`).join('')
                + (rest.length ? `<details class="agreement-panel-disclosure"><summary>${esc(tr('recordAbout.moreDescriptions', 'More descriptions ({{count}})', { count: rest.length }))}</summary>`
                    + rest.map(text => `<p data-record-about-description>${esc(text)}</p>`).join('') + '</details>' : '')
            : about.plan ? `<p data-record-about-plan>${esc(`${tr('designMemberships.plan', 'Plan')}: ${about.plan.title} · ${tr('agreement.panel.designs', 'Designs in the plan')}: ${about.plan.designs}`)}</p>` : '';
        const vote = about.vote;
        const place = !vote ? ''
            : vote.street ? line(tr('voting.streetCovered', 'Street: {{street}}', { street: streetsApi().referenceLabel(vote.street) }), 'data-record-about-place')
                : Number.isInteger(vote.blockPlots) ? line(tr('voting.block.named', 'The vote covers the block of {{count}} plots that holds the plan’s land.', { count: vote.blockPlots }), 'data-record-about-place') : '';
        const voters = vote && vote.residents ? line(tr('recordAbout.voters', '{{residents}} residents in {{households}} households hold a voting code.',
            { residents: formatApi().formatNumber(vote.residents), households: formatApi().formatNumber(vote.households) }), 'data-record-about-voters')
            : vote && vote.terms ? line(tr('recordAbout.terms', 'Agreement terms: nobody holds a voting code yet.'), 'data-record-about-terms') : '';
        const codes = about.codes.map(code => `<p class="agreement-panel-meta" data-record-about-code="${esc(code.id)}">${esc(tr('recordAbout.rules', 'Rules: {{code}}',
            { code: planningText(`set.${code.id}`, code.fallback, tr) }))}`
            + (code.source?.url ? ` <a class="cb-link cb-link--external" href="${esc(code.source.url)}" target="_blank" rel="noopener">${esc(code.source.label)}</a>` : '') + '</p>').join('');
        const waivers = about.check ? waiversSentence(about.check, tr) : '';
        const check = about.check ? line(checkSentence(about.check, tr), 'data-record-about-check')
            + `<ul class="record-about__verdicts" data-record-about-verdicts>${verdictCounts(about.check, tr).map(([verdict, text]) => `<li data-verdict="${esc(verdict)}">${esc(text)}</li>`).join('')}</ul>`
            + (waivers ? line(waivers, 'data-record-about-waivers') : '') + buildingsHtml(about.check, tr) : '';
        const rule = vote && vote.rule
            ? line(`${tr('voting.rule', 'Ballot rule')}: ${tr(`voting.ballotRules.${vote.rule.id}.name`, vote.rule.text.name)}`, 'data-record-about-rule')
                + `<p class="agreement-panel-meta" data-record-about-rule-source>${esc(tr(`voting.ballotRules.${vote.rule.id}.source`, vote.rule.text.source))} `
                + vote.rule.sources.map(source => `<a class="cb-link cb-link--external" href="${esc(source.url)}" target="_blank" rel="noopener">${esc(source.label)}</a>`).join(' · ') + '</p>'
            : '';
        const deadline = vote && vote.deadline ? line(tr('agreement.panel.deadline', 'Deadline: {{date}}', { date: formatApi().formatDate(vote.deadline) }), 'data-record-about-deadline') : '';
        return `<section class="agreement-panel-section record-about" data-record-about aria-label="${esc(tr('recordAbout.label', 'In short'))}">`
            + proposal + place + voters + codes + check + rule + deadline + '</section>';
    }

    return { CODE_ORDER, HOUSE_ORDER, MAX_SHOWN_DESCRIPTIONS, descriptions, recordedCheck, aboutOf, buildingName, checkSentence, verdictCounts, waiversSentence, aboutHtml };
});
