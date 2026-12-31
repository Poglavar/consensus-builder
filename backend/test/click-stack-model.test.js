// The click stack's ordering, counts, default instance, the section a click selects and the close-or-switch rule.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const model = require('../../frontend/js/click-stack/click-stack-model.js');

it('navigates parcel → design → plan relationships without exposing agreements as spatial hits', () => {
    const parcel = { id: 'p1' };
    const formed = { id: 'piece', designId: 'd1', designLabel: 'Street', feature: { properties: { cadastreParcelIds: ['p1'] } } };
    const designs = [{ id: 'd1', label: 'Street', proposal: { cadastreParcelIds: ['p1'] }, createdAt: 1 }, { id: 'd2', label: 'Park', createdAt: 2 }];
    const plan = { id: 'pl1', content: { designs: [{ proposalId: 'd1' }, { proposalId: 'd2' }] } };
    const hits = { agreements: [{ id: 'a1' }], plans: [plan], designs, formed: [formed], parcels: [parcel] };
    const links = (kind, item) => model.contextFor(kind, item, hits).map(group => [group.position, group.kind, group.instances.map(item => item.id)]);
    expect(links('plans', plan)).toEqual([['below', 'designs', ['d1', 'd2']]]);
    expect(links('designs', designs[0])).toEqual([['above', 'plans', ['pl1']], ['below', 'formed', ['p1', 'piece']]]);
    // A design that both takes and forms parcels lists them as two tabs: what it takes, then what it forms.
    expect(model.contextFor('designs', designs[0], hits)[1].tabs.map(tab => [tab.relation, tab.kind, tab.instances.map(item => item.id)]))
        .toEqual([['affectsParcels', 'parcels', ['p1']], ['formedParcels', 'formed', ['piece']]]);
    expect(links('formed', formed)).toEqual([['above', 'designs', ['d1']], ['below', 'parcels', ['p1']]]);
    expect(links('parcels', parcel)).toEqual([['above', 'formed', ['piece']], ['above', 'designs', ['d1']]]);
    expect(model.contextFor('formed', formed, { ...hits, designs: [] })[0].instances).toEqual([{ id: 'd1', label: 'Street' }]);
});

const kinds = stack => stack.sections.map(section => section.kind);

it('places agreements for the selected exact plan above Plans without accepting unrelated spatial hits', () => {
    const stack = model.buildClickStack({ plans: [{ id: 'plan-a', cid: 'plan-a' }], agreements: [
        { id: 'a1', planCid: 'plan-a', onParcel: true }, { id: 'a2', plan: { cid: 'plan-a' }, onParcel: true }, { id: 'other', planCid: 'plan-b' }
    ] });
    expect(stack.sections.map(row => row.kind)).toEqual(['agreements', 'plans']);
    expect(stack.sections[0].count).toBe(2); expect(stack.expanded).toBe('plans');
});

it('shows one neighbouring level on either side without dropping the rest of the inventory', () => {
    const sections = ['agreements', 'plans', 'designs', 'formed', 'parcels'].map(kind => ({ kind }));
    expect(model.visibleSections({ sections, selectedKind: 'plans' }).map(row => row.kind)).toEqual(['agreements', 'plans', 'designs']);
    expect(model.visibleSections({ sections, selectedKind: 'designs' }).map(row => row.kind)).toEqual(['plans', 'designs', 'formed']);
    expect(model.visibleSections({ sections, selectedKind: 'agreements' }).map(row => row.kind)).toEqual(['agreements', 'plans']);
    expect(model.visibleSections({ sections, selectedKind: 'parcels' }).map(row => row.kind)).toEqual(['formed', 'parcels']);
    expect(sections).toHaveLength(5);
});

