// Area Monitor API endpoints
// POST /area-monitors - Create a new area monitor
// GET /area-monitors - List area monitors
// GET /area-monitors/:id - Get an area monitor with ownership breakdown, area and acquisition cost estimate
// HEAD /area-monitors/:id - Check area monitor existence

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { MAX_CELL_BBOX_KM2, POSTGIS_SRID, wgs84BboxAreaKm2 } from '../utils/helpers.js';
import { createJsonBodyValidator, isPlainObject, validators } from '../utils/request-validation.js';
import {
    buildOwnershipDetailBatchQuery,
    buildOwnershipType,
    buildCityOwnershipFlag,
    privateOwnershipShare
} from './parcels.js';
import { ACQUISITION_SQL, estimateAcquisition } from './area-monitor-acquisition.js';

const MAX_PARCELS = 400;

// A monitor's parcels: those with at least 1 m² inside its outline (alias p for the parcel, mg for the outline).
// A parcel that only shares an edge with the outline is not one: an outline traced along a parcel's boundary
// overlaps each neighbour by rounding noise, and counting them showed monitor 700 as 10 parcels where it covers
// one. The nightly area-monitor job in cadastre-data (parcels/fetch-area-monitor-parcels.js) applies the same rule.
const MONITOR_PARCEL_SQL = `p.current = true
              AND p.geom && mg.geom
              AND ST_Intersects(p.geom, mg.geom)
              AND ST_Area(ST_Intersection(p.geom, mg.geom)) >= 1`;
const MAX_NAME_LENGTH = 100;
const MIN_NAME_LENGTH = 3;
const MAX_MONITORS_PER_IP = 20;
const MAX_URL_LENGTH = 2048;
const MAX_FINGERPRINT_LENGTH = 64;
const MAX_POLYGON_VERTICES = 2000;
const MAX_POLYGON_RINGS = 100;
const MAX_MULTIPOLYGON_PARTS = 50;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 200;

function clientIpBucket(req) {
    const address = String(req.ip || req.connection?.remoteAddress || '').trim();
    return address ? ipKeyGenerator(address) : 'unknown';
}

function createRateLimiter({ windowMs, max, message }) {
    return rateLimit({
        windowMs,
        limit: max,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: clientIpBucket,
        validate: { trustProxy: false },
        message
    });
}

function validateRing(ring) {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const point of ring) {
        if (!Array.isArray(point) || point.length !== 2) return false;
        const [lng, lat] = point;
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
        if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
    }
    const first = ring[0], last = ring[ring.length - 1];
    if (!Array.isArray(first) || !Array.isArray(last)) return false;
    if (first[0] !== last[0] || first[1] !== last[1]) return false;
    return true;
}

function validateGeoJSONPolygon(polygon) {
    if (!isPlainObject(polygon)) return false;
    if (polygon.type === 'Polygon') {
        if (!Array.isArray(polygon.coordinates) || polygon.coordinates.length < 1) return false;
        return polygon.coordinates.every(validateRing);
    }
    if (polygon.type === 'MultiPolygon') {
        if (!Array.isArray(polygon.coordinates) || !polygon.coordinates.length) return false;
        return polygon.coordinates.every(poly =>
            Array.isArray(poly) && poly.length >= 1 && poly.every(validateRing)
        );
    }
    return false;
}

function validatePolygonBounds(polygon) {
    if (!validateGeoJSONPolygon(polygon)) {
        return 'Invalid polygon. Expected a valid GeoJSON Polygon with a closed ring.';
    }
    const parts = polygon.type === 'Polygon' ? [polygon.coordinates] : polygon.coordinates;
    if (parts.length > MAX_MULTIPOLYGON_PARTS) {
        return `Polygon has too many parts (max ${MAX_MULTIPOLYGON_PARTS}).`;
    }
    let ringCount = 0;
    let vertexCount = 0;
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const part of parts) {
        ringCount += part.length;
        if (ringCount > MAX_POLYGON_RINGS) {
            return `Polygon has too many rings (max ${MAX_POLYGON_RINGS}).`;
        }
        for (const ring of part) {
            vertexCount += ring.length;
            if (vertexCount > MAX_POLYGON_VERTICES) {
                return `Polygon has too many vertices (max ${MAX_POLYGON_VERTICES}).`;
            }
            for (const [lng, lat] of ring) {
                if (lng < minLng) minLng = lng;
                if (lng > maxLng) maxLng = lng;
                if (lat < minLat) minLat = lat;
                if (lat > maxLat) maxLat = lat;
            }
        }
    }
    const areaKm2 = wgs84BboxAreaKm2(minLng, minLat, maxLng, maxLat);
    if (!(areaKm2 <= MAX_CELL_BBOX_KM2)) {
        return `Polygon extent too large (max ${MAX_CELL_BBOX_KM2} km²).`;
    }
    return null;
}

