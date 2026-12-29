// The address names the click stack's selection (frontend/js/selection-address.js): one parameter,
// replaced on every selection, dropped with none; a record link gives way to it.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const SelectionAddress = createRequire(import.meta.url)('../../frontend/js/selection-address.js');
const { selectionOf, withSelection, read, idOf, objectLink } = SelectionAddress;
const selectedInstance = (stack, kind) => {
    const section = stack.sections.find(item => item.kind === kind);
    return section ? section.instances[section.selectedIndex] : null;
};
const stack = (expanded, sections) => ({ expanded, selectedKind: expanded, sections: Object.entries(sections)
    .map(([kind, instances]) => ({ kind, instances, selectedIndex: 0 })) });

describe('the selection a stack names', () => {
    it('is the expanded section\'s selected object, by the id that reopens it', () => {
        expect(selectionOf(stack('designs', { designs: [{ id: 'design-1', proposal: {} }] }), selectedInstance)).toEqual({ kind: 'designs', id: 'design-1' });
        expect(selectionOf(stack('designs', { designs: [{ id: 'design-bafyd', proposal: { published: true } }] }), selectedInstance, record => record.published ? 'bafyd' : null)).toEqual({ kind: 'designs', id: 'bafyd' });
        expect(selectionOf(stack('designs', { designs: [{ id: 'row-7', serverId: 'bafyd' }] }), selectedInstance)).toEqual({ kind: 'designs', id: 'bafyd' });
        expect(selectionOf(stack('plans', { plans: [{ id: 'x', cid: 'bafyp' }] }), selectedInstance)).toEqual({ kind: 'plans', id: 'bafyp' });
        expect(selectionOf(stack('agreements', { agreements: [{ id: 'bafya', localId: 'agreement-3' }] }), selectedInstance)).toEqual({ kind: 'agreements', id: 'agreement-3' });
        expect(selectionOf(stack('agreements', { agreements: [{ id: 'bafya', cid: 'bafya' }] }), selectedInstance)).toEqual({ kind: 'agreements', id: 'bafya' });
        // A proposed agreement this device holds is named by its CID, which opens on any device.
        expect(selectionOf(stack('agreements', { agreements: [{ id: 'agreement-3', localId: 'agreement-3', cid: 'bafya' }] }), selectedInstance)).toEqual({ kind: 'agreements', id: 'bafya' });
    });
    it('names the parcel of the spot for a formed piece, and leaves buildings to the planning inspector', () => {
        const spot = { built: [{ id: 'b-1' }], formed: [{ id: 'piece-1' }], parcels: [{ id: 'HR-335258-4341/2' }] };
        expect(selectionOf(stack('formed', spot), selectedInstance)).toEqual({ kind: 'parcels', id: 'HR-335258-4341/2' });
        expect(selectionOf(stack('built', spot), selectedInstance)).toBeNull();
        expect(selectionOf(stack('permittedArea', { ...spot, permittedArea: [{ id: 'plan-area' }] }), selectedInstance)).toBeNull();
        expect(selectionOf(stack('ground', { ground: [{ id: 'g' }] }), selectedInstance)).toBeNull();
        expect(selectionOf(null, selectedInstance)).toBeNull();
        expect(idOf('designs', null)).toBeNull();
    });
});