it('skips the cadastral selector when the visible design already links to every parcel', () => {
    const design = { id: 'layout', proposal: { cadastreParcelIds: ['p1', 'p2'] } };
    const parcels = [{ id: 'p1' }, { id: 'p2' }];
    const stack = model.expand(model.buildClickStack({ designs: [design], parcels }), 'parcels');
    const section = stack.sections.find(row => row.kind === 'parcels');
    expect(model.sectionForSelector(stack, section)).toMatchObject({ multi: false, instances: parcels });
    expect(section.multi).toBe(true);
    expect(model.contextFor('designs', design, { parcels })[0].instances).toEqual(parcels);

    const withOtherParcel = { ...section, instances: [...parcels, { id: 'p3' }] };
    expect(model.sectionForSelector(stack, withOtherParcel)).toBe(withOtherParcel);
    const withFormed = model.expand(model.buildClickStack({ designs: [design], parcels, formed: [{ id: 'plot' }] }), 'parcels');
    expect(model.sectionForSelector(withFormed, section)).toBe(section);
});

it('keeps a planning designation at the spot beside an observed building, in 2D and 3D alike', () => {
    // A listed building's designation (planning/restrictions.js unknownBaseItems) is a fact about the building.
    const listed = { id: 'restriction:gb:1', item: { role: 'permitted', assessment: { status: 'prohibited', meaning: 'restriction' } } };
    const zone = { id: 'zone', item: { role: 'permitted', assessment: { status: 'allowed', meaning: 'zoning-area' } } };
    const sections = [{ kind: 'designs', instances: [] }, { kind: 'built', instances: [] }, { kind: 'permittedArea', instances: [listed] }, { kind: 'parcels', instances: [] }];
    expect(model.visibleSections({ sections, selectedKind: 'built' }).map(row => row.kind)).toEqual(['built', 'permittedArea', 'parcels']);
    // So is the zoning of the land under it.
    const zoned = sections.map(section => section.kind === 'permittedArea' ? { ...section, instances: [zone] } : section);
    expect(model.visibleSections({ sections: zoned, selectedKind: 'built' }).map(row => row.kind)).toEqual(['built', 'permittedArea', 'parcels']);
    expect(model.permittedTitle({ kind: 'permittedArea', instances: [listed], multi: false }, (key, fallback) => fallback)).toBe('Planning designation');
});

it('shows an observed building with its parcel instead of an authored-plan chain', () => {
    const sections = ['plans', 'designs', 'built', 'permitted', 'formed', 'parcels'].map(kind => ({ kind }));
    expect(model.visibleSections({ sections, selectedKind: 'built' }).map(row => row.kind)).toEqual(['built', 'parcels']);
    expect(sections).toHaveLength(6);
    const designs = [{ id: 'demolisher', label: 'Redevelop' }, { id: 'nearby', label: 'Nearby park' }];
    const hits = { designs, plans: [{ id: 'plan' }] };
    expect(model.contextFor('built', { id: 'house' }, hits)).toEqual([]);
    const links = model.contextFor('built', { id: 'house', demolition: { proposalKey: 'demolisher' } }, hits);
    expect(links.map(group => [group.relation, group.instances.map(row => row.id)])).toEqual([['affectedBy', ['demolisher']]]);
});

it('shows the design that formed a parcel above the buildings and massing standing on it', () => {
    const formed = { id: 'piece', designId: 'layout', feature: { properties: { cadastreParcelIds: ['p1'] } } };
    const design = { id: 'layout', label: 'Layout', proposal: { cadastreParcelIds: ['p1'] } };
    const hits = { plans: [{ id: 'plan' }], designs: [design], built: [{ id: 'house' }], permitted: [{ id: 'm1' }], formed: [formed], parcels: [{ id: 'p1' }] };
    const shown = (input, kind) => model.visibleSections({ ...model.buildClickStack(input), selectedKind: kind }).map(section => section.kind);
    // Built and Permitted are not the authored chain: the design above them stays one step away.
    expect(shown(hits, 'formed')).toEqual(['designs', 'built', 'permitted', 'formed', 'parcels']);
    expect(shown({ ...hits, permitted: [] }, 'formed')).toEqual(['designs', 'built', 'formed', 'parcels']);
    expect(shown({ ...hits, formed: [] }, 'parcels')).toEqual(['designs', 'built', 'permitted', 'parcels']);
    // An authored level above keeps the one-step rule.
    expect(shown({ ...hits, built: [], permitted: [] }, 'formed')).toEqual(['designs', 'formed', 'parcels']);
    expect(shown(hits, 'designs')).toEqual(['plans', 'designs', 'built']);
    // Single relationships remain accessible on their own content tab.
    expect(model.contextFor('formed', formed, hits).filter(group => group.relation === 'createdBy')[0].instances).toEqual([design]);
});

