// K-GeoP public cadastral PNU/point lookup. The first-party Juso UI documents
// type=4 (PNU) and type=5 (longitude,latitude). Neither enumerates an area.
import { booleanPointInPolygon, feature as turfFeature, point as turfPoint } from '@turf/turf';
import { concatBytes } from './byte-utils.js';
import { parseUldkPolygonWkt } from './pl-uldk-point-source.js';
import { canonicalParcelFeature, providerHttpError, upstreamError, validateGeometry } from './source-contract.js';

const SOURCE_ID = 'kr-kgeop-geopass-parcel-geometry';
const ENDPOINT = 'https://www.kgeop.go.kr/geopass/api/getJusoList.do';
const PREFIX = 'KR-KGEOP-';
const PNU = /^[0-9]{19}$/;
const MAX_BYTES = 2 * 1024 * 1024;
const invalid = () => upstreamError('K-GeoP returned an invalid parcel response.');
const inputError = message => Object.assign(new Error(message), { status: 400, code: 'invalid-parcel-query' });
const validPoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
    && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;

export function createKgeopPointSource(descriptor, { fetchImpl = globalThis.fetch, timeoutMs = 15000,
    maxResponseBytes = MAX_BYTES } = {}) {
    if (descriptor?.adapter !== 'kgeop-point' || descriptor.id !== SOURCE_ID || descriptor.endpoint !== ENDPOINT
        || descriptor.idPrefix !== PREFIX || descriptor.idField !== 'addrPnu'
        || descriptor.outFields?.length !== 1 || descriptor.outFields[0] !== 'addrPnu'
        || descriptor.capabilities?.areaEnumeration !== false
        || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000
        || !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > MAX_BYTES) {
        throw new Error('Invalid K-GeoP parcel source descriptor.');
    }
    const result = (features, queryType, extra = {}) => ({ type: 'FeatureCollection', features,
        complete: true, sourceId: SOURCE_ID, returnsWGS84: true, queryType, ...extra });

    async function request(type, keyword, budgetSignal) {
        const url = new URL(ENDPOINT);
        url.search = new URLSearchParams({ type, keyword }).toString();
        const timeout = AbortSignal.timeout(timeoutMs);
        const signal = budgetSignal ? AbortSignal.any([timeout, budgetSignal]) : timeout;
        try {
            const response = await fetchImpl(url.href, { method: 'GET', redirect: 'error', credentials: 'omit',
                headers: { Accept: 'application/json' }, signal });
            if (!response.ok) throw providerHttpError(response);
            const length = response.headers.get('content-length');
            if (length && /^\d+$/.test(length) && Number(length) > maxResponseBytes) throw invalid();
            const reader = response.body?.getReader();
            if (!reader) throw invalid();
            const chunks = [];
            let size = 0;
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > maxResponseBytes) { await reader.cancel(); throw invalid(); }
                    chunks.push(value);
                }
            } finally { reader.releaseLock(); }
            let payload;
            try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(concatBytes(chunks, size))); }
            catch { throw invalid(); }
            if (![200, '200'].includes(payload?.code) || !Array.isArray(payload.jusoResult?.jusoList)
                || payload.jusoResult.jusoList.length > 1) throw invalid();
            // The provider's fixed response contains incidental fields. Project immediately;
            // never return/log/persist any provider attribute other than the native PNU.
            return payload.jusoResult.jusoList.map(record => {
                if (typeof record?.addrPnu !== 'string' || !PNU.test(record.addrPnu)
                    || typeof record.geom !== 'string' || record.geom.length > 1000000) throw invalid();
                let geometry;
                try { geometry = parseUldkPolygonWkt(record.geom.trim()); }
                catch { throw invalid(); }
                if (!validateGeometry(geometry)) throw invalid();
                return canonicalParcelFeature(descriptor, { type: 'Feature', geometry,
                    properties: { addrPnu: record.addrPnu } }, record.addrPnu);
            });
        } catch (error) {
            if (signal.aborted) throw upstreamError('K-GeoP parcel provider timed out.', 504);
            if (error?.status) throw error;
            throw upstreamError('K-GeoP parcel provider is unavailable.');
        }
    }

    async function queryPoint(point) {
        if (!validPoint(point)) throw inputError('Expected WGS84 [longitude, latitude].');
        const features = await request('5', point.join(','));
        if (features.some(feature => !booleanPointInPolygon(turfPoint(point), turfFeature(feature.geometry)))) throw invalid();
        return result(features, 'point', { point: [...point] });
    }

    async function queryIds(ids) {
        if (!Array.isArray(ids) || ids.length > 80 || ids.some(id => typeof id !== 'string'
            || !id.startsWith(PREFIX) || !PNU.test(id.slice(PREFIX.length)))) {
            throw inputError('Expected at most 80 canonical K-GeoP PNU IDs.');
        }
        const unique = [...new Set(ids)];
        const features = [], absentIds = [];
        const budget = AbortSignal.timeout(120000);
        for (const id of unique) {
            const rows = await request('4', id.slice(PREFIX.length), budget);
            // A documented successful empty list is absence; errors or a changed PNU are not.
            if (!rows.length) { absentIds.push(id); continue; }
            if (rows[0].id !== id) throw invalid();
            features.push(rows[0]);
        }
        return result(features, 'ids', { absentIds });
    }
    const unsupportedArea = async () => { throw Object.assign(new Error('K-GeoP supports point and exact-PNU reads; area enumeration is unavailable.'),
        { status: 422, code: 'parcel-source-area-unsupported' }); };
    return Object.freeze({ queryPoint, queryIds, queryBounds: unsupportedArea, queryGeometry: unsupportedArea });
}
