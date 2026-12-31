// Pure rules of the click stack (click-stack.md): which sections a map click shows and in what
// order, how many instances each holds and which is selected, which section a click selects, and
// whether a click closes the panel or shows a new spot. No DOM; the panel renders the result.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') root.__clickStackModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // Count and total area of the selected parcels. `featureFor(id)` gives a parcel's live feature
    // (or null), `areaOf(feature)` its measured area in m². A parcel whose feature or area is
    // missing still counts, but adds no area, and is reported as unmeasured; with nothing measured
    // the total is null (unknown), never 0.
    function summarizeSelection(ids, { featureFor, areaOf } = {}) {
        const list = Array.isArray(ids) ? ids : [];
        let total = 0;
        let measured = 0;
        for (const id of list) {
            let area = null;
            try {
                const feature = typeof featureFor === 'function' ? featureFor(id) : null;
                area = feature && typeof areaOf === 'function' ? areaOf(feature) : null;
            } catch (_) { area = null; }
            if (typeof area === 'number' && Number.isFinite(area) && area > 0) {
                total += area;
                measured += 1;
            }
        }
        return { count: list.length, area: measured > 0 ? total : null, unmeasured: list.length - measured };
    }


    // Top to bottom. A formed parcel is live ground a design made (the pieces a road leaves of a
    // parcel): it opens like a cadastral parcel, and is where the next design starts. Cadastral
    // parcels below it are the originals it came from. Ground is bare land with no register (the
    // former ground menu): it offers what can be drawn there, and shows only when nothing else is.
    const ORDER = Object.freeze(['agreements', 'plans', 'designs', 'built', 'permitted', 'permittedArea', 'formed', 'parcels', 'ground']);
    const MULTI = new Set(['agreements', 'plans', 'designs', 'built', 'permittedArea', 'permitted', 'formed', 'parcels']);
    const EXPANDABLE = new Set(['agreements', 'plans', 'designs', 'built', 'permittedArea', 'permitted', 'formed', 'parcels', 'ground']);
    const NEWEST_FIRST = new Set(['agreements', 'plans', 'designs']);

    const time = value => {
        const parsed = typeof value === 'number' ? value : Date.parse(value || '');
        return Number.isFinite(parsed) ? parsed : -Infinity;
    };
    const refOf = (kind, id) => `${kind}:${id}`;
    function permittedKind(item) {
        return item?.assessment?.meaning === 'zoning-area' || (Array.isArray(item?.areas) && item.areas.length)
            ? 'permittedArea' : 'permitted';
    }
    function permittedTitle(section, translate) {
        const massing = section.kind === 'permitted';
        const plot = !massing && section.instances.every(instance => instance.item?.landBasis === 'zone');
        const designation = section.instances.every(instance => instance.item?.assessment?.meaning === 'restriction');
        const label = designation ? translate('planningViews.designation', 'Planning designation')
            : massing ? translate('planningViews.sourceProposal', 'Permitted massing')
            : plot ? translate('planningViews.governmentPlanPlot', 'Government-plan plot') : translate('planningViews.zoningArea', 'Source zoning area');
        return section.multi ? `${label} (${section.count})` : label;
    }

    function instancesOf(kind, list) {
        const seen = new Set(), out = [];
        for (const item of Array.isArray(list) ? list : []) {
            const id = item && item.id !== undefined && item.id !== null ? String(item.id) : '';
            if (!id || seen.has(id)) continue;
            seen.add(id);
            out.push({ ...item, id, ref: refOf(kind, id) });
        }
        // What is under the point comes before what only stands on its parcel (onParcel); a design
        // drawn as a body comes before one that only authors the ground (`ground`).
        const near = item => (item.onParcel ? 1 : 0);
        const below = item => (item.ground ? 1 : 0);
        out.sort((a, b) => near(a) - near(b) || below(a) - below(b) || (NEWEST_FIRST.has(kind)
            ? time(b.createdAt) - time(a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : 0));
        return out;
    }

    // The section's selected instance when the section has something under the point: only those
    // open by default and decide whether the same click closes the panel. A section holding only
    // what stands on the parcel (its buildings and proposals) waits for its row to be clicked.
    function pointSections(sections) {
        return sections.filter(section => section.atPoint);
    }

    // What a click selects: the object drawn on top at the point. A design's body (a building, a
    // park, a road) is above the buildings and massing there, and those are above the ground. A
    // design that only authors ground (a parcel layout) lies under the parcels it formed, so its
    // section is picked after Formed. Nothing kept from an earlier click changes the pick.
    const GROUND_DESIGN_RANK = ORDER.indexOf('formed') + 0.5;
    function pickRank(section) {
        if (section.kind === 'designs' && !section.instances.some(item => !item.onParcel && !item.ground)) return GROUND_DESIGN_RANK;
        return ORDER.indexOf(section.kind);
    }

    // `background` lists kinds drawn only as context (zoning outlines while the Permitted layer is
    // off): they stay in the stack, one row away, but open first only when nothing else is there.
    function topSection(sections, background = []) {
        const byRank = list => list.slice().sort((a, b) => pickRank(a) - pickRank(b))[0] || null;
        const atPoint = pointSections(sections).filter(section => section.expandable);
        return byRank(atPoint.filter(section => !background.includes(section.kind))) || byRank(atPoint)
            || sections.find(section => section.expandable) || null;
    }

    function topRefOf(sections, background) {
        const top = topSection(sections, background) || sections[0];
        return top ? top.instances[top.selectedIndex].ref : null;
    }

    // hits: { plans, designs, built, permitted, formed, parcels } arrays of { id, label, ... }.
    // options.selected: { [kind]: id } to keep a chosen instance (a strip click) when the same
    // spot is rebuilt. options.background: kinds that open first only when nothing else is at the
    // point (topSection).
    function buildClickStack(hits = {}, options = {}) {
        const plans = instancesOf('plans', hits.plans);
        const plan = plans.find(item => item.id === options.selected?.plans) || plans[0];
        hits = { ...hits, agreements: (hits.agreements || []).filter(item => plan?.cid && (item.plan?.cid || item.planCid) === plan.cid) };
        const sections = [];
        for (const kind of ORDER) {
            const instances = instancesOf(kind, hits[kind]);
            if (!instances.length) continue;
            const wanted = options.selected && options.selected[kind];
            const chosen = wanted ? instances.findIndex(item => item.id === String(wanted)) : -1;
            sections.push({ kind, instances, count: instances.length, multi: MULTI.has(kind) && instances.length > 1,
                expandable: EXPANDABLE.has(kind) && !instances.every(item => item.noZone), selectedIndex: chosen >= 0 ? chosen : 0,
                atPoint: instances.some(item => !item.onParcel) });
        }
        const background = Array.isArray(options.background) ? options.background : [];
        const expandedSection = topSection(sections, background);
        return { sections, background, expanded: expandedSection ? expandedSection.kind : null, selectedKind: expandedSection ? expandedSection.kind : null, topRef: topRefOf(sections, background) };
    }

    // Selection is a map mode, not a hit at a point. Its section exists with zero members too.
    function buildSelectionStack(summary, { expanded = true } = {}) {
        const instance = { ...summary, id: 'current', ref: 'selection:current' };
        return { sections: [{ kind: 'selection', instances: [instance], count: summary.count,
            multi: false, expandable: true, selectedIndex: 0, atPoint: false }],
            expanded: expanded ? 'selection' : null, selectedKind: 'selection', topRef: instance.ref };
    }

    // A repeat click retains selection. Empty ground deselects; another object replaces it.
    function clickAction(openTopRef, next) {
        if (!next || !next.topRef) return openTopRef ? 'close' : 'none';
        if (openTopRef && openTopRef === next.topRef) return 'retain';
        return 'open';
    }

    // Expanding a section collapses the others.
    function expand(stack, kind) {
        const section = stack.sections.find(item => item.kind === kind);
        if (!section || !section.expandable) return stack;
        return { ...stack, expanded: kind, selectedKind: kind };
    }

    function selectInstance(stack, kind, id) {
        const sections = stack.sections.map(section => {
            if (section.kind !== kind) return section;
            const index = section.instances.findIndex(item => item.id === String(id));
            return index < 0 ? section : { ...section, selectedIndex: index };
        });
        return { ...stack, sections, topRef: topRefOf(sections, stack.background) };
    }

    // Keep the complete hit inventory while showing only the selected level and its neighbours.
    function visibleSections(stack) {
        if (!stack?.sections?.length) return [];
        // Observed buildings are baseline objects, not members of the surrounding authored plan. The
        // zoning of the land under one, and a planning designation at the spot
        // (planning/restrictions.js: a listed building, a monument), are facts about what stands
        // there, so those sections stay beside the building.
        const regulates = section => section.kind === 'permittedArea' || section.kind === 'permitted'
            && (section.instances || []).some(instance => instance.item?.assessment?.meaning === 'restriction');
        if (stack.selectedKind === 'built') return stack.sections.filter(section => section.kind === 'built' || section.kind === 'parcels' || regulates(section));
        const selected = Math.max(0, stack.sections.findIndex(section => section.kind === stack.selectedKind));
        // Observed buildings and permitted massing are not the authored chain, so when they sit
        // directly above the selected level the design above them shows too (the design that
        // formed a parcel stays one step away).
        let first = Math.max(0, selected - 1);
        while (first > 0 && ['built', 'permittedArea', 'permitted'].includes(stack.sections[first].kind)) first -= 1;
        return stack.sections.slice(first, selected + 2);
    }

    // A visible Design card already opens every parcel it uses from its source-parcel list.
    function sectionForSelector(stack, section) {
        if (section?.kind !== 'parcels' || !section.multi) return section;
        const designs = visibleSections(stack).find(candidate => candidate.kind === 'designs');
        const design = designs?.instances[designs.selectedIndex];
        const sourceIds = new Set((design?.proposal?.cadastreParcelIds || []).map(String));
        return section.instances.every(parcel => sourceIds.has(String(parcel.id))) ? { ...section, multi: false } : section;
    }

    function selectedInstance(stack, kind) {
        const section = stack.sections.find(item => item.kind === kind);
        return section ? section.instances[section.selectedIndex] : null;
    }

    // Context strips navigate relationships, never siblings of the selected object.
    function contextFor(kind, instance, hits = {}) {
        if (!instance) return [];
        const groups = [];
        const add = (position, target, property, items) => {
            const seen = new Set();
            const instances = items.filter(item => item?.id != null && !seen.has(String(item.id)) && seen.add(String(item.id))).map(item => ({ ...item, id: String(item.id) }));
            if (instances.length) groups.push({ position, kind: target, relation: property, instances, count: instances.length });
        };
        const id = String(instance.id);
        const designs = hits.designs || [], formed = hits.formed || [], parcels = hits.parcels || [];
        const sourceIds = item => (item.feature?.properties?.cadastreParcelIds || []).map(String);
        const contentOf = item => item?.content || item?.plan || item || {};
        const references = item => {
            const content = contentOf(item);
            const refs = [];
            const addValues = values => {
                if (Array.isArray(values)) values.forEach(value => {
                    if (value && typeof value === 'object') {
                        for (const key of ['proposalId', 'designId', 'localId', 'id', 'cid', 'serverId']) {
                            if (value[key] != null) refs.push(String(value[key]));
                        }
                    } else if (value != null) refs.push(String(value));
                });
                else if (values != null) refs.push(String(values));
            };
            const cids = item?.designCids ?? content.designCids;
            if (Array.isArray(cids) && cids.length) addValues(cids);
            else {
                addValues(item?.designIds);
                addValues(content.designIds);
                addValues(content.designs);
            }
            return new Set(refs);
        };
        const identities = item => new Set([item?.id, item?.localId, item?.proposalId, item?.cid, item?.serverId]
            .filter(value => value != null).map(String));
        const includesDesign = (container, design) => {
            if (container.membershipDesignCid) return [design?.cid, design?.serverId].includes(container.membershipDesignCid);
            const content = contentOf(container);
            const cids = container?.designCids ?? content.designCids;
            if (Array.isArray(cids) && cids.length) {
                const keys = [design?.cid, design?.serverId].filter(value => value != null).map(String);
                return keys.some(key => cids.map(String).includes(key));
            }
            const records = Array.isArray(content.designs) ? content.designs : null;
            if (records) {
                const row = records.find(value => {
                    const cid = value?.cid ?? value?.designCid;
                    if (cid != null) return String(cid) === String(design?.cid ?? design?.serverId ?? '');
                    return [...identities(value)].some(key => identities(design).has(key));
                });
                return !!row;
            }
            const refs = references(container), keys = identities(design);
            return [...keys].some(key => refs.has(key));
        };
        const designOfRef = ref => designs.find(item => identities(item).has(String(ref)))
            || { id: String(ref), serverId: String(ref), label: String(ref) };
        const designUsesParcel = (design, parcel) => {
            const ids = (design.proposal?.cadastreParcelIds || []).map(String);
            return ids.includes(String(parcel.id)) || sourceIds(parcel).some(id => ids.includes(id));
        };
        if (kind === 'plans') {
            const content = contentOf(instance);
            const records = Array.isArray(content.designs) ? content.designs : null;
            const members = records
                ? records.map(record => {
                    const cid = record?.cid ?? record?.designCid;
                    const keys = identities(record);
                    const found = cid != null
                        ? designs.find(item => [item?.cid, item?.serverId].some(value => value != null && String(value) === String(cid)))
                        : designs.find(item => [...identities(item)].some(key => keys.has(key)));
                    if (found) return found;
                    const ref = cid ?? record?.proposalId ?? record?.designId ?? record?.localId ?? record?.id ?? record?.serverId;
                    return ref == null ? null : { id: String(ref), ...(cid != null ? { serverId: String(ref) } : {}), label: record.title || String(ref) };
                }).filter(Boolean)
                : [...references(instance)].map(designOfRef);
            add('below', 'designs', 'includedDesigns', members);
        } else if (kind === 'built') {
            const by = instance.demolition?.proposalKey || instance.demolition?.proposalId;
            if (by) add('above', 'designs', 'affectedBy', [designs.find(item => identities(item).has(String(by)))
                || instance.affectedDesign || { id: String(by), label: String(by) }]);
        } else if (kind === 'designs') {
            add('above', 'plans', 'memberPlans', (hits.plans || []).filter(item => includesDesign(item, instance)));
            // A design that forms parcels (a parcel layout, a road) lists the ground it takes and
            // the parcels it forms as two tabs of one group, the ground it takes first.
            const pieces = formed.filter(item => String(item.designId) === id);
            const inputs = parcels.filter(item => designUsesParcel(instance, item));
            if (pieces.length && inputs.length) {
                const tabs = [];
                const tab = (target, property, items) => { const before = groups.length; add('below', target, property, items); tabs.push(...groups.splice(before)); };
                tab('parcels', 'affectsParcels', inputs);
                tab('formed', 'formedParcels', pieces);
                groups.push({ position: 'below', kind: 'formed', relation: 'designParcels', tabs, instances: tabs.flatMap(item => item.instances),
                    count: tabs.reduce((sum, item) => sum + item.count, 0) });
            } else if (pieces.length) add('below', 'formed', 'formedParcels', pieces);
            else add('below', 'parcels', 'affectsParcels', inputs);
        } else if (kind === 'formed') {
            if (instance.designId) add('above', 'designs', 'createdBy', [designs.find(item => identities(item).has(String(instance.designId))) || { id: String(instance.designId), label: instance.designLabel || String(instance.designId) }]);
            add('below', 'parcels', 'formedFrom', parcels.filter(item => sourceIds(instance).includes(String(item.id))));
        } else if (kind === 'parcels') {
            const parents = formed.filter(item => sourceIds(item).includes(id));
            if (parents.length) add('above', 'formed', 'formedParcels', parents);
            add('above', 'designs', 'designsOnParcel', designs.filter(item => designUsesParcel(item, instance)));
        }
        return groups;
    }

    // Whether an object opened from a list or link has to be brought into view. box is its screen
    // extent and view the part of the map the panels leave visible, both { left, top, right, bottom }
    // in map pixels. An object wholly inside the view and big enough to make out keeps the camera;
    // one partly or wholly outside it, or smaller than minPx across, is framed. No box: nothing to frame.
    function framingNeeded(box, view, minPx = 16) {
        const sides = item => item && [item.left, item.top, item.right, item.bottom].every(Number.isFinite);
        if (!sides(box) || !sides(view)) return false;
        const inside = box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom;
        return !inside || Math.max(box.right - box.left, box.bottom - box.top) < minPx;
    }

    // What a design does to the existing building under it, as the building's row says it: the
    // translation key and its English. A building its design redraws taller is kept (the derived
    // record's `extended`): extended, not replaced. `hasDesign`: the design is known by name.
    function builtOutcomeLabel(demolition, hasDesign) {
        if (demolition && demolition.extended) {
            return hasDesign ? { key: 'extendedBy', fallback: 'Extended by {{design}}' } : { key: 'extended', fallback: 'Extended' };
        }
        return hasDesign ? { key: 'demolishedBy', fallback: 'Replaced by {{design}}' } : { key: 'demolished', fallback: 'Replaced' };
    }

    return Object.freeze({ ORDER, builtOutcomeLabel, permittedKind, permittedTitle, framingNeeded, summarizeSelection, buildSelectionStack, buildClickStack, clickAction, expand, selectInstance, selectedInstance, visibleSections, sectionForSelector, contextFor });
});