function normalizeParcelId(parcelId) {
    const parsed = parseParcelId(parcelId);
    if (!parsed) return null;
    return `HR-${parsed.maticniBrojKo}-${parsed.brojCestice}`;
}

function normalizeAreaMonitorCityId(cityId) {
    if (typeof cityId !== 'string') return null;
    const normalized = cityId.trim().toLowerCase();
    return /^[a-z][a-z0-9_]{0,31}$/.test(normalized) ? normalized : null;
}

// The caller supplies record metadata; the service does not resolve app city configuration.
function areaMonitorCityAt(polygon, requestedCityId = null) {
    return requestedCityId || 'global';
}

function resolveAreaMonitorCityId(monitor) {
    return normalizeAreaMonitorCityId(monitor?.city_id || monitor?.cityId) || areaMonitorCityAt(monitor?.polygon);
}

const areaMonitorCreateBodyValidator = createJsonBodyValidator({
    schema: {
        name: {
            required: true,
            validate: validators.string({
                minLength: MIN_NAME_LENGTH,
                maxLength: MAX_NAME_LENGTH,
                label: 'name',
                disallowControlChars: true,
                controlCharsMessage: 'Name contains invalid control characters.',
                minLengthMessage: `Name must be at least ${MIN_NAME_LENGTH} characters.`,
                maxLengthMessage: `Name must be at most ${MAX_NAME_LENGTH} characters.`
            })
        },
        polygon: {
            required: false,
            validate: validators.optional(validators.custom((value) => {
                const error = validatePolygonBounds(value);
                if (error) {
                    return validators.fail(error);
                }
                return validators.ok(value);
            }))
        },
        parcelIds: {
            required: true,
            missingMessage: 'parcelIds must be a non-empty array.',
            validate: validators.arrayOf(
                validators.custom((value) => {
                    if (typeof value !== 'string' || value.trim().length === 0) {
                        return validators.fail('All parcelIds must be non-empty strings.');
                    }
                    const normalized = normalizeParcelId(value);
                    if (!normalized) {
                        return validators.fail('All parcelIds must use HR-<maticni_broj_ko>-<broj_cestice> format.');
                    }
                    return validators.ok(normalized);
                }),
                {
                    minItems: 1,
                    maxItems: MAX_PARCELS,
                    minItemsMessage: 'parcelIds must be a non-empty array.',
                    maxItemsMessage: `Maximum ${MAX_PARCELS} parcels per area monitor.`,
                    unique: true,
                    uniqueMessage: 'parcelIds must not contain duplicates.'
                }
            )
        },
        eojnUrl: {
            required: false,
            validate: validators.optional(validators.httpUrl({ maxLength: MAX_URL_LENGTH, label: 'eojnUrl' }))
        },
        skyscraperCityUrl: {
            required: false,
            validate: validators.optional(validators.httpUrl({ maxLength: MAX_URL_LENGTH, label: 'skyscraperCityUrl' }))
        },
        fingerprint: {
            required: false,
            validate: validators.optional(validators.string({
                maxLength: MAX_FINGERPRINT_LENGTH,
                label: 'fingerprint',
                pattern: /^[A-Za-z0-9:_-]+$/,
                patternMessage: 'fingerprint contains invalid characters.'
            }))
        },
        cityId: {
            required: false,
            validate: validators.optional(validators.custom((value) => {
                const normalized = normalizeAreaMonitorCityId(value);
                if (!normalized) {
                    return validators.fail('cityId must be a valid namespace label.');
                }
                return validators.ok(normalized);
            }))
        }
    }
});

function parseParcelId(parcelId) {
    if (!parcelId || typeof parcelId !== 'string') return null;

    let normalized = parcelId.trim();
    // Remove HR- prefixes
    normalized = normalized.replace(/^(HR-)+/i, '');

    // Parse <maticni_broj_ko>-<broj_cestice> format
    const dashIdx = normalized.indexOf('-');
    if (dashIdx > 0) {
        const cadMunRaw = normalized.slice(0, dashIdx).trim();
        const parcelNumber = normalized.slice(dashIdx + 1).trim();
        const cadMun = Number(cadMunRaw);
        if (Number.isFinite(cadMun) && parcelNumber) {
            return { maticniBrojKo: cadMun, brojCestice: parcelNumber };
        }
    }

    return null;
}