describe('click stack model', () => {
    it('keeps permitted massing above areas and names an area by all records land basis', () => {
        const stack = model.buildClickStack({ permittedArea: [
            { id: 'zone', item: { landBasis: 'zone' } }, { id: 'mixed', item: { landBasis: 'parcel' } }
        ], permitted: [{ id: 'body' }] });
        expect(kinds(stack)).toEqual(['permitted', 'permittedArea']);
        const translate = (_key, fallback) => fallback;
        expect(model.permittedTitle(stack.sections[0], translate)).toBe('Permitted massing');
        expect(model.permittedTitle(stack.sections[1], translate)).toBe('Source zoning area (2)');
        const plot = model.buildClickStack({ permittedArea: [{ id: 'zone', item: { landBasis: 'zone' } }] });
        expect(model.permittedTitle(plot.sections[0], translate)).toBe('Government-plan plot');
    });
    it('shows a parcel\'s "no zone" statement as a row that does not open', () => {
        const stack = model.buildClickStack({ permittedArea: [{ id: 'no-zone:p', noZone: true, onParcel: true }], parcels: [{ id: 'p' }] });
        expect(stack.sections.map(section => [section.kind, section.expandable])).toEqual([['permittedArea', false], ['parcels', true]]);
        expect(stack.expanded).toBe('parcels');
        expect(model.expand(stack, 'permittedArea')).toBe(stack);
        expect(kinds({ sections: model.visibleSections(stack) })).toEqual(['permittedArea', 'parcels']);
        expect(model.permittedTitle(stack.sections[0], (_key, fallback) => fallback)).toBe('Source zoning area');
    });
    it('orders plans, designs, built, permitted, formed parcel, cadastral parcels, showing only what is there', () => {
        expect(kinds(model.buildClickStack({ built: [{ id: 'b1' }], parcels: [{ id: 'p1' }] }))).toEqual(['built', 'parcels']);
        expect(kinds(model.buildClickStack({ parcels: [{ id: 'p1' }], permitted: [{ id: 'm1' }], built: [{ id: 'b1' }], formed: [{ id: 'f1' }] })))
            .toEqual(['built', 'permitted', 'formed', 'parcels']);
        expect(kinds(model.buildClickStack({ parcels: [{ id: 'p1' }], designs: [{ id: 'd1' }], built: [{ id: 'b1' }], permitted: [{ id: 'm1' }], plans: [{ id: 'pl1' }], agreements: [{ id: 'a1' }] })))
            .toEqual(['plans', 'designs', 'built', 'permitted', 'parcels']);
        expect(kinds(model.buildClickStack({ agreements: [{ id: 'a1' }], plans: [{ id: 'pl1' }], designs: [{ id: 'd1' }] })))
            .toEqual(['plans', 'designs']);
        expect(model.buildClickStack({}).sections).toEqual([]);
        expect(kinds(model.buildClickStack({ ground: [{ id: 'here' }] }))).toEqual(['ground']);
        expect(model.buildClickStack({ ground: [{ id: 'here' }] }).expanded).toBe('ground');
    });

    it('relates plans to exact design identities and labels missing members', () => {
        const d1 = { id: 'local-1', cid: 'bafy-design-one', label: 'Road' };
        const d2 = { id: 'local-2', serverId: 'server-2', label: 'Park' };
        const plan = { id: 'pl', content: { designCids: ['bafy-design-one', 'bafy-missing'] } };
        const hits = { plans: [plan], agreements: [{ id: 'ag' }], designs: [d1, d2] };
        expect(model.contextFor('plans', plan, hits).map(group => [group.relation, group.instances.map(item => item.id)]))
            .toEqual([['includedDesigns', ['local-1', 'bafy-missing']]]);
        expect(model.contextFor('designs', d1, hits).map(group => [group.relation, group.instances.map(item => item.id)]))
            .toEqual([['memberPlans', ['pl']]]);
        expect(model.contextFor('designs', d2, hits)).toEqual([]);
    });

    it('keeps published CID membership separate from an edited local design with the same local id', () => {
        const edited = { id: 'local-1', cid: 'bafy-new-version', label: 'Edited road' };
        const plan = { id: 'pl-old', designCids: ['bafy-old-version'] };
        const hits = { plans: [plan], agreements: [{ id: 'ag-old' }], designs: [edited] };
        const planMember = model.contextFor('plans', plan, hits)[0].instances[0];
        expect(planMember).toMatchObject({ id: 'bafy-old-version', serverId: 'bafy-old-version' });
        expect(model.contextFor('designs', edited, hits).map(group => group.kind)).toEqual([]);
    });

    it('uses a reverse-membership CID witness when a plan summary has no design list', () => {
        const current = { id: 'local-1', cid: 'bafy-current', label: 'Current revision' };
        const stale = { id: 'local-1', cid: 'bafy-stale', label: 'Stale revision' };
        const planSummary = { id: 'plan-1', membershipDesignCid: 'bafy-current', label: 'Plan' };
        const groups = model.contextFor('designs', current, { designs: [current, stale], plans: [planSummary] });
        expect(groups.map(group => [group.relation, group.instances.map(item => item.id)]))
            .toEqual([['memberPlans', ['plan-1']]]);
        expect(model.contextFor('designs', stale, { designs: [current, stale], plans: [planSummary] })).toEqual([]);
    });

    it('keeps the design-to-plan navigation visible even for a single plan', () => {
        const design = { id: 'd1', label: 'Road' };
        const plan = { id: 'pl1', content: { designs: [{ proposalId: 'd1' }] } };
        const hits = { designs: [design], plans: [plan] };
        expect(model.contextFor('designs', design, hits).map(group => group.kind)).toEqual(['plans']);
        expect(model.contextFor('designs', design, hits)[0].instances).toEqual([plan]);
        expect(model.contextFor('designs', design, { designs: [design], plans: [{ id: 'pl2' }, plan] }))
            .toHaveLength(1);
        // The relationship still navigates when its target isn't represented in the current stack.
        expect(model.contextFor('plans', plan, { designs: [] })[0].instances)
            .toEqual([{ id: 'd1', label: 'd1' }]);
    });

    it('counts instances, selects the newest design, and drops duplicates', () => {
        const stack = model.buildClickStack({
            designs: [{ id: 'old', createdAt: '2026-01-01' }, { id: 'new', createdAt: '2026-10-01' }, { id: 'old', createdAt: '2026-01-01' }],
            parcels: [{ id: 'p2' }, { id: 'p1' }]
        });
        const designs = stack.sections[0];
        expect(designs.count).toBe(2);
        expect(designs.multi).toBe(true);
        expect(designs.instances.map(item => item.id)).toEqual(['new', 'old']);
        expect(model.selectedInstance(stack, 'designs').id).toBe('new');
        expect(stack.sections[1].instances.map(item => item.id)).toEqual(['p2', 'p1']);
        expect(stack.topRef).toBe('designs:new');
    });

    it('selects the topmost section at the point; a formed parcel expands like any parcel', () => {
        const hits = { designs: [{ id: 'd' }], built: [{ id: 'b' }], formed: [{ id: 'f' }], parcels: [{ id: 'p' }] };
        expect(model.buildClickStack(hits).expanded).toBe('designs');
        // A road's leftover piece: no design under the click, the formed piece is the ground to build on.
        expect(model.buildClickStack({ formed: [{ id: 'f' }], parcels: [{ id: 'p' }] }).expanded).toBe('formed');
        const stack = model.buildClickStack(hits);
        expect(model.expand(stack, 'formed').expanded).toBe('formed');
        expect(model.expand(stack, 'built').expanded).toBe('built');
    });

    it('selects the clicked building on formed ground, whatever section was expanded before', () => {
        // The reported click: an existing building on a formed parcel whose designs are only on the parcel.
        const hits = {
            designs: [{ id: 'layout', onParcel: true }, { id: 'other', onParcel: true }],
            built: [{ id: 'garage' }, { id: 'shed', onParcel: true }],
            formed: [{ id: 'f' }], parcels: [{ id: 'p' }]
        };
        const stack = model.buildClickStack(hits);
        expect(stack.expanded).toBe('built');
        expect(stack.selectedKind).toBe('built');
        expect(stack.topRef).toBe('built:garage');
        // Expanding the formed parcel leaves no trace: the same click picks the building again.
        expect(model.expand(stack, 'formed').expanded).toBe('formed');
        expect(model.buildClickStack(hits).expanded).toBe('built');
        expect(model.buildClickStack(hits, { remembered: 'formed' }).expanded).toBe('built');
    });

    it('picks a design that only authors ground after the building and the formed parcel on it', () => {
        const layout = { id: 'layout', ground: true, createdAt: 9 };
        // Formed ground inside a parcel layout: the formed parcel, not the layout under it.
        const open = model.buildClickStack({ designs: [layout], formed: [{ id: 'f' }], parcels: [{ id: 'p' }] });
        expect(kinds(open)).toEqual(['designs', 'formed', 'parcels']);
        expect(open.expanded).toBe('formed');
        expect(open.topRef).toBe('formed:f');
        // An existing building standing there is above both.
        const house = model.buildClickStack({ designs: [layout], built: [{ id: 'house' }], formed: [{ id: 'f' }], parcels: [{ id: 'p' }] });
        expect(house.expanded).toBe('built');
        // A drawn building is above everything, and is the Design section's instance although the layout is newer.
        const drawn = model.buildClickStack({ designs: [layout, { id: 'tower', createdAt: 1 }], built: [{ id: 'house' }], formed: [{ id: 'f' }], parcels: [{ id: 'p' }] });
        expect(drawn.expanded).toBe('designs');
        expect(drawn.sections[0].instances.map(item => item.id)).toEqual(['tower', 'layout']);
        expect(drawn.topRef).toBe('designs:tower');
        // The layout still comes before the cadastral parcel it stands on.
        expect(model.buildClickStack({ designs: [layout], parcels: [{ id: 'p' }] }).expanded).toBe('designs');
    });

    it('puts the point\'s own hits before what only stands on its parcel, and opens and closes on the point', () => {
        const hits = {
            designs: [{ id: 'newest', createdAt: 3, onParcel: true }, { id: 'older', createdAt: 1, onParcel: true }],
            built: [{ id: 'shed', onParcel: true }, { id: 'house' }],
            parcels: [{ id: 'p' }]
        };
        const stack = model.buildClickStack(hits);
        expect(kinds(stack)).toEqual(['designs', 'built', 'parcels']);
        expect(stack.sections.map(section => section.atPoint)).toEqual([false, true, true]);
        expect(stack.sections[1].instances.map(item => item.id)).toEqual(['house', 'shed']);
        expect(stack.sections[1].multi).toBe(true);
        expect(stack.sections[0].instances.map(item => item.id)).toEqual(['newest', 'older']);
        // The building under the point opens and is the top; the parcel's proposals wait for their row.
        expect(stack.expanded).toBe('built');
        expect(stack.topRef).toBe('built:house');
        // Open ground: the parcel opens; a second click on the same parcel closes.
        const ground = model.buildClickStack({ designs: [{ id: 'd', onParcel: true }], parcels: [{ id: 'p' }] });
        expect(ground.expanded).toBe('parcels');
        expect(model.clickAction(ground.topRef, model.buildClickStack({ designs: [{ id: 'd', onParcel: true }], parcels: [{ id: 'p' }] }))).toBe('retain');
        expect(model.selectInstance(ground, 'designs', 'd').topRef).toBe('parcels:p');
    });

    it('keeps a chosen instance, and the top reference follows it', () => {
        const hits = { designs: [{ id: 'a', createdAt: 2 }, { id: 'b', createdAt: 1 }] };
        const stack = model.selectInstance(model.buildClickStack(hits), 'designs', 'b');
        expect(model.selectedInstance(stack, 'designs').id).toBe('b');
        expect(stack.topRef).toBe('designs:b');
        expect(model.selectedInstance(model.buildClickStack(hits, { selected: { designs: 'b' } }), 'designs').id).toBe('b');
    });

    it('closes on the same topmost object or on empty ground, and switches to a different spot', () => {
        const here = model.buildClickStack({ built: [{ id: 'b1' }], parcels: [{ id: 'p' }] });
        const there = model.buildClickStack({ built: [{ id: 'b2' }], parcels: [{ id: 'p' }] });
        const empty = model.buildClickStack({});
        expect(model.clickAction(null, here)).toBe('open');
        expect(model.clickAction(here.topRef, here)).toBe('retain');
        expect(model.clickAction(here.topRef, there)).toBe('open');
        expect(model.clickAction(here.topRef, empty)).toBe('close');
        expect(model.clickAction(null, empty)).toBe('none');
    });
});

