// The Kazakhstan archive scripts against fake servers: a page the server repeats is rejected instead of
// saved, the Almaty ArcGIS 10.2 layer (which ignores resultOffset) is paged by object-id ranges, a resumed
// run discards saved pages that fail the same check, and a small count difference is saved with its
// numbers while a large one still fails.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { archive, arcgisItem } from '../scripts/archive-kazakhstan-sources.mjs';
import { snapshotDistrict } from '../scripts/snapshot-kazakhstan-pkk.mjs';

const ALMATY = 'kz-almaty-mapalmaty-gzk';
const ALMATY_ENDPOINT = 'https://mapalmaty.kz/arcgis/rest/services/pg/pg_uzo/FeatureServer/10';
let outDir;
beforeEach(() => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kz-archive-test-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { fs.rmSync(outDir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const reply = body => ({ status: 200, text: async () => JSON.stringify(body) });
const savedCopy = file => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(outDir, file))));
const workPage = (work, index) => path.join(outDir, 'work', work, `page-${String(index).padStart(4, '0')}.json`);
const wfsFeature = gid => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [gid, gid] }, properties: { gid } });

// A WFS-shaped item whose pages come from `pages(index)`, reporting `total` features.
function wfsItem(total, pages) {
    return { name: 'test item', file: 'test.geojson.gz', work: 'test', pageSize: 2, idOf: feature => feature.properties.gid,
        async page(_fetch, index) { return { text: JSON.stringify({ numberMatched: total, timeStamp: '2026-12-01T00:00:00Z', features: pages(index) }), total, savedAt: '2026-12-01T00:00:00Z' }; },
        meta: { layer: 'egkn:test' } };
}

// An ArcGIS 10.2 layer like mapalmaty.kz: no pagination (resultOffset, orderByFields and resultRecordCount
// are ignored), at most maxRecordCount rows a query, object ids with gaps.
function arcgis102(count = 25, maxRecordCount = 10) {
    const rows = Array.from({ length: count }, (_, i) => ({ attributes: { objectid: 3 * i + 1, kad_nomer: String(1000 + i), owner_name: 'x' },
        geometry: { rings: [[[i, i], [i + 1, i], [i, i + 1], [i, i]]] } }));
    const requests = [];
    const fetchJson = async href => {
        const url = new URL(href);
        requests.push(url);
        const params = url.searchParams;
        if (url.pathname.endsWith('/10') && params.get('f') === 'json') {
            return reply({ currentVersion: 10.2, objectIdField: 'objectid', maxRecordCount,
                fields: [{ name: 'objectid' }, { name: 'kad_nomer' }, { name: 'owner_name' }] });
        }
        expect(url.pathname.endsWith('/10/query')).toBe(true);
        const where = params.get('where');
        let matched;
        if (where === '1=1') matched = rows;
        else {
            const range = /^objectid >= (\d+) AND objectid <= (\d+)$/.exec(where);
            if (!range) throw new Error(`unexpected where ${where}`);
            matched = rows.filter(row => row.attributes.objectid >= Number(range[1]) && row.attributes.objectid <= Number(range[2]));
        }
        if (params.get('returnCountOnly') === 'true') return reply({ count: matched.length });
        if (params.get('returnIdsOnly') === 'true') return reply({ objectIdFieldName: 'objectid', objectIds: matched.map(row => row.attributes.objectid).reverse() });
        const fields = params.get('outFields').split(',');
        return reply({ features: matched.slice(0, maxRecordCount).map(row => ({ geometry: row.geometry,
            attributes: Object.fromEntries(fields.map(name => [name, row.attributes[name]])) })),
            ...(matched.length > maxRecordCount ? { exceededTransferLimit: true } : {}) });
    };
    return { rows, requests, fetchJson };
}

