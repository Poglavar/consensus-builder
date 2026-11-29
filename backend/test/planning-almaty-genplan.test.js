import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { almatyGenplanSource, interpretAlmatyDrawing } from '../planning/providers/almaty-genplan.js';
import { planningRecord } from '../planning/sources.js';
import { createMcpDraftTools } from '../agents/mcp-drafts.js';
import { parseCityConfigs } from '../../scripts/lib/city-configs.mjs';

const { id: source, city, snapshotFilename } = almatyGenplanSource;
const read = path => readFileSync(new URL(path, import.meta.url));

describe('Almaty general-plan drawing', () => {
    it('opens citywide first and indexes every source face under the same ID at both zoom levels', () => {
        const config = parseCityConfigs(read('../../frontend/data/city-configs.js').toString());
        expect(config.almaty.planning.sourceIds).toEqual([source, 'almaty-pdp-cadastre-2026-11-24']);
        const exact = JSON.parse(gunzipSync(read(`../planning/data/${snapshotFilename}`)));
        const overview = JSON.parse(read(`../../frontend/data/planning/${source}-overview.json`));
        expect(overview.zones).toHaveLength(23528);
        expect(overview.zones.map(([id]) => id)).toEqual(exact.features.map(f => f.id));
        const codes = new Set(exact.features.map(f => f.properties.code));
        for (const code of ['Ж-1', 'Ж-2', 'Ж-3', 'Ж-4', 'Ж-5', 'О-1', 'П-2', 'Т-2', 'Р-3', null]) {
            expect(codes.has(code)).toBe(true);
        }
    });

    it('returns the reviewed pond and preserves the two islands in its exact design-site boundary', async () => {
        const recordId = 'almaty-reviewed-pond';
        const { items: [zone] } = await planningRecord(null, { source, city, recordId });
        expect(zone).toMatchObject({ source: { id: source, recordId }, use: { key: 'water' },
            sourceEvidence: { properties: { code: 'Р-4' }, layer: 'genplan_raster' } });
        expect(zone.site.type).toBe('Polygon');
        expect(zone.site.coordinates).toHaveLength(3);
    });

    it('uses the full reviewed school boundary for a planning-area draft through MCP', async () => {
        const recordId = 'almaty-reviewed-school-grid';
        const read = { siteOfDesign: design => design.site, request: (path, query) => path === '/planning/record'
            ? planningRecord(null, query) : { binding: { coverage: 'complete', parcels: [] } } };
        const tools = createMcpDraftTools({ read, appOrigin: 'https://app.example' });
        const draft = await tools.draftParcelLayout({ city, planningArea: { source, recordId }, algorithm: 'equal', count: 2 });
        const { items: [zone] } = await planningRecord(null, { source, city, recordId });
        expect(zone.site.type).toBe('Polygon');
        expect(draft.design.site).toEqual({ type: 'MultiPolygon', coordinates: [zone.site.coordinates] });
        expect(draft.design.sourceReferences[0]).toMatchObject({ providerId: source, recordId });
    });

    it('attributes storeys to the named housing class and retains unbounded or ambiguous cases', () => {
        for (const [code, storeys] of [['Ж-1', 3], ['Ж-2', 3], ['Ж-4', 12]]) {
            const zone = interpretAlmatyDrawing({ code, label: 'Жилая застройка', phase: 'first' });
            expect(zone).toMatchObject({ stage: 'planned', status: 'allowed', heightM: 3 * storeys,
                constraints: [{ quantity: 'storeys', evidence: 'derived', value: storeys, basis: expect.stringContaining('§7.2.1') },
                    { quantity: 'height', value: 3 * storeys, evidence: 'derived' }] });
        }
        for (const code of ['Ж-3', 'Ж-5', null]) {
            expect(interpretAlmatyDrawing({ code })).toMatchObject({ heightM: null, constraints: [] });
        }
    });
});