function buildOverlayGeometryQuery() {
    return `
        WITH monitor_geom AS (
            SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), ${POSTGIS_SRID}) AS geom
        ),
        candidates AS (
            SELECT p.maticni_broj_ko, p.broj_cestice, p.geom
            FROM parcel p
            CROSS JOIN monitor_geom mg
            WHERE ${MONITOR_PARCEL_SQL}
            ORDER BY p.maticni_broj_ko, p.broj_cestice
            LIMIT ${MAX_PARCELS}
        ),
        clipped AS (
            SELECT
                'HR-' || c.maticni_broj_ko || '-' || c.broj_cestice AS parcel_id,
                ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Intersection(c.geom, mg.geom)), 3)) AS clipped_geom
            FROM candidates c
            CROSS JOIN monitor_geom mg
        )
        SELECT
            parcel_id,
            ST_AsGeoJSON(ST_Transform(clipped_geom, 4326))::json AS geometry
        FROM clipped
        WHERE clipped_geom IS NOT NULL
          AND NOT ST_IsEmpty(clipped_geom)
    `;
}

function buildMonitorParcelIdsQuery() {
    return `
        WITH monitor_geom AS (
            SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), ${POSTGIS_SRID}) AS geom
        )
        SELECT
            'HR-' || p.maticni_broj_ko || '-' || p.broj_cestice AS parcel_id
        FROM parcel p
        CROSS JOIN monitor_geom mg
        WHERE ${MONITOR_PARCEL_SQL}
        ORDER BY p.maticni_broj_ko, p.broj_cestice
        LIMIT ${MAX_PARCELS}
    `;
}

function mergeParcelIds(...parcelIdLists) {
    const merged = [];
    const seen = new Set();

    parcelIdLists.forEach(parcelIds => {
        if (!Array.isArray(parcelIds)) return;

        parcelIds.forEach(parcelId => {
            const normalized = normalizeParcelId(parcelId);
            if (!normalized || seen.has(normalized)) return;
            seen.add(normalized);
            merged.push(normalized);
        });
    });

    return merged;
}

async function fetchMonitorParcelIds(pool, polygon) {
    if (!validateGeoJSONPolygon(polygon)) {
        return [];
    }

    const result = await pool.query(buildMonitorParcelIdsQuery(), [JSON.stringify(polygon)]);
    return mergeParcelIds((result.rows || []).map(row => row?.parcel_id));
}

async function fetchBatchOwnership(pool, parcelIds) {
    const parsed = parcelIds.map(id => ({ id, ...parseParcelId(id) })).filter(p => p.maticniBrojKo != null);
    if (!parsed.length) {
        return [];
    }

    const maticniArray = parsed.map(p => p.maticniBrojKo);
    const brojArray = parsed.map(p => p.brojCestice);

    // Build a lookup map from parcel key back to original ID
    const keyToId = new Map();
    parsed.forEach(p => {
        keyToId.set(`${p.maticniBrojKo}-${p.brojCestice}`, p.id);
    });

    let rows = null;
    try {
        const result = await pool.query(buildOwnershipDetailBatchQuery(), [maticniArray, brojArray]);
        rows = result.rows;
    } catch (error) {
        if (error?.code !== '42P01') throw error;
    }

    if (!rows) {
        return [];
    }

    return rows.map(row => {
        const key = `${row.maticni_broj_ko}-${row.broj_cestice}`;
        const parcelId = keyToId.get(key) || `HR-${key}`;
        let payload = row.details;
        if (typeof payload === 'string') {
            try { payload = JSON.parse(payload); } catch { payload = null; }
        }
        const ownershipType = payload ? buildOwnershipType(payload) : null;
        const cityOwned = payload ? buildCityOwnershipFlag(payload, { city: 'zagreb' }) : null;
        return {
            parcelId,
            ownershipType: ownershipType || null,
            cityOwned: cityOwned === true,
            privateShare: payload ? privateOwnershipShare(payload, { city: 'zagreb' }) : null
        };
    });
}

// The monitor's area inside its outline and what its private parcels would cost to buy (area-monitor-acquisition.js).
async function fetchAcquisition(pool, polygon, parcels) {
    const keyed = parcels.map(parcel => ({ parcel, key: parseParcelId(parcel.parcelId) })).filter(entry => entry.key);
    if (!keyed.length) return null;
    const { rows } = await pool.query(ACQUISITION_SQL, [
        JSON.stringify(polygon),
        keyed.map(entry => entry.key.maticniBrojKo),
        keyed.map(entry => entry.key.brojCestice)
    ]);
    const owners = new Map(keyed.map(({ parcel, key }) => [`${key.maticniBrojKo}-${key.brojCestice}`, parcel]));
    return estimateAcquisition(rows, owners);
}