describe('the address with a selection', () => {
    it('keeps a tab for the same parcel and removes it when the parcel changes', () => {
        const href = 'http://x/?parcel=HR-1&parcelTab=ownership';
        expect(SelectionAddress.parcelTabFromSearch(new URL(href).search)).toBe('ownership');
        expect(withSelection(href, { kind: 'parcels', id: 'HR-1' })).toBeNull();
        expect(withSelection(href, { kind: 'parcels', id: 'HR-2' })).toBe('http://x/?parcel=HR-2');
        expect(withSelection(href, null)).toBe('http://x/');
        expect(withSelection('http://x/?parcel=HR-1&parcelTab=unknown', { kind: 'parcels', id: 'HR-1' }))
            .toBe('http://x/?parcel=HR-1');
    });
    it('holds one selection, keeping the view and every other parameter', () => {
        expect(withSelection('http://x/?at=45.8,15.9,17&lang=hr&design=a', { kind: 'plans', id: 'bafyp' }))
            .toBe('http://x/?at=45.8,15.9,17&lang=hr&plan=bafyp');
        expect(withSelection('http://x/?at=45.8,15.9,17&design=a&plan=b', { kind: 'designs', id: 'a' })).toBe('http://x/?at=45.8,15.9,17&design=a');
        expect(read('?at=1,2,3&parcel=HR-1%2F2')).toEqual({ kind: 'parcels', id: 'HR-1/2' });
    });
    it('drops the selection when nothing is selected, and is unchanged when it already says so', () => {
        expect(withSelection('http://x/?at=45.8,15.9,17&agreement=z', null)).toBe('http://x/?at=45.8,15.9,17');
        expect(withSelection('http://x/?at=45.8,15.9,17', null)).toBeNull();
        expect(withSelection('http://x/?at=45.8,15.9,17&design=a', { kind: 'designs', id: 'a' })).toBeNull();
    });
    it('renames a draft to its CID once it is published, and only that draft', () => {
        const { renamed } = SelectionAddress;
        expect(renamed('http://x/?at=45.8,15.9,17&design=local-7', 'designs', 'local-7', 'bafyd')).toBe('http://x/?at=45.8,15.9,17&design=bafyd');
        expect(renamed('http://x/?agreement=agreement-3', 'agreements', 'agreement-3', 'bafya')).toBe('http://x/?agreement=bafya');
        expect(renamed('http://x/?design=other', 'designs', 'local-7', 'bafyd')).toBeNull();
        expect(renamed('http://x/?plan=local-7', 'designs', 'local-7', 'bafyd')).toBeNull();
        expect(renamed('http://x/?design=bafyd', 'designs', 'bafyd', 'bafyd')).toBeNull();
    });
    it('replaces a link that opened a record, so a reload does not apply its designs again', () => {
        expect(withSelection('http://x/designs/bafyd?at=45.8,15.9,17', { kind: 'designs', id: 'bafyd' })).toBe('http://x/?at=45.8,15.9,17&design=bafyd');
        expect(withSelection('http://x/designs/bafyd', null)).toBe('http://x/');
        expect(withSelection('http://x/bets/acct', null)).toBeNull();
    });
    // A plan link opens the plan's panel itself; ?plan= would open the panel without drawing the plan.
    it('keeps a plan link while the stack shows that plan or nothing, and gives it up to another selection once the plan is off the map', () => {
        expect(withSelection('http://x/plans/bafyp?at=45.8,15.9,17', { kind: 'plans', id: 'bafyp' })).toBeNull();
        expect(withSelection('http://x/plans/bafyp?at=45.8,15.9,17', null)).toBeNull();
        expect(withSelection('http://x/plans/bafyp?at=45.8,15.9,17&parcel=7&parcelTab=designs', { kind: 'plans', id: 'bafyp' })).toBe('http://x/plans/bafyp?at=45.8,15.9,17');
        expect(withSelection('http://x/plans/bafyp?at=45.8,15.9,17', { kind: 'plans', id: 'other' })).toBe('http://x/?at=45.8,15.9,17&plan=other');
        expect(withSelection('http://x/plans/bafyp?at=45.8,15.9,17', { kind: 'parcels', id: '7' })).toBe('http://x/?at=45.8,15.9,17&parcel=7');
    });
    // The user asked (4 Dec 2026) that a vote link keep its address as a plan link does.
    it('keeps a vote link while the stack shows that vote or nothing, and gives it up to another selection once the plan is off the map', () => {
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17', { kind: 'agreements', id: 'bafya' })).toBeNull();
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17', null)).toBeNull();
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17&agreement=bafya', { kind: 'agreements', id: 'bafya' })).toBe('http://x/agreements/bafya?at=45.8,15.9,17');
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17', { kind: 'agreements', id: 'other' })).toBe('http://x/?at=45.8,15.9,17&agreement=other');
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17', { kind: 'plans', id: 'bafya' })).toBe('http://x/?at=45.8,15.9,17&plan=bafya');
        expect(withSelection('http://x/agreements/bafya?at=45.8,15.9,17', { kind: 'parcels', id: '7' })).toBe('http://x/?at=45.8,15.9,17&parcel=7');
    });
});