describe('archive-kazakhstan-sources', () => {
    it('rejects a page that adds no new feature ids instead of saving it', async () => {
        const item = wfsItem(4, () => [wfsFeature(1), wfsFeature(2)]);
        await expect(archive(null, item, { outDir, gapMs: 0 })).rejects.toThrow(/page 1: no new feature ids/);
        expect(fs.existsSync(workPage('test', 0))).toBe(true);
        expect(fs.existsSync(workPage('test', 1))).toBe(false);
    });

    it('copies every feature of an ArcGIS 10.2 layer that ignores resultOffset, paging by object-id ranges', async () => {
        const server = arcgis102();
        await archive(server.fetchJson, await arcgisItem(server.fetchJson, ALMATY), { outDir, gapMs: 0 });
        const copy = savedCopy(`${ALMATY}.geojson.gz`);
        expect(copy.numberMatched).toBe(25);
        expect(copy.features.map(feature => feature.attributes.objectid).sort((a, b) => a - b)).toEqual(server.rows.map(row => row.attributes.objectid));
        expect(copy.features.every(feature => !('owner_name' in feature.attributes))).toBe(true);
        expect(copy.countCheck).toEqual({ reported: 25, saved: 25, difference: 0, tolerance: 5, accepted: true });
        expect(server.requests.some(url => url.searchParams.has('resultOffset'))).toBe(false);
        expect(fs.existsSync(path.join(outDir, 'work', ALMATY))).toBe(false);
    });

    it('on resume, discards saved pages that repeat an earlier page and fetches them again', async () => {
        const server = arcgis102();
        // What the old run saved: the server's first 10 rows, three times over.
        const repeated = JSON.stringify({ features: server.rows.slice(0, 10).map(row => ({ geometry: row.geometry,
            attributes: { objectid: row.attributes.objectid, kad_nomer: row.attributes.kad_nomer } })) });
        fs.mkdirSync(path.join(outDir, 'work', ALMATY), { recursive: true });
        for (const index of [0, 1, 2]) fs.writeFileSync(workPage(ALMATY, index), repeated);
        await archive(server.fetchJson, await arcgisItem(server.fetchJson, ALMATY), { outDir, gapMs: 0 });
        expect(savedCopy(`${ALMATY}.geojson.gz`).features).toHaveLength(25);
        const pageReads = server.requests.filter(url => url.pathname.endsWith('/query') && !url.searchParams.has('returnIdsOnly'));
        expect(pageReads).toHaveLength(2);
    });

    it('saves a copy whose count differs from the reported one by no more than the tolerance, with the numbers', async () => {
        const item = wfsItem(5, index => [wfsFeature(2 * index + 1), wfsFeature(2 * index + 2)].filter(feature => feature.properties.gid <= 4));
        await archive(null, item, { outDir, gapMs: 0 });
        expect(savedCopy('test.geojson.gz').countCheck).toEqual({ reported: 5, saved: 4, difference: -1, tolerance: 5, accepted: true });
    });

    it('still fails a copy whose count is far from the reported one, keeping the pages', async () => {
        const item = wfsItem(100, index => (index < 2 ? [wfsFeature(2 * index + 1), wfsFeature(2 * index + 2)] : []));
        await expect(archive(null, item, { outDir, gapMs: 0, countTolerance: 5 })).rejects.toThrow();
        expect(fs.existsSync(path.join(outDir, 'test.geojson.gz'))).toBe(false);
        expect(fs.existsSync(workPage('test', 0))).toBe(true);
    });
});

describe('snapshot-kazakhstan-pkk', () => {
    // A u_view district serving `served` parcels while reporting `reported`.
    const district = (served, reported) => async href => {
        const startIndex = Number(new URL(href).searchParams.get('startIndex'));
        const gids = Array.from({ length: served }, (_, i) => i + 1).slice(startIndex, startIndex + 1000);
        return reply({ type: 'FeatureCollection', numberMatched: reported, timeStamp: '2026-12-01T00:00:00Z', features: gids.map(wfsFeature) });
    };

    it('saves a district one parcel off the reported count, recording the difference', async () => {
        await snapshotDistrict(district(1500, 1501), 241, { outDir, gapMs: 0 });
        const copy = savedCopy('u_view-district-241.geojson.gz');
        expect(copy.features).toHaveLength(1500);
        expect(copy.countCheck).toEqual({ reported: 1501, saved: 1500, difference: -1, tolerance: 5, accepted: true });
    });

    it('still fails a district with a large gap', async () => {
        await expect(snapshotDistrict(district(1500, 1600), 92, { outDir, gapMs: 0 })).rejects.toThrow(/incomplete/);
        expect(fs.existsSync(path.join(outDir, 'u_view-district-92.geojson.gz'))).toBe(false);
    });

    it('rejects a page that repeats the previous one', async () => {
        const ignoresStartIndex = async () => reply({ numberMatched: 1500, timeStamp: '2026-12-01T00:00:00Z', features: Array.from({ length: 1000 }, (_, i) => wfsFeature(i + 1)) });
        await expect(snapshotDistrict(ignoresStartIndex, 160, { outDir, gapMs: 0 })).rejects.toThrow(/no new feature ids/);
        expect(fs.existsSync(workPage('district-160', 1))).toBe(false);
    });
});