it('frames an object opened from a list or link only when it is out of view or too small to see', () => {
    const view = { left: 40, top: 40, right: 600, bottom: 700 };
    expect(model.framingNeeded({ left: 100, top: 100, right: 200, bottom: 180 }, view)).toBe(false);
    expect(model.framingNeeded({ left: 560, top: 100, right: 700, bottom: 180 }, view)).toBe(true);
    expect(model.framingNeeded({ left: -900, top: -400, right: -800, bottom: -300 }, view)).toBe(true);
    expect(model.framingNeeded({ left: 300, top: 300, right: 305, bottom: 304 }, view)).toBe(true);
    expect(model.framingNeeded({ left: 300, top: 300, right: 305, bottom: 304 }, view, 4)).toBe(false);
    expect(model.framingNeeded({ left: NaN, top: 0, right: 1, bottom: 1 }, view)).toBe(false);
    expect(model.framingNeeded(null, view)).toBe(false);
});

it('opens the parcel first under a zoning outline drawn only as context, and keeps the zone one row away', () => {
    const zone = { id: 'zone', item: { role: 'permitted', assessment: { meaning: 'zoning-area' } } };
    const hits = { permittedArea: [zone], parcels: [{ id: 'p1' }] };
    // Permitted on: the zone is on top and opens.
    const shown = model.buildClickStack(hits);
    expect([shown.expanded, shown.topRef]).toEqual(['permittedArea', 'permittedArea:zone']);
    // Permitted off: the same hits, the parcel opens; the zone is still a row just above it.
    const context = model.buildClickStack(hits, { background: ['permitted', 'permittedArea'] });
    expect(kinds(context)).toEqual(['permittedArea', 'parcels']);
    expect([context.expanded, context.topRef]).toEqual(['parcels', 'parcels:p1']);
    expect(model.visibleSections(context).map(section => section.kind)).toEqual(['permittedArea', 'parcels']);
    expect(model.selectInstance(context, 'permittedArea', 'zone').topRef).toBe('parcels:p1');
    // A repeat click on the same spot keeps the parcel open; with only the zone there, the zone opens.
    expect(model.clickAction(context.topRef, model.buildClickStack(hits, { background: ['permittedArea'] }))).toBe('retain');
    expect(model.buildClickStack({ permittedArea: [zone] }, { background: ['permittedArea'] }).expanded).toBe('permittedArea');
});