// The user asked (29 Dec 2026) that clicking around a plan never costs its link.
describe('a selection beside a plan or vote link', () => {
    const onMap = { planOnMap: true };
    it('names the selection beside the link while the plan is on the map, and drops only the selection', () => {
        const design = withSelection('http://x/agreements/bafya?at=45.8,15.9,17&facades=mixed', { kind: 'designs', id: 'bafyd' }, onMap);
        expect(design).toBe('http://x/agreements/bafya?at=45.8,15.9,17&facades=mixed&design=bafyd');
        expect(withSelection(design, { kind: 'designs', id: 'bafyd' }, onMap)).toBeNull();
        expect(withSelection(design, { kind: 'parcels', id: '7' }, onMap)).toBe('http://x/agreements/bafya?at=45.8,15.9,17&facades=mixed&parcel=7');
        expect(withSelection(design, null, onMap)).toBe('http://x/agreements/bafya?at=45.8,15.9,17&facades=mixed');
        expect(withSelection(design, { kind: 'agreements', id: 'bafya' }, onMap)).toBe('http://x/agreements/bafya?at=45.8,15.9,17&facades=mixed');
        expect(withSelection('http://x/plans/bafyp', { kind: 'plans', id: 'other' }, onMap)).toBe('http://x/plans/bafyp?plan=other');
    });
    it('keeps the link when a draft selected beside it is published', () => {
        expect(SelectionAddress.renamed('http://x/plans/bafyp?design=local-7', 'designs', 'local-7', 'bafyd')).toBe('http://x/plans/bafyp?design=bafyd');
    });
    it('still replaces a design link, whose designs a reload would apply again', () => {
        expect(withSelection('http://x/designs/bafyd', { kind: 'designs', id: 'bafyd' }, onMap)).toBe('http://x/?design=bafyd');
    });
});

describe('objectLink for click-stack shareable links', () => {
    it('builds a framing link without ?at= for parcels, designs, plans and agreements', () => {
        const parcelUrl = new URL(objectLink('http://x/?at=45.8,15.9,17&city=zagreb&lang=en&planningSelection=old', {
            kind: 'parcels', instance: { id: 'HR-335258-4341/2' }, city: 'zagreb'
        }));
        expect(parcelUrl.searchParams.get('parcel')).toBe('HR-335258-4341/2');
        expect(parcelUrl.searchParams.get('city')).toBe('zagreb');
        expect(parcelUrl.searchParams.has('at')).toBe(false);
        expect(parcelUrl.searchParams.has('planningSelection')).toBe(false);

        const designUrl = new URL(objectLink('http://x/?at=45.8,15.9,17&parcel=old', {
            kind: 'designs', instance: { id: 'design-1', proposal: { published: true } }, city: 'zagreb',
            publishedCid: record => record.published ? 'bafyd' : null
        }));
        expect(designUrl.searchParams.get('design')).toBe('bafyd');
        expect(designUrl.searchParams.has('at')).toBe(false);
        expect(designUrl.searchParams.has('parcel')).toBe(false);
    });

    it('carries the open parcel tab on a copy link', () => {
        const url = new URL(objectLink('http://x/?at=1,2,3', {
            kind: 'parcels', instance: { id: 'HR-1/2' }, parcelTab: SelectionAddress.parcelTabForPage('parcel-ownership-tab')
        }));
        expect(url.searchParams.get('parcel')).toBe('HR-1/2');
        expect(url.searchParams.get('parcelTab')).toBe('ownership');
    });

    it('builds a centred planningSelection link with layer visibility for built, permitted and zoning items', () => {
        const builtUrl = new URL(objectLink('http://x/?at=45.8,15.9,15&parcel=old', {
            kind: 'built', instance: { id: 'way/123' }, city: 'astana', center: [71.42, 51.12],
            planning: { existing: 'off' }
        }));
        expect(builtUrl.searchParams.get('planningSelection')).toBe('built:astana:way/123');
        expect(builtUrl.searchParams.get('existing')).toBe('solid');
        expect(builtUrl.searchParams.get('city')).toBe('astana');
        expect(builtUrl.searchParams.get('at')).toBe('51.120000,71.420000,19');
        expect(builtUrl.searchParams.has('parcel')).toBe(false);

        const permittedUrl = new URL(objectLink('http://x/?at=45.8,15.9,15', {
            kind: 'permitted', instance: { id: 'env-7' }, city: 'astana', center: [71.42, 51.12],
            planning: { permitted: 'off', source: 'astana-genplan', scenario: 'general' }
        }));
        expect(permittedUrl.searchParams.get('planningSelection')).toBe('env-7');
        expect(permittedUrl.searchParams.get('permitted')).toBe('solid');
        expect(permittedUrl.searchParams.get('planningSource')).toBe('astana-genplan');
        expect(permittedUrl.searchParams.get('planningScenario')).toBe('general');

        const zoningUrl = new URL(objectLink('http://x/?at=45.8,15.9,15', {
            kind: 'permittedArea', instance: { id: 'zone-m1' }, city: 'astana', center: [71.42, 51.12],
            planning: { zoningAreas: 'off', source: 'astana-genplan' }
        }));
        expect(zoningUrl.searchParams.get('planningSelection')).toBe('zone-m1');
        expect(zoningUrl.searchParams.get('zoningAreas')).toBe('ghost');

        expect(objectLink('http://x/', { kind: 'ground', instance: { id: 'g1' } })).toBeNull();
    });
});

