// One comparison for a selected parcel, independent of the layers drawn in the map or model.
(function (root) {
    'use strict';
    const hostSelector = '[data-parcel-measurement-comparison]';
    const contexts = new WeakMap();
    const buildingReads = new Map();
    const visible = host => host.isConnected && !host.closest('[hidden], [data-stack-hidden]');

    function prepare(host, feature, parcelId, idPrefix) {
        if (!host || !feature?.geometry) return;
        contexts.set(host, {
            feature, parcelId, idPrefix, location: root.EconomicSources.locationOf(feature)
        });
    }

    function buildingReadKey(box) {
        const { sources, combine } = root.buildingCellsFor(box);
        return JSON.stringify([box, sources, combine]);
    }

    function readBuildings(box, key = buildingReadKey(box)) {
        if (buildingReads.has(key)) return buildingReads.get(key);
        const read = root.BuildingSourceClient.loadBox({ kind: 'near', box }).then(result => {
            if (!result.complete) return null;
            const indexed = new Map(result.items.map(item => {
                const id = item.id ?? item.object_id;
                return [id == null ? item : `${item.source}:${id}`, item];
            }));
            return root.ProposalGain.dedupeCoincidentBuildings([...indexed.values()]);
        }).finally(() => buildingReads.delete(key));
        buildingReads.set(key, read);
        return read;
    }

    function footprint(building) {
        if (building.geometry?.type === 'Polygon' || building.geometry?.type === 'MultiPolygon') {
            return root.turf.feature(building.geometry);
        }
        return root.buildingFootprintFromFaces(building.faces, root.turf);
    }

    function permittedMetrics(item, floorHeightM) {
        if (!item?.volumes?.length) return null;
        const { grantedM3, conditionalM3, conditions } = root.PlanningEnvelopes.permittedVolume(item, root.turf);
        return {
            volume: grantedM3,
            floorArea: grantedM3 / floorHeightM,
            conditional: conditionalM3 > 0 ? {
                volume: conditionalM3, floorArea: conditionalM3 / floorHeightM, condition: conditions.join('; ')
            } : null
        };
    }

    function render(host, context) {
        if (!visible(host) || !context.dirty) return;
        context.dirty = false;
        if (context.buildings === undefined || context.permittedLoading) {
            if (!host.firstElementChild) {
                const status = host.ownerDocument.createElement('p');
                status.className = 'sheet-note';
                status.setAttribute('role', 'status');
                status.textContent = root.i18n.t('common.busy.loading');
                host.append(status);
            }
            return;
        }
        const { feature, location, idPrefix, buildings, permitted } = context;
        const comparison = root.MeasurementComparison;
        const floorHeightM = comparison.floorHeightM;
        const figures = root.ProposalGain.computeParcelMetrics(feature, buildings, root.proposedBuildings, {
            floorHeightM, turf: root.turf, footprintOf: footprint, heightOf: root.estimateBuildingHeightMeters
        });
        const metrics = {
            built: buildings ? { floorArea: figures.builtFloorArea, volume: figures.builtVolume } : null,
            planned: permittedMetrics(permitted, floorHeightM),
            proposed: figures.proposedVolume > 0 ? { floorArea: figures.proposedFloorArea, volume: figures.proposedVolume } : null
        };
        const plot = root.ProposalGain.plotOf(figures);
        if (!buildings) plot.builtFloorArea = null;
        const options = { location, parcel: true, idPrefix };
        const active = host.ownerDocument.activeElement;
        const focus = host.contains(active) ? active.id || active.parentElement?.className : null;
        const openSections = [...host.querySelectorAll('details[open]')].map(section => section.className);
        host.innerHTML = comparison.html(metrics, options);
        comparison.wire(host, { metrics, location, plots: [plot], parcel: true });
        for (const section of host.querySelectorAll('details')) {
            section.open = openSections.includes(section.className);
            if (section.className === focus) section.querySelector('summary')?.focus({ preventScroll: true });
        }
        if (focus) [...host.querySelectorAll('input[id]')].find(input => input.id === focus)?.focus({ preventScroll: true });
    }

    function updatePermitted(host, context) {
        const view = root.PlanningViews;
        const source = view?.getSource?.() || '';
        const key = JSON.stringify([source, view?.getScenario?.()]);
        if (context.planningKey === key) return;
        context.planningKey = key;
        context.permitted = null;
        context.dirty = true;
        if (!source || !view.readParcelMassing) {
            context.permittedLoading = false;
            return;
        }
        context.permittedLoading = true;
        view.readParcelMassing(context.feature, context.parcelId)
            .catch(error => {
                console.warn('Parcel permitted measurements unavailable', error);
                return null;
            })
            .then(item => {
                if (context.planningKey !== key || contexts.get(host) !== context) return;
                context.permitted = item;
                context.permittedLoading = false;
                context.dirty = true;
                render(host, context);
            });
    }

    function updateBuilt(host, context) {
        const box = context.box ??= root.turf.bbox(context.feature);
        const key = buildingReadKey(box);
        if (context.buildingKey === key) return;
        context.buildingKey = key;
        context.dirty = true;
        context.buildings = undefined;
        readBuildings(box, key)
            .catch(error => {
                console.warn('Parcel built measurements unavailable', error);
                return null;
            })
            .then(buildings => {
                if (contexts.get(host) !== context || context.buildingKey !== key) return;
                context.buildings = buildings;
                context.dirty = true;
                render(host, context);
            });
    }

    function opened(container) {
        const host = container?.querySelector(hostSelector);
        const context = contexts.get(host);
        if (!context || !visible(host)) return;
        updatePermitted(host, context);
        updateBuilt(host, context);
        render(host, context);
    }

    function refresh(kind) {
        for (const host of root.document.querySelectorAll(hostSelector)) {
            const context = contexts.get(host);
            if (!context?.buildingKey || !visible(host)) continue;
            if (kind === 'planning') updatePermitted(host, context);
            else if (kind === 'built') updateBuilt(host, context);
            else context.dirty = true;
            render(host, context);
        }
    }

    root.addEventListener('planninggeometrychange', () => refresh('planning'));
    root.addEventListener('proposedBuildingsUpdated', () => refresh('proposed'));
    root.document.addEventListener('building-layers-changed', () => refresh('built'));
    root.ParcelMeasurements = { prepare, opened, permittedMetrics, readBuildings, footprint };
})(window);
