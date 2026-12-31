import { testI18n } from './helpers/i18n.js';
// The 3D model view's click stack (frontend/js/three-click-stack.js): which sections a click in the
// scene shows, in what order (the 2D stack's: Design → Built → Permitted → Formed parcel → Parcel), which one opens,
// which instance a strip shows first, and how a repeat pick and the selected object's neighbours shape it.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { makeDocument } from './helpers/fake-dom.js';

const require = createRequire(import.meta.url);
const stack = require('../../frontend/js/three-click-stack.js');
const relations = require('../../frontend/js/click-stack/click-stack-relations.js');
const model = require('../../frontend/js/click-stack/click-stack-model.js');
const neighbours = require('../../frontend/js/click-stack/click-stack-neighbours.js');

const feature = { type: 'Feature', properties: {}, geometry: null };

it('places scoped agreements immediately above Plans in the model view', () => {
    const value = stack.buildThreeStack({ built: [{ id: 'b1' }], plans: [{ id: 'p1', cid: 'p1' }],
        agreements: [{ id: 'a1', planCid: 'p1' }, { id: 'wrong', planCid: 'p2' }] }, { focus: 'plans' });
    expect(value.sections.map(row => row.kind)).toEqual(['agreements', 'plans', 'built']);
    expect(value.sections[0].count).toBe(1); expect(value.expanded).toBe('plans');
});