// restore() runs from DOMContentLoaded once the app has booted (not window `load`, which waits for
// every basemap tile). By then the reader may have opened a plan, and write() has put it into the
// live address; only the opening address names a reload.
describe('reopening a selection on load', () => {
    const source = createRequire(import.meta.url)('node:fs').readFileSync(new URL('../../frontend/js/selection-address.js', import.meta.url), 'utf8');
    function page(openedSearch, pathname = '/') {
        let onLoad;
        const shown = [];
        const window = {
            document: { readyState: 'loading', addEventListener: (name, handler) => { if (name === 'DOMContentLoaded') onLoad = handler; } },
            location: { search: openedSearch, pathname }, console, addEventListener() {},
            whenAppBooted: async () => {},
            ClickStack: { keepNextView() {}, showPlan: async plan => { shown.push(plan.cid); } },
            NamedPlans: { list: () => [{ cid: 'bafyopened', published: true }, { cid: 'bafypicked', published: true }] },
            PlanWorkspace: { resolve: async plan => plan },
            PlanComposition: { localRecords: () => [] }, DesignSync: { apiBase: () => '' }
        };
        createRequire(import.meta.url)('node:vm').runInNewContext(source, { window, console, URL, URLSearchParams });
        return { window, load: () => onLoad(), shown };
    }
    it('does not reopen a plan the reader opened after the page was opened', async () => {
        const { window, load, shown } = page('?at=45.8,15.9,17');
        window.location.search = '?at=45.8,15.9,17&plan=bafypicked';
        await load();
        expect(shown).toEqual([]);
    });
    it('reopens the plan the opening address named, whatever is selected meanwhile', async () => {
        const { window, load, shown } = page('?at=45.8,15.9,17&plan=bafyopened');
        window.location.search = '?at=45.8,15.9,17&plan=bafypicked';
        await load();
        expect(shown).toEqual(['bafyopened']);
    });
    it('leaves a selection beside a plan link to that link\'s route, which opens it once', async () => {
        const { window, load, shown } = page('?plan=bafypicked', '/plans/bafyopened');
        await load();
        expect(shown).toEqual([]);
        expect(await window.SelectionAddress.openBesidePlan()).toBe(true);
        expect(shown).toEqual(['bafypicked']);
        expect(await window.SelectionAddress.openBesidePlan()).toBe(false);
    });
    it('reports a selection it could not open, so the plan\'s own panel opens', async () => {
        const { window } = page('?design=bafygone', '/agreements/bafyopened');
        window.WorldProposalEntry = { openSelected: async () => { throw new Error('gone'); } };
        expect(await window.SelectionAddress.openBesidePlan()).toBe(false);
    });
});