export function setupAreaMonitorsRoute(app, pool) {

    const createLimiter = createRateLimiter({
        windowMs: 60 * 60 * 1000, // 1 hour
        max: 10,
        message: { error: 'Too many area monitors created. Try again later.' }
    });

    const readLimiter = createRateLimiter({
        windowMs: 60 * 1000, // 1 minute
        max: 100,
        message: { error: 'Too many requests. Try again later.' }
    });

    // POST /area-monitors
    app.post('/area-monitors', createLimiter, areaMonitorCreateBodyValidator, async (req, res) => {
        try {
            const {
                name,
                polygon,
                parcelIds,
                eojnUrl,
                skyscraperCityUrl,
                fingerprint,
                cityId
            } = req.validatedBody;
            const monitorCityId = areaMonitorCityAt(polygon, cityId);

            // Resolve creator IP (trust proxy is configured in index.js) and bucket IPv6 allocations
            // so host-bit rotation cannot bypass the per-IP monitor cap.
            const rawIp = String(req.ip || req.connection?.remoteAddress || '').trim();
            const creatorIp = rawIp ? ipKeyGenerator(rawIp) : null;

            // Rate limit: max monitors per IP
            if (creatorIp) {
                const { rows: countRows } = await pool.query(
                    'SELECT COUNT(*)::int AS cnt FROM area_monitor WHERE creator_ip = $1',
                    [creatorIp]
                );
                if (countRows[0]?.cnt >= MAX_MONITORS_PER_IP) {
                    return res.status(429).json({ error: `Maximum ${MAX_MONITORS_PER_IP} area monitors per IP address.` });
                }
            }

            const insertSql = `
                INSERT INTO area_monitor (name, polygon, parcel_ids, parcel_count, eojn_url, skyscrapercity_url, creator_ip, creator_fingerprint, city_id)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                RETURNING id, name, created_at
            `;
            const { rows } = await pool.query(insertSql, [
                name,
                polygon != null ? JSON.stringify(polygon) : null,
                JSON.stringify(parcelIds),
                parcelIds.length,
                eojnUrl,
                skyscraperCityUrl,
                creatorIp,
                fingerprint,
                monitorCityId
            ]);

            const created = rows[0];
            res.status(201).json({
                id: created.id,
                name: created.name,
                cityId: monitorCityId,
                createdAt: created.created_at
            });
        } catch (error) {
            console.error('Error creating area monitor:', error);
            res.status(500).json({ error: 'Failed to create area monitor.' });
        }
    });

    // GET /area-monitors
    app.get('/area-monitors', readLimiter, async (req, res) => {
        try {
            const rawLimit = Number.parseInt(String(req.query?.limit ?? DEFAULT_LIST_LIMIT), 10);
            const rawOffset = Number.parseInt(String(req.query?.offset ?? 0), 10);
            const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MAX_LIST_LIMIT) : DEFAULT_LIST_LIMIT;
            const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

            const { rows } = await pool.query(`
                SELECT id, name, parcel_count, created_at, updated_at
                FROM area_monitor
                ORDER BY updated_at DESC, id DESC
                LIMIT $1 OFFSET $2
            `, [limit, offset]);

            res.json({
                monitors: rows.map(row => ({
                    id: row.id,
                    name: row.name,
                    parcelCount: row.parcel_count,
                    createdAt: row.created_at,
                    updatedAt: row.updated_at
                }))
            });
        } catch (error) {
            console.error('Error listing area monitors:', error);
            res.status(500).json({ error: 'Failed to list area monitors.' });
        }
    });

    // HEAD /area-monitors/:id
    app.head('/area-monitors/:id', readLimiter, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).end();
            }

            const { rows } = await pool.query(
                'SELECT id, updated_at FROM area_monitor WHERE id = $1',
                [id]
            );

            if (!rows.length) {
                return res.status(404).end();
            }

            res.set('Last-Modified', new Date(rows[0].updated_at).toUTCString());
            res.status(200).end();
        } catch (error) {
            console.error('Error in HEAD /area-monitors/:id:', error);
            res.status(500).end();
        }
    });

    // GET /area-monitors/:id/overlay
    app.get('/area-monitors/:id/overlay', readLimiter, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ error: 'Invalid area monitor ID.' });
            }

            const { rows } = await pool.query(
                'SELECT id, polygon FROM area_monitor WHERE id = $1',
                [id]
            );

            if (!rows.length) {
                return res.status(404).json({ error: 'Area monitor not found.' });
            }

            const monitor = rows[0];
            if (!validateGeoJSONPolygon(monitor.polygon)) {
                return res.status(500).json({ error: 'Stored monitor polygon is invalid.' });
            }

            const overlayResult = await pool.query(buildOverlayGeometryQuery(), [JSON.stringify(monitor.polygon)]);

            const features = overlayResult.rows
                .filter(row => row.geometry)
                .map(row => ({
                    type: 'Feature',
                    geometry: row.geometry,
                    properties: {
                        parcelId: row.parcel_id
                    }
                }));

            return res.json({
                type: 'FeatureCollection',
                features
            });
        } catch (error) {
            console.error('Error fetching area monitor overlay:', error);
            return res.status(500).json({ error: 'Failed to fetch area monitor overlay.' });
        }
    });

    // GET /area-monitors/:id
    app.get('/area-monitors/:id', readLimiter, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ error: 'Invalid area monitor ID.' });
            }

            const { rows } = await pool.query(
                'SELECT * FROM area_monitor WHERE id = $1',
                [id]
            );

            if (!rows.length) {
                return res.status(404).json({ error: 'Area monitor not found.' });
            }

            const monitor = rows[0];
            // The outline decides the parcels (MONITOR_PARCEL_SQL). The ids stored with the monitor, as the
            // creator's browser or the last nightly run found them, stand in only when the outline cannot be read.
            let parcelIds = mergeParcelIds(monitor.parcel_ids || []);

            if (validateGeoJSONPolygon(monitor.polygon)) {
                try {
                    parcelIds = await fetchMonitorParcelIds(pool, monitor.polygon);
                } catch (parcelSelectionError) {
                    console.warn(`Failed to select area monitor ${id} parcels from its polygon; using its stored parcel ids:`, parcelSelectionError);
                }
            }

            // Fetch ownership for all parcels in a single batch query
            let parcels = [];
            try {
                parcels = await fetchBatchOwnership(pool, parcelIds);
            } catch (ownershipError) {
                console.warn(`Failed to fetch batch ownership for monitor ${id}:`, ownershipError);
                // Return monitor without ownership data rather than failing entirely
                parcels = parcelIds.map(parcelId => ({ parcelId, ownershipType: null, cityOwned: false, privateShare: null }));
            }

            // Build a map for quick lookup
            const ownershipMap = new Map(parcels.map(p => [p.parcelId, p]));

            // Ensure all parcel IDs are represented (some may not have ownership data)
            const allParcels = parcelIds.map(parcelId => {
                const found = ownershipMap.get(parcelId);
                return found || { parcelId, ownershipType: null, cityOwned: false, privateShare: null };
            });

            // A failed estimate leaves the monitor readable without it.
            let acquisition = null;
            if (validateGeoJSONPolygon(monitor.polygon)) {
                try {
                    acquisition = await fetchAcquisition(pool, monitor.polygon, allParcels);
                } catch (acquisitionError) {
                    console.warn(`Failed to estimate acquisition for monitor ${id}:`, acquisitionError);
                }
            }

            const cityOwnedCount = allParcels.filter(p => p.cityOwned === true).length;
            const monitorCityId = resolveAreaMonitorCityId(monitor);

            const responseBody = {
                monitor: {
                    id: monitor.id,
                    name: monitor.name,
                    cityId: monitorCityId,
                    polygon: monitor.polygon,
                    parcelIds: parcelIds,
                    parcelCount: parcelIds.length,
                    eojnUrl: monitor.eojn_url,
                    skyscraperCityUrl: monitor.skyscrapercity_url,
                    createdAt: monitor.created_at,
                    updatedAt: monitor.updated_at
                },
                parcels: allParcels.map(({ parcelId, ownershipType, cityOwned }) => ({ parcelId, ownershipType, cityOwned })),
                acquisition,
                summary: {
                    total: parcelIds.length,
                    cityOwned: cityOwnedCount,
                    governmentOwned: cityOwnedCount,
                    remaining: parcelIds.length - cityOwnedCount
                }
            };

            res.json(responseBody);
        } catch (error) {
            console.error('Error fetching area monitor:', error);
            res.status(500).json({ error: 'Failed to fetch area monitor.' });
        }
    });
}