describe('3D click stack contextual selection', () => {
    it('disposes design memberships when inspecting observed buildings and rejects late updates', async () => {
        const document = makeDocument(), pending = [];
        const context = { document, console, __clickStackModel: model, ClickStackRelations: relations, i18n: testI18n(),
            DesignSync: { publishedCid: proposal => proposal?.cid || null },
            loadDesignMemberships: vi.fn((proposal, callback) => new Promise(resolve => pending.push({ callback, resolve }))) };
        context.window = context; vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack, adapter = { activate: vi.fn(), focus: vi.fn() };
        api.show({ designs: [{ id: 'design', proposal: { proposalId: 'design', cid: 'cid' } }] }, { focus: 'designs' }, adapter);
        const session = { cid: 'cid', revision: 'cid', proposalId: 'design', dispose: vi.fn(), instances: () => [{ id: 'plan' }] };
        pending[0].callback(session); pending[0].resolve(session); await Promise.resolve();
        api.show({ built: [{ id: 'house', feature }], parcels: [{ id: 'parcel', feature }] }, { focus: 'built' }, adapter);
        pending[0].callback(session);
        expect(session.dispose).toHaveBeenCalled();
        expect(api.current().sections.map(row => row.kind)).toEqual(['built', 'parcels']);
        const currentRoot = [...document.querySelectorAll('#three-click-stack')].at(-1);
        expect([...currentRoot.querySelectorAll('.click-stack__section')].map(row => row.dataset.kind)).toEqual(['built', 'parcels']);
    });

    it('separates area and body records and focuses each renderer pick kind', () => {
        expect(stack.focusOf({ planningId: 'zone', planningKind: 'permittedArea' })).toBe('permittedArea');
        expect(stack.focusOf({ planningId: 'body', planningKind: 'permitted' })).toBe('permitted');
        const value = stack.buildThreeStack({ permittedArea: [{ id: 'zone', item: { landBasis: 'zone' } }], permitted: [{ id: 'body' }] });
        expect(value.sections.map(row => row.kind)).toEqual(['permitted', 'permittedArea']);
    });
    it('keeps a parcel\'s "no zone" statement as a row that does not open', () => {
        const value = stack.buildThreeStack({ permittedArea: [{ id: 'no-zone:p', noZone: true, onParcel: true }], parcels: [{ id: 'p' }] }, { focus: 'permittedArea' });
        expect(value.sections.map(row => [row.kind, row.expandable])).toEqual([['permittedArea', false], ['parcels', true]]);
        expect(value.expanded).toBe('parcels');
        expect(stack.expand(value, 'permittedArea')).toBe(value);
    });
    it('hides the design count and authored type while collapsed, retaining the selected design name', () => {
        const document = makeDocument();
        const context = {
            document, console, ClickStackRelations: relations,
            ProposalDesignGoals: require('../../frontend/js/proposals/design-goals.js')
        };
        context.__clickStackModel = model;
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        api.show({ designs: [
            { id: 'd1', label: 'Park', proposal: { goal: 'park' } },
            { id: 'd2', label: 'School', proposal: { goal: 'single' } }
        ] }, { focus: 'designs' }, { activate: vi.fn() });
        const section = () => document.querySelector('.click-stack__section[data-kind="designs"]');
        const row = () => section().querySelector('.click-stack__row');
        const title = () => row().querySelector('.click-stack__row-title');
        const detail = () => row().querySelector('.click-stack__row-detail');
        const badge = () => row().querySelector('.proposal-type-badge');

        expect(title().textContent).toBe('Design (2)');
        expect(detail().textContent).toBe('Park');
        expect(badge().dataset.designGoal).toBe('park');
        row().click();
        expect(title().textContent).toBe('Design');
        expect(detail().textContent).toBe('Park');
        expect(badge()).toBeNull();
        row().click();
        expect(title().textContent).toBe('Design (2)');
        expect(detail().textContent).toBe('Park');
        expect(badge().dataset.designGoal).toBe('park');
    });

    it('retains the stack on a repeat pick of the same object, re-opening its section, and resets for a new or closed stack', () => {
        const document = makeDocument();
        const context = { document, console };
        context.__clickStackModel = model;
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack, activated = [];
        const adapter = { activate: (kind, _item, _body, options) => activated.push([kind, options]) };
        const input = { built: [{ id: 'b1' }], designs: [{ id: 'd1' }], parcels: [{ id: 'p1' }] };
        const click = { key: 'building-1', focus: 'built' };
        api.show(input, { focus: 'built', click }, adapter);
        expect(activated).toEqual([['built', {}]]);
        expect(api.retainClick({ key: 'building-2', focus: 'built' })).toBe(false);
        // A click at the same spot whose object has no section in this stack is a new click.
        expect(api.retainClick({ key: 'massing-1', focus: 'permitted', parcelId: 'p1', point: { x: 1, y: 1 } })).toBe(false);
        // Already on the object's own section: kept as it is.
        expect(api.retainClick(click)).toBe(true);
        expect(api.expanded()).toBe('built');
        expect(activated).toHaveLength(1);
        document.querySelector('.click-stack__section[data-kind="parcels"] [data-action="row"]').click();
        expect(api.expanded()).toBe('parcels');
        // The same object picked again opens its own section, never the next one.
        expect(api.retainClick(click)).toBe(true);
        expect(api.expanded()).toBe('built');
        expect(api.current().selectedKind).toBe('built');
        expect(api.retainClick(click)).toBe(true);
        expect(api.expanded()).toBe('built');
        expect(activated.map(([kind]) => kind)).toEqual(['built', 'parcels', 'built']);
        expect(activated.every(([, options]) => !('fromCycle' in options))).toBe(true);
        api.close({ silent: true });
        expect(api.retainClick(click)).toBe(false);
        api.show(input, { focus: 'built' }, adapter);
        expect(api.retainClick(click)).toBe(false);
    });

    it('reads a parcel\'s buildings again when the scene has rebuilt', () => {
        const document = makeDocument();
        let drawn = [];
        const withNeighbours = vi.fn((input, kind) => kind === 'parcels' && drawn.length && !input.built?.length
            ? { hits: { ...input, built: drawn }, added: { built: drawn.map(item => item.id) } } : { hits: input, added: {} });
        const context = { document, console, __clickStackModel: model, ClickStackRelations: relations, ClickStackHits: { withNeighbours }, ClickStackNeighbours: neighbours };
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        api.show({ parcels: [{ id: 'p1', feature }] }, { focus: 'parcels' }, { activate: vi.fn() });
        expect(api.current().sections.map(section => section.kind)).toEqual(['parcels']);
        drawn = [{ id: 'house', feature, onParcel: true }];
        api.refresh();
        expect(api.current().sections.map(section => section.kind)).toEqual(['built', 'parcels']);
        expect(api.current().expanded).toBe('parcels');
        expect(document.querySelector('.click-stack__section[data-kind="built"] [data-action="row"]')).toBeTruthy();
    });

    it('builds the stack from the selected object outward, on open and on a row expand', () => {
        const document = makeDocument();
        const withNeighbours = vi.fn((input, kind) => kind === 'designs' ? { hits: { ...input, parcels: [{ id: 'p1', feature }] }, added: { parcels: ['p1'] } } : { hits: input, added: {} });
        const context = { document, console, __clickStackModel: model, ClickStackRelations: relations, ClickStackHits: { withNeighbours }, ClickStackNeighbours: neighbours };
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        const lookups = { builtOnParcel: () => [] };
        api.show({ plans: [{ id: 'pl1', cid: 'pl1' }], designs: [{ id: 'd1' }] }, { focus: 'plans' }, { activate: vi.fn(), lookups });
        expect(api.current().sections.map(section => section.kind)).toEqual(['plans', 'designs']);
        expect(withNeighbours).toHaveBeenLastCalledWith(expect.anything(), 'plans', expect.objectContaining({ id: 'pl1' }),
            expect.objectContaining({ overrides: lookups, onPublished: expect.any(Function) }));
        const row = document.querySelector('.click-stack__section[data-kind="designs"] [data-action="row"]');
        row.dispatchEvent({ type: 'click', target: row, bubbles: true });
        expect(api.current().sections.map(section => section.kind)).toEqual(['plans', 'designs', 'parcels']);
        expect(api.expanded()).toBe('designs');
        expect([...document.querySelectorAll('.click-stack__section')].map(el => el.dataset.kind)).toEqual(['plans', 'designs', 'parcels']);
    });
    it('retains shared-view selection policy through scene refresh and section reopening', () => {
        const document = makeDocument();
        const context = { document, console };
        context.__clickStackModel = model;
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack, activated = [];
        api.show({ designs: [{ id: 'garden', preserveView: true }] }, { focus: 'designs' }, {
            activate: (_kind, item) => activated.push({ id: item.id, preserveView: item.preserveView })
        });
        api.refresh();
        const row = document.querySelector('.click-stack__row');
        row.click();
        document.querySelector('.click-stack__row').click();
        expect(activated).toEqual(Array(3).fill({ id: 'garden', preserveView: true }));
    });

    it('keeps the classes an open plan\'s content gave its body when the plan\'s agreements arrive', () => {
        // The plan's two-per-row actions are laid out through .click-stack__plan on the body (map.css);
        // the redraw that adds the Agreements section keeps the body and must keep that class.
        const document = makeDocument();
        let scope = null;
        const context = { document, console, i18n: testI18n(), __clickStackModel: model, ClickStackRelations: relations,
            DesignMemberships: {
                mountSection: vi.fn(body => {
                    Object.defineProperty(body, 'isConnected', { value: true, configurable: true });
                    body.classList.add('click-stack__plan');
                    const actions = document.createElement('div');
                    actions.className = 'cb-actions click-stack__actions';
                    body.appendChild(actions);
                }),
                createAgreementScope: vi.fn((_win, options) => { scope = options; return { sync: vi.fn(), dispose: vi.fn() }; })
            } };
        context.window = context; vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        api.show({ plans: [{ id: 'pl1', cid: 'pl1', label: 'Plan' }], designs: [{ id: 'd1' }] }, { focus: 'plans' }, { activate: vi.fn() });
        const body = document.querySelector('.click-stack__section[data-kind="plans"] .click-stack__body');
        expect(body.classList.contains('click-stack__plan')).toBe(true);

        scope.onChange([], null);
        expect(document.querySelector('.click-stack__section[data-kind="plans"] .click-stack__body')).toBe(body);
        expect(context.DesignMemberships.mountSection).toHaveBeenCalledTimes(1);
        expect(body.classList.contains('click-stack__body')).toBe(true);
        expect(body.classList.contains('click-stack__plan')).toBe(true);
        expect(body.querySelector('.click-stack__actions')).not.toBeNull();
    });

    it('a scene refresh rebuilds the open section instead of adding a second copy of its contents', () => {
        const document = makeDocument();
        const tagged = cls => () => { const el = document.createElement('div'); el.className = cls; return el; };
        const context = { document, console, i18n: testI18n(),
            __clickStackModel: { ...model, contextFor: () => [{ kind: 'designs' }] },
            ClickStackRelations: { ...relations, renderGroup: tagged('click-stack__choices'), renderSelector: tagged('click-stack__selector-wrap') } };
        context.window = context; vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack, panel = document.createElement('div');
        panel.className = 'parcel-panel';
        api.show({ parcels: [{ id: 'p1', feature }, { id: 'p2', feature }] }, { focus: 'parcels' }, { activate: (_kind, _item, body) => body.appendChild(panel) });
        const contents = () => [...document.querySelector('.click-stack__section[data-kind="parcels"] .click-stack__body').children].map(el => el.className);
        const opened = contents();
        expect(opened).toEqual(['click-stack__selector-wrap', 'parcel-panel', 'click-stack__choices']);
        api.refresh(); api.refresh();
        expect(contents()).toEqual(opened);
    });
    it('navigates between design and parcel, keeping collapsed selection focused', () => {
        const document = makeDocument();
        const context = { document, console, __clickStackModel: model, ClickStackRelations: relations };
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack, focused = [];
        const adapter = { activate: (_kind, item, body) => { body.textContent = item.label; }, focus: (kind, item) => focused.push([kind, item.id]) };
        api.show({ designs: [{ id: 'a', label: 'Garden', proposal: { cadastreParcelIds: ['p'] } }], parcels: [{ id: 'p', label: '12' }] }, { focus: 'designs' }, adapter);
        const section = kind => document.querySelector(`.click-stack__section[data-kind="${kind}"]`);
        expect(section('designs').querySelector('.click-stack__choices[data-kind="parcels"]')).not.toBeNull();
        section('parcels').querySelector('.click-stack__row').click();
        expect(api.current()).toMatchObject({ selectedKind: 'parcels', expanded: 'parcels' });
        expect(section('parcels').querySelector('.click-stack__choices').textContent).toContain('Designs on this parcel:');
        expect(section('parcels').querySelector('[data-action="related"]').dataset.id).toBe('a');
        section('parcels').querySelector('.click-stack__row').click();
        expect(api.current()).toMatchObject({ selectedKind: 'parcels', expanded: null });
        expect(section('parcels').classList.contains('is-selected')).toBe(true);
        expect(document.querySelector('.click-stack__choices')).toBeNull();
        expect(focused).toEqual([['parcels', 'p']]);
    });

    it('adds asynchronous memberships without changing design focus, retains collapse, selects native instances, and ignores stale results', async () => {
        const document = makeDocument();
        const pending = [];
        const mounted = [];
        const context = {
            document, console, __clickStackModel: model, ClickStackRelations: relations,
            DesignSync: { publishedCid: proposal => proposal?.cid || null },
            DesignMemberships: { mountSection: vi.fn((...args) => mounted.push(args)) },
            loadDesignMemberships: vi.fn((proposal, callback) => new Promise(resolve => pending.push({ proposal, callback, resolve })))
        };
        context.__clickStackModel = model;
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        const adapter = { activate: vi.fn(), focus: vi.fn() };
        const first = { id: 'd1', label: 'Road', proposal: { proposalId: 'd1', cid: 'cid-d1' } };
        const second = { id: 'd2', label: 'Park', proposal: { proposalId: 'd2', cid: 'cid-d2' } };
        api.show({ designs: [first, second], parcels: [{ id: 'p1' }] }, { focus: 'designs' }, adapter);
        expect(pending).toHaveLength(1);
        document.querySelector('.click-stack__section[data-kind="designs"] .click-stack__row').click();
        expect(api.current().expanded).toBeNull();

        const session = {
            cid: 'cid-d1', revision: 'cid-d1', dispose: vi.fn(),
            instances(kind) { return kind === 'plans'
                ? [{ id: 'plan-1', label: 'Spatial plan', designCids: ['cid-d1'] }, { id: 'plan-2', label: 'Plan option', designCids: ['cid-d1'] }]
                : []; }
        };
        pending[0].callback(session);
        pending[0].resolve(session);
        await Promise.resolve();
        expect(api.current().sections.map(section => section.kind)).toEqual(['plans', 'designs', 'parcels']);
        expect(document.querySelector('.click-stack__section[data-kind="agreements"]')).toBeNull();
        expect(api.current()).toMatchObject({ selectedKind: 'designs', expanded: null });

        document.querySelector('.click-stack__section[data-kind="plans"] .click-stack__row').click();
        const selector = document.querySelector('.click-stack__section[data-kind="plans"] .click-stack__selector');
        expect(selector).not.toBeNull();
        selector.value = 'plan-2';
        selector.dispatchEvent({ type: 'change', target: selector });
        const plans = api.current().sections.find(section => section.kind === 'plans');
        expect(plans.instances[plans.selectedIndex].id).toBe('plan-2');
        expect(context.DesignMemberships.mountSection).toHaveBeenCalled();
        const onFocus = mounted.at(-1)[5].onFocus;
        onFocus({ id: 'plan-2' });
        expect(adapter.focus).toHaveBeenLastCalledWith('plans', { id: 'plan-2' });
        document.querySelector('.click-stack__section[data-kind="plans"] .click-stack__row').click();
        const afterCollapse = adapter.focus.mock.calls.length;
        onFocus({ id: 'plan-2' });
        expect(adapter.focus).toHaveBeenCalledTimes(afterCollapse + 1);
        document.querySelector('.click-stack__section[data-kind="designs"] .click-stack__row').click();
        const afterSwitch = adapter.focus.mock.calls.length;
        onFocus({ id: 'plan-2' });
        expect(adapter.focus).toHaveBeenCalledTimes(afterSwitch);

        const designSelector = document.querySelector('.click-stack__section[data-kind="designs"] .click-stack__selector');
        designSelector.value = 'd2';
        designSelector.dispatchEvent({ type: 'change', target: designSelector });
        expect(pending).toHaveLength(2);
        const kindsBeforeStale = api.current().sections.map(section => section.kind);
        pending[0].callback({ cid: 'stale', instances: () => [{ id: 'stale-plan' }], dispose: vi.fn() });
        expect(api.current().sections.map(section => section.kind)).toEqual(kindsBeforeStale);
        api.close({ silent: true });
        pending[1].callback({ cid: 'closed', instances: () => [{ id: 'closed-agreement' }], dispose: vi.fn() });
        expect(api.isOpen()).toBe(false);
    });

    it.each(['published', 'private'])('rejects an outdated %s membership revision on the same local design, then resyncs', kind => {
        const document = makeDocument();
        const proposal = { proposalId: 'd1', cid: 'current' };
        const pending = [];
        const context = {
            document, console, __clickStackModel: model, ClickStackRelations: relations,
            DesignSync: { publishedCid: record => kind === 'private' ? null : record?.cid || null },
            DesignRecord: { cidOf: record => record?.cid || null },
            loadDesignMemberships: vi.fn((record, callback) => new Promise(resolve => pending.push({ record, callback, resolve })))
        };
        context.__clickStackModel = model;
        context.i18n ||= testI18n();
        context.window = context;
        vm.createContext(context);
        vm.runInContext(readFileSync(new URL('../../frontend/js/three-click-stack.js', import.meta.url), 'utf8'), context);
        const api = context.ThreeClickStack;
        api.show({ designs: [{ id: 'd1', label: 'Road', proposal }] }, { focus: 'designs' }, { activate: vi.fn(), focus: vi.fn() });
        expect(pending).toHaveLength(1);
        proposal.cid = 'revised';
        const stale = { cid: kind === 'private' ? null : 'current', revision: 'current', dispose: vi.fn(), instances: kind => kind === 'plans' ? [{ id: 'stale-plan' }] : [{ id: 'stale-agreement' }] };
        pending[0].callback(stale);
        pending[0].resolve(stale);
        expect(stale.dispose).toHaveBeenCalled();
        expect(pending).toHaveLength(2);
        expect(api.current().sections.map(section => section.kind)).toEqual(['designs']);
        const current = { cid: kind === 'private' ? null : 'revised', revision: 'revised', dispose: vi.fn(), instances: kind => kind === 'plans' ? [{ id: 'current-plan', label: 'Current', membershipDesignCid: 'revised' }] : [{ id: 'current-agreement' }] };
        pending[1].callback(current);
        expect(api.current().sections.map(section => section.kind)).toEqual(['plans', 'designs']);
    });
});

