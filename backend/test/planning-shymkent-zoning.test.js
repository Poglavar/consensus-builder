import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { bbox } from '@turf/turf';
import { describe, expect, it } from 'vitest';
import { parseCityConfigs } from '../../scripts/lib/city-configs.mjs';
import { createShymkentZoningProvider, shymkentZoningSource } from '../planning/providers/shymkent-zoning.js';
import { planningParcel, planningRecord, planningRepresentations } from '../planning/sources.js';
import { createMcpDraftTools } from '../agents/mcp-drafts.js';
import { sourceSystemCatalogue } from '../routes/source-system.js';

const { id: source, city, edition, snapshotFilename } = shymkentZoningSource;
const read = file => readFileSync(new URL(file, import.meta.url));
const recordId = 'genplan_polygon_funczones.568';

describe('Shymkent municipal zoning', () => {
    it('registers the source and shares every snapshot identity with its overview', () => {
        const config = parseCityConfigs(read('../../frontend/data/city-configs.js').toString());
        expect(config.shymkent.planning.sourceIds).toEqual([source]);
        const family = sourceSystemCatalogue().abstractions.find(item => item.id === 'planning');
        expect(family.sources.find(item => item.id === source)).toMatchObject({ adapter: 'kz-municipal-zoning' });
        const snapshot = JSON.parse(gunzipSync(read(`../planning/data/${snapshotFilename}`)));
        const overview = JSON.parse(read(`../../frontend/data/planning/${source}-overview.json`));
        expect(overview).toMatchObject({ sourceId: source, bbox: bbox(snapshot) });
        expect(overview.zones).toHaveLength(24553);
        expect(overview.zones.map(([id]) => id)).toEqual(snapshot.features.map(feature => feature.id));
        expect(snapshot.features.filter(feature => feature.properties.geometryRepair)).toHaveLength(271);
    });

    it('reads full municipal polygons and uses the same record for MCP design sites', async () => {
        const { items: [record] } = await planningRecord(null, { source, city, recordId });
        expect(record).toMatchObject({
            source: { recordId, edition, kind: 'reference', capabilities: { areas: true, volumes: false } },
            authority: { effect: 'unknown', applicability: 'unresolved' },
            use: { group: 'public', label: 'Территории спортивных сооружений', stage: 'planned' },
            metrics: { heightM: null }, constraints: [], volumes: [],
            sourceEvidence: { rules: { revisionVerification: 'unverified' } }
        });
        const viewport = await planningRepresentations(null, { source, city, bbox: bbox(record.site), limit: 1000 });
        expect(viewport.items.some(item => item.source.recordId === recordId)).toBe(true);

        const tools = createMcpDraftTools({ appOrigin: 'https://app.example', read: {
            siteOfDesign: design => design.site,
            request: (path, query) => path === '/planning/record'
                ? planningRecord(null, query)
                : { binding: { coverage: 'complete', parcels: [] } }
        } });
        const draft = await tools.draftParcelLayout({ city, planningArea: { source, recordId }, algorithm: 'equal', count: 2 });
        expect(draft.design.site).toEqual(record.site);
        expect(draft.design.sourceReferences[0]).toMatchObject({ providerId: source, recordId, edition });
    });

    it('returns the overlapping municipal zones for a cadastral parcel with the approved plan link', async () => {
        const { items: [zone] } = await planningRecord(null, { source, city, recordId });
        const parcel = { type: 'Feature', id: 'KZ-SHYMKENT-PKK-sample', properties: {}, geometry: zone.site };
        const provider = createShymkentZoningProvider(shymkentZoningSource, {
            snapshot: async () => ({ type: 'FeatureCollection', features: [
                { ...parcel, id: recordId, properties: zone.sourceEvidence.properties }
            ] }),
            parcelProvider: descriptor => {
                expect(descriptor.id).toBe('kz-shymkent-pkk');
                return { queryIds: async ids => {
                    expect(ids).toEqual([parcel.id]);
                    return { complete: true, features: [parcel] };
                } };
            }
        });
        const { items: [record] } = await planningParcel(null, { source, city, parcel: parcel.id }, [provider]);
        expect(record).toMatchObject({
            source: { recordId, url: 'https://primeminister.kz/ru/decisions/17102023-916' },
            constraints: [], volumes: [],
            sourceEvidence: { parcelOverlap: { parcelId: parcel.id }, rules: { revisionVerification: 'unverified' } }
        });
        expect(record.sourceEvidence.parcelOverlap.share).toBeCloseTo(1);
        expect(record.proposal).toEqual(zone.proposal);
        expect((await planningParcel(null, { source, city, parcel: 'OTHER-SOURCE-1' }, [provider])).items).toEqual([]);
    });
});
