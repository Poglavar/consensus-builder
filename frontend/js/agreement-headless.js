// Isolated formation host over the app's own handlers. Effects write only a private fabric;
// the caller supplies a loaded runtime, source parcels and designs, with no DOM or persistence.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.AgreementHeadless = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';
    const openGround = root.__openGround || (typeof require === 'function' ? require('./proposals/open-ground.js') : null);
    async function materialize({ designs, parcels, signal }) {
        const turf = root.turf;
        const fabric = root.createLiveParcelFabric({ geometry: turf });
        const mutation = fabric.beginMutation({ kind: 'mcp-ground' });
        const source = parcels.map(p => ({ ...structuredClone(p), properties: { ...p.properties, parcelId: String(p.id ?? p.properties.parcelId) } }));
        mutation.seedCadastre(source);
        const originals = new Map(source.map(f => [f.properties.parcelId, f]));
        const rows = designs.map(d => ({ ...structuredClone(d.content), proposalId: d.cid, cadastreParcelIds: d.parcelIds,
            createdAt: d.content.authoredAt, binding: d.binding, applied: true, lifecycleStatus: 'active' }));
        const store = { peekAllProposals: () => rows, getAllProposals: () => rows, getProposal: id => rows.find(r => r.proposalId === id), _indexProposal() {}, save() {} };
        const values = new Map(), people = new Map();
        const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
            removeItem: key => values.delete(key), keys: () => [...values.keys()] };
        const agents = { getAgent: id => people.get(id), getAllAgents: () => [...people.values()],
            addAgent: agent => people.set(agent.id, agent), updateAgent: (id, patch) => people.set(id, { ...people.get(id), ...patch }) };
        const options = { deferPresentation: true, _parcelMutation: { fabric: mutation, proposals: store, storage, agents } };
        const manager = Object.create(root.ProposalManager);
        let lastFailure;
        // This host has no Leaflet or persistence: effect ports write only the private fabric draft.
        manager._setLastApplyFailure = (_id, failure) => { lastFailure = failure; };
        manager._addFeaturesToMap = async features => mutation.upsertFeatures(features);
        manager._consumeFeaturesFromLiveFabric = features => mutation.removeIds(features.map(f => f.properties.parcelId));
        manager._markParcelProducedByProposal = () => {};
        // A design whose binding leaves part of its site on no parcel (a sliver between titles, an
        // unregistered street edge) stands partly on open ground, as on the map: the same host
        // (site minus its bound parcels, from the parcels handed in here) is a parent beside them.
        manager._openGroundHostCache = new Map();
        const parcelRepository = { getMany: ids => ids.map(id => originals.get(String(id))).filter(Boolean) };
        const formationOptions = async row => {
            if (!openGround.hasOpenGround(row)) return options;
            const hosted = await manager._openGroundHostFor(row, { ...options, parcelRepository });
            if (!hosted.ok) throw Object.assign(new Error(hosted.failure.message), hosted.failure);
            return { ...options, openGroundHost: hosted.host, openGroundParents: hosted.occupied };
        };
        const roads = rows.filter(r => r.roadProposal).map(r => ({ id: r.proposalId, geometry: r.roadProposal.definition.polygon }));
        const roadPieces = source.flatMap(parcel => root.__parcelArrangement.arrangementOf(parcel, parcel.properties.parcelId, roads).pieces
            .map(piece => root.__parcelArrangement.featureForPiece(piece, parcel)));
        mutation.replaceCadastreScope([...originals.keys()], roadPieces);
        // A road's land on open ground forms ground pieces, as on the map (_deriveCorridorOpenGround).
        manager._corridorOpenGroundCache = new Map();
        const roadGround = await manager._corridorOpenGroundFeatures(rows.filter(r => r.roadProposal), { ...options, parcelRepository });
        if (roadGround.failed.length) throw Object.assign(new Error(roadGround.failed[0].reason), roadGround.failed[0]);
        mutation.upsertFeatures(roadGround.features);
        let slice = Date.now();
        for (const row of root.__planOrder.orderFormations(rows)) {
            if (root.document && Date.now() - slice >= 8) {
                await new Promise(resolve => setTimeout(resolve, 0));
                slice = Date.now();
            }
            signal?.throwIfAborted();
            // A design on no parcel at all still forms on open ground, as the map apply does; one
            // with neither parcels nor open ground (a vote, an act on parcels) forms nothing here.
            if (!row.cadastreParcelIds.length && !openGround.hasOpenGround(row)) continue;
            const formation = await formationOptions(row);
            if (row.parcelLayout) {
                if (!await manager._applyParcelLayoutProposal(row.proposalId, row, formation)) throw Object.assign(new Error(lastFailure?.message || 'Layout could not form'), lastFailure);
            } else if (row.structureProposal) {
                const kind = row.structureProposal.kind;
                // Stations are content on their corridor; the app does not form new ground.
                if (!root.ProposalApplyStructures.structureNeedsGroundFormation(kind)) continue;
                const carved = manager._groundAfterLaterCorridors(row, [row.structureProposal.geometry], options, { earlier: true });
                if (!carved.geometries[0]) throw new Error('The corridors take the entire structure');
                const record = carved.corridorIds.length
                    ? root.ProposalApplyStructures.structureGroundRecord(row, carved.geometries[0]) : row;
                const parents = manager._resolveLiveFormationParents(record, row.proposalId, kind, formation);
                if (!parents.ok) throw Object.assign(new Error(parents.message), lastFailure);
                const formed = await manager._formStructureParcel(row.proposalId, record, record.structureProposal, carved.geometries[0], parents.ids, row.proposalId, parents.features, formation);
                if (!formed.ok) throw Object.assign(new Error(lastFailure?.message || 'Structure could not form'), lastFailure);
            } else if (row.buildingProposal) {
                const buildings = row.geometry?.buildings || [];
                const goal = root.__applyRoute.normalizeGoalKey(row.goal);
                if (root.ProposalApplyBuildings.shouldFormOwnBuildingParcel(row, goal)) {
                    // Roads already partition the private live fabric. Resolve the surviving
                    // material and reviewed take against those pieces, just as structure replay
                    // does, while keeping the immutable authored row in the agreement unchanged.
                    const landTake = row.geometry?.landTake;
                    const takeGeometry = landTake?.geometry || landTake;
                    const material = root.ProposalApplyBuildings.buildingMaterialGeometry(buildings, root.turf);
                    const carved = manager._groundAfterLaterCorridors(row,
                        [material, ...(takeGeometry ? [takeGeometry] : [])], options);
                    if (!carved.geometries[0]) throw new Error('A later corridor takes the entire building');
                    const record = { ...row, geometry: { ...row.geometry,
                        buildings: [{ ...buildings[0], geometry: carved.geometries[0] }],
                        ...(takeGeometry ? { landTake: landTake.geometry ? { ...landTake, geometry: carved.geometries[1] } : carved.geometries[1] } : {}) } };
                    const parents = manager._resolveLiveFormationParents(record, row.proposalId, 'building', formation);
                    if (!parents.ok) throw new Error(parents.message);
                    const formed = await manager._formBuildingParcel(row.proposalId, record, row.buildingProposal, carved.geometries[0], parents.ids, row.proposalId, parents.features, formation);
                    if (!formed.ok) throw Object.assign(new Error(lastFailure?.message || 'Building could not form'), lastFailure);
                }
            }
        }
        // Each formation above ran the map apply's partition check on its own pieces
        // (ProposalManager._checkFormedPartition); the same check over the whole partition closes
        // the read, then AgreementGround derives.
        mutation.checkCadastreScope(originals.keys());
        await mutation.prepare(); mutation.publish();
        return { records: rows, fabric, originals };
    }
    async function derive({ designs, parcels, signal }) {
        const result = await materialize({ designs, parcels, signal });
        return root.AgreementGround.derive({ designs: result.records, fabric: result.fabric, originals: result.originals });
    }
    return { derive, materialize };
});