describe('3D click stack rules', () => {
    it('continues at the same spot when selection changes the ray hit, but resets on another parcel or object elsewhere', () => {
        const click = { key: 'parcel-1', parcelId: 'p1', point: { x: 100, y: 100 } };
        expect(stack.sameClick(click, { ...click, key: 'new-design-surface' })).toBe(true);
        expect(stack.sameClick(click, { ...click, key: 'new-design-surface', focus: 'designs' })).toBe(true);
        // A building or a massing hit at that very spot is another object, not a repeat.
        expect(stack.sameClick(click, { ...click, key: 'building-2', focus: 'built' })).toBe(false);
        expect(stack.sameClick(click, { ...click, key: 'massing-2', focus: 'permitted' })).toBe(false);
        expect(stack.sameClick(click, { ...click, key: 'building-2', point: { x: 140, y: 100 } })).toBe(false);
        expect(stack.sameClick(click, { ...click, key: 'parcel-2', parcelId: 'p2' })).toBe(false);
        expect(stack.sameClick(null, click)).toBe(false);
    });
    it('orders sections as the 2D stack does (Plans, Design, Built, Permitted, Formed parcel, Parcel) and ignores agreement memberships', () => {
        expect(stack.ORDER).toEqual([...model.ORDER, 'selection']);
        const built = stack.buildThreeStack({
            parcels: [{ id: 'HR-1-2', label: '2' }],
            designs: [{ id: 'd1', label: 'Park' }],
            built: [{ id: 'b1', label: '', feature }],
            plans: [{ id: 'pl1', label: 'Plan' }],
            agreements: [{ id: 'ag1', label: 'Agreement' }]
        }, { focus: 'designs' });
        expect(built.sections.map(section => section.kind)).toEqual(['plans', 'designs', 'built', 'parcels']);
        expect(built.expanded).toBe('designs');
        const ground = stack.buildThreeStack({
            parcels: [{ id: 'HR-1-2' }], formed: [{ id: 'HR-1-2#piece' }], permitted: [{ id: 'm1' }], designs: [{ id: 'd1' }]
        }, { focus: 'formed' });
        expect(ground.sections.map(section => section.kind)).toEqual(['designs', 'permitted', 'formed', 'parcels']);
        expect(ground.expanded).toBe('formed');
    });

    it('opens what the click hit, else the formed or cadastral ground', () => {
        expect(stack.focusOf({ planningId: 'm1' })).toBe('permitted');
        expect(stack.focusOf({ builtFeature: feature, parcelId: 'HR-1' })).toBe('built');
        expect(stack.focusOf({ proposalId: 'd1', parcelId: 'HR-1' })).toBe('designs');
        expect(stack.focusOf({ parcelId: 'HR-1' })).toBe('parcels');
        expect(stack.focusOf({ parcelId: 'x' })).toBe('parcels');
        expect(stack.focusOf({ formed: true })).toBe('formed');
        expect(stack.focusOf({ formed: true, parcelId: 'HR-1#piece' })).toBe('formed');
        expect(stack.focusOf(null)).toBe('parcels');
        // A focus with no section of its own falls to the bottom section, the parcel.
        expect(stack.buildThreeStack({ parcels: [{ id: 'HR-1' }] }, { focus: 'designs' }).expanded).toBe('parcels');
    });

    it('lists a drawn design before one that only authors the ground, keeping the clicked one selected', () => {
        const input = { designs: [{ id: 'layout', label: 'Layout', ground: true }, { id: 'tower', label: 'Tower' }, { id: 'park', label: 'Park' }], built: [{ id: 'b1', feature }] };
        // A building was clicked: the Design section opens on a drawn design, not on the layout.
        const onBuilding = stack.buildThreeStack(input, { focus: 'built' });
        const designsOf = built => built.sections.find(section => section.kind === 'designs');
        expect(designsOf(onBuilding).instances.map(item => item.id)).toEqual(['tower', 'park', 'layout']);
        expect(stack.selectedInstance(onBuilding, 'designs').id).toBe('tower');
        // The clicked design stays selected wherever it sorts.
        const onLayout = stack.buildThreeStack(input, { focus: 'designs', selected: { designs: 'layout' } });
        expect(stack.selectedInstance(onLayout, 'designs').id).toBe('layout');
    });

    it('lists several proposals or buildings as a strip, the clicked one first selected, each once', () => {
        const built = stack.buildThreeStack({
            designs: [{ id: 'd1', label: 'A' }, { id: 'd2', label: 'B' }, { id: 'd2', label: 'B again' }]
        }, { focus: 'designs', selected: { designs: 'd2' } });
        const [designs] = built.sections;
        expect(designs).toMatchObject({ count: 2, multi: true, selectedIndex: 1 });
        expect(stack.selectedInstance(built, 'designs').label).toBe('B');
        const single = stack.buildThreeStack({ built: [{ id: 'b1', feature }] });
        expect(single.sections[0].multi).toBe(false);
    });

    it('expands one section at a time and keeps a strip choice', () => {
        let built = stack.buildThreeStack({ built: [{ id: 'b1' }, { id: 'b2' }], parcels: [{ id: 'HR-1' }] }, { focus: 'parcels' });
        built = stack.expand(stack.selectInstance(built, 'built', 'b2'), 'built');
        expect(built.expanded).toBe('built');
        expect(stack.selectedInstance(built, 'built').id).toBe('b2');
        // A kind the stack does not hold changes nothing.
        expect(stack.expand(built, 'designs')).toBe(built);
    });

    it('labels buildings by name or address and parcels by their cadastral number', () => {
        expect(stack.buildingLabel({ properties: { name: 'Kazalište' } })).toBe('Kazalište');
        expect(stack.buildingLabel({ properties: { addr_street: 'Ilica' } })).toBe('Ilica');
        expect(stack.buildingLabel({ properties: {} })).toBe('');
        expect(stack.parcelLabel('HR-339164-2432/1')).toBe('2432/1');
        expect(stack.parcelLabel('UK-77')).toBe('UK-77');
        // A formed piece: its root parcel and number, not the producing design's 59-character CID.
        expect(stack.parcelLabel('2931#design-bafkreibwmhm6gtdpvaac4qtx7hnd7bnqj47d4ewbbw375bhaoof42csddi-9')).toBe('2931 #9');
        expect(stack.parcelLabel('HR-339164-2432/1#p-1ltlwlqt5n8-3')).toBe('2432/1 #3');
    });
});
