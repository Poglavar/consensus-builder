// Growth entry points (docs/vocabulary.md, Growth rule): what the +1, +2, +3 and Other buttons on a
// clicked building and on a parcel selection do. Each gathers the existing buildings, asks which of
// them grow when a selected parcel carries more than one, and opens the Growth editor on the chosen
// buildings' own footprints with the limit already stated. The rule itself is the pure
// raised-existing-buildings.js; this file is its browser wiring.
(function (global) {
    'use strict';

    const doc = global.document;
    const rule = () => global.RaisedExistingBuildings;
    const log = (...args) => console.info(`[${new Date().toISOString()}] [Growth]`, ...args);

    function t(key, fallback, params = {}) {
        const value = global.i18n?.t?.(key, params);
        if (typeof value === 'string' && value && value !== key) return value;
        return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? params[name] : match));
    }

    // The existing buildings at least half inside some land, each with its height as the city's building
    // facts give it (buildings/building-fact-sources.js: the first of the city's sources that states one),
    // as the editor reads them.
    async function stock(land) {
        const features = await global.DemolitionIndex.stockUnder([land]);
        return global.BuildingFactSources.withFacts(rule().footprintsOnSite(features, land, global.turf), { fields: rule().FACTS });
    }

    // The parcels a site stands on, by the rule a design's declared parcels are checked with before
    // it goes on the map (plan-order.js computeBaseAncestry): every parcel the footprints reach into
    // by more than their allowance. A parcel under a corner of a building belongs to the design, or
    // the map would refuse it for standing on ground it does not name.
    function parcelsUnder(site) {
        const fabric = global.LiveParcelFabric, turf = global.turf;
        const footprint = turf.feature(site);
        const parcels = fabric.queryBounds(turf.bbox(footprint), { includeCorridors: false })
            .map(feature => ({ id: String(fabric.featureId(feature)), feature }));
        return global.__planOrder.computeBaseAncestry(footprint, parcels, { toleranceM: global.GeometryTolerances.designToleranceM(null) })
            .map(hit => String(hit.id));
    }

    // The settings a button states: `{ addedStoreys }` for +1, +2 and +3, nothing for Other, which
    // opens the editor on one added storey for the person to change.
    function settingsFor(choice) {
        const added = choice && Number.isInteger(choice.addedStoreys) ? choice.addedStoreys : rule().DEFAULTS.addedStoreys;
        return { ...rule().DEFAULTS, limit: 'added', addedStoreys: added };
    }

    // Open the Growth editor on the chosen buildings. Storeys can only be added to a known height:
    // where none of the buildings has one, the person is told and the editor opens on a total height.
    async function open(footprints, choice) {
        const site = global.__siteDraft.toMultiPolygon(rule().siteOf(footprints, features => global.__siteDraft.siteFromFeatures(features)));
        if (!site) throw new Error('Growth: the chosen buildings have no footprint to stand on.');
        let settings = settingsFor(choice);
        if (!rule().heightsKnown(footprints)) {
            await global.CbDialog.alert(t('growth.heightsUnknown',
                'No height is known for these buildings, so storeys cannot be added to them. State a total height instead.'));
            settings = { ...settings, limit: 'total' };
        }
        log(`opening on ${footprints.length} building(s), limit ${settings.limit}`);
        return global.startInstantProposalDesign('buildings', parcelsUnder(site), {
            site, editorPayload: { typology: rule().TYPOLOGY, context: { parameters: rule().parameters(settings) } }
        });
    }

    function none() {
        return global.CbDialog.alert(t('growth.noBuildings', 'No existing building stands here that could grow.')).then(() => false);
    }

    // One clicked building: its own footprint is the design's site, so nothing else on its parcel
    // (a shed, a neighbour) is part of the design.
    async function fromBuilding(feature, choice = null) {
        if (!feature?.geometry) return false;
        const footprints = await stock(feature.geometry);
        return footprints.length ? open(footprints, choice) : none();
    }

    // The selected parcels: every building on a parcel with one building, and the person's choice
    // among the buildings of a parcel with more.
    async function fromSelection(choice = null) {
        const fabric = global.LiveParcelFabric;
        const parcels = [...(global.multiParcelSelection?.selectedParcels || [])].map(String)
            .map(id => ({ id, feature: fabric.get(id) })).filter(parcel => parcel.feature);
        if (!parcels.length) return false;
        const footprints = await stock(global.__siteDraft.siteFromFeatures(parcels.map(parcel => parcel.feature)));
        if (!footprints.length) return none();
        const groups = rule().byParcel(parcels, footprints, global.turf);
        let ids = footprints.map(footprint => footprint.id);
        if (rule().needsChoice(groups)) {
            ids = await pick(groups, footprints, parcels);
            if (!ids) return false;
        }
        return open(rule().chosen(footprints, ids), choice);
    }

    // "Which buildings grow?": the buildings of every parcel that carries more than one, each a
    // checkbox, the largest on its parcel (its main building) ticked. Parcels with one building are
    // counted, not listed. Hovering or focusing a row outlines its building on the map.
    // Resolves to the chosen building ids, or null when the person cancels.
    function pick(groups, footprints, parcels) {
        const byId = new Map(footprints.map(footprint => [String(footprint.id), footprint]));
        const parcelOf = new Map(parcels.map(parcel => [String(parcel.id), parcel.feature]));
        const single = groups.filter(group => group.buildings.length === 1);
        const several = groups.filter(group => group.buildings.length > 1);
        const chosen = new Set(rule().mainIds(groups).map(String));
        const total = groups.reduce((count, group) => count + group.buildings.length, 0);

        const body = doc.createElement('div');
        body.className = 'growth-pick';
        const summary = doc.createElement('p');
        summary.className = 'growth-pick__summary';
        summary.setAttribute('role', 'status');
        const outbuildings = doc.createElement('label');
        outbuildings.className = 'cb-switch growth-pick__outbuildings';
        const allInput = doc.createElement('input');
        allInput.type = 'checkbox';
        allInput.setAttribute('role', 'switch');
        const allText = doc.createElement('span');
        allText.textContent = t('growth.pick.outbuildings', 'Include outbuildings');
        outbuildings.append(allInput, allText);
        body.append(summary, outbuildings);
        if (single.length) {
            const note = doc.createElement('p');
            note.className = 'growth-pick__note';
            note.textContent = t('growth.pick.single', 'Parcels with one building, all included: {{count}}', { count: single.length });
            body.append(note);
        }
        const list = doc.createElement('div');
        list.className = 'growth-pick__list';
        body.append(list);

        const boxes = [];
        const outline = id => global.highlightFeaturesForInspection?.(id ? [{ type: 'Feature', properties: {}, geometry: byId.get(id).geometry }] : []);
        several.forEach(group => {
            const label = global.ClickStackHits?.parcelLabel?.(group.parcelId, parcelOf.get(group.parcelId)) || group.parcelId;
            const set = doc.createElement('fieldset');
            set.className = 'growth-pick__parcel';
            const legend = doc.createElement('legend');
            legend.textContent = t('panel.parcel.multi.parcelLabel', 'Parcel {{number}}', { number: label });
            set.append(legend);
            group.buildings.forEach(building => {
                const id = String(building.id), footprint = byId.get(id);
                const row = doc.createElement('label');
                row.className = 'growth-pick__building';
                const box = doc.createElement('input');
                box.type = 'checkbox';
                box.checked = chosen.has(id);
                box.dataset.buildingId = id;
                box.dataset.main = String(building.main);
                const height = rule().existingHeightOf(footprint, rule().DEFAULTS.floorHeightM);
                const text = doc.createElement('span');
                text.textContent = [
                    building.main ? t('growth.pick.main', 'Main building') : t('growth.pick.outbuilding', 'Outbuilding'),
                    global.CbFormat.formatArea(building.areaM2),
                    height === null ? t('growth.pick.heightUnknown', 'height not known') : global.CbFormat.formatLength(height, { maxFractionDigits: 1 })
                ].join(' · ');
                row.append(box, text);
                row.addEventListener('mouseenter', () => outline(id));
                row.addEventListener('mouseleave', () => outline(null));
                box.addEventListener('focus', () => outline(id));
                box.addEventListener('blur', () => outline(null));
                boxes.push(box);
                set.append(row);
            });
            list.append(set);
        });

        let api = null;
        const sync = () => {
            summary.textContent = t('growth.pick.summary', 'Buildings chosen: {{chosen}} of {{total}}', { chosen: chosen.size, total });
            const others = boxes.filter(box => box.dataset.main !== 'true');
            allInput.checked = others.length > 0 && others.every(box => box.checked);
            const confirm = api?.getActionButton?.('continue');
            if (confirm) confirm.disabled = chosen.size === 0;
        };
        const set = (box, checked) => {
            box.checked = checked;
            if (checked) chosen.add(box.dataset.buildingId); else chosen.delete(box.dataset.buildingId);
        };
        boxes.forEach(box => box.addEventListener('change', () => { set(box, box.checked); sync(); }));
        allInput.addEventListener('change', () => {
            boxes.filter(box => box.dataset.main !== 'true').forEach(box => set(box, allInput.checked));
            sync();
        });

        api = global.CbDialog.open({
            title: t('growth.pick.title', 'Which buildings grow?'),
            size: 'md',
            className: 'growth-pick-dialog',
            body,
            actions: [
                { id: 'cancel', value: null, label: t('modal.common.cancel', 'Cancel'), role: 'secondary' },
                { id: 'continue', value: true, label: t('modal.track.curvature.continue', 'Continue'), role: 'primary', autofocus: true }
            ]
        });
        if (!api) return Promise.resolve(null);
        sync();
        return api.closed.then(result => {
            outline(null);
            return result === true && chosen.size ? [...chosen] : null;
        });
    }

    // A button's work, spinning for as long as it takes (the buildings are read from their sources)
    // and saying why when it cannot be done.
    function run(control, work) {
        const task = () => Promise.resolve().then(work).catch(error => {
            console.error(`[${new Date().toISOString()}] [Growth] could not start`, error);
            return global.CbDialog.alert(t('growth.failed', 'The buildings here could not be read. Try again.')).then(() => false);
        });
        return control && global.BusyControl ? global.BusyControl.track(control, task) : task();
    }

    global.GrowthEntry = { fromBuilding, fromSelection, run };
})(typeof window !== 'undefined' ? window : globalThis);
