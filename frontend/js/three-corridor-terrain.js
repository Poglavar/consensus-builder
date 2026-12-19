// The heights a corridor takes in the 3D model view (three-mode.js): terrain-following formation
// profiles and the lookups that read them, grade-separation ramps, and the pavement seating helpers.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) module.exports = factory(root);
    else root.__threeCorridorTerrain = factory(root);
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
    'use strict';

    // frame: the scene's latLngToXY / xyToLatLng; corridorWidth(profile): a cross-section's width in metres.
    function create({ latLngToXY, xyToLatLng, corridorWidth }) {
        const CORRIDOR_TERRAIN_STATION_SPACING_M = 4;
        const CORRIDOR_TERRAIN_SMOOTHING_RADIUS = 2; // local gross-outlier window, not a low-pass
        // A road must not follow one photogrammetry triangle seam or pothole. The residual-median
        // filter changes only locally unsupported stations, so broad terrain hollows and steady grades
        // remain intact while a single ~0.5 m LOD step cannot create a 15% road kink.
        const CORRIDOR_TERRAIN_OUTLIER_THRESHOLD_M = 0.45;
        const CORRIDOR_TERRAIN_VERTICAL_CURVE_PASSES = 8;
        const CORRIDOR_TERRAIN_MAX_NODATA_GAP_M = 16;
        const CORRIDOR_DGU_PROFILE_STEP_M = 20;
        const CORRIDOR_DGU_MAX_GAP_M = 40;
        // Keep the engineered formation deliberately clear of the Google support surface. Asphalt is
        // another CORRIDOR_STRIP_Z above this, so the visible carriageway is about 10 cm over the
        // sampled mesh instead of becoming coplanar with individual photogrammetry triangles.
        const CORRIDOR_TERRAIN_CLEARANCE_M = 0.05;

        function corridorFormationForPoints(points, sampleHeight, corridorProfile, verticalOffsetM, terrainReference) {
            const formation = root.__corridorTerrainFormation;
            if (!formation || typeof sampleHeight !== 'function' || !Array.isArray(points) || points.length < 2) return null;
            const xy = points.map(point => latLngToXY(point.lat, point.lng));
            const width = corridorWidth(corridorProfile);
            let mercatorScale = 1;
            try {
                const origin = xyToLatLng(0, 0);
                if (root.__photorealFrame && typeof root.__photorealFrame.mercatorScaleFactor === 'function') {
                    mercatorScale = root.__photorealFrame.mercatorScaleFactor(origin.lat);
                }
            } catch (_) { /* no photo frame yet: keep the unit scale checked below */ }
            if (!Number.isFinite(mercatorScale) || !(mercatorScale > 0)) mercatorScale = 1;
            const contextualSample = function (x, y, station) {
                return sampleHeight(x, y, {
                    station: station,
                    halfWidthSceneM: Number.isFinite(width) && width > 0
                        ? width * mercatorScale / 2 : 0
                });
            };
            const requestedOffset = Number.isFinite(verticalOffsetM)
                ? verticalOffsetM : CORRIDOR_TERRAIN_CLEARANCE_M;
            const buildOptions = {
                maxSpacingM: CORRIDOR_TERRAIN_STATION_SPACING_M,
                distanceScale: 1 / mercatorScale,
                smoothingRadiusStations: CORRIDOR_TERRAIN_SMOOTHING_RADIUS,
                outlierThresholdM: CORRIDOR_TERRAIN_OUTLIER_THRESHOLD_M,
                verticalCurvePasses: CORRIDOR_TERRAIN_VERTICAL_CURVE_PASSES,
                maxNoDataGapM: CORRIDOR_TERRAIN_MAX_NODATA_GAP_M,
                verticalOffsetM: requestedOffset
            };
            const visibleProfile = formation.buildFormation(xy, contextualSample, buildOptions);
            let profile = visibleProfile;
            if (terrainReference && typeof terrainReference.source === 'string'
                && terrainReference.datum === 'EVRF2000'
                && Array.isArray(terrainReference.points)
                && typeof formation.referenceElevationAt === 'function'
                && typeof formation.fitReferenceGroundFormation === 'function') {
                const referenceProfile = formation.buildFormation(xy, function (_x, _y, station) {
                    return formation.referenceElevationAt(
                        terrainReference.points, station && station.s, CORRIDOR_DGU_MAX_GAP_M);
                }, { ...buildOptions, verticalOffsetM: 0 });
                const fittedGround = formation.fitReferenceGroundFormation(referenceProfile, visibleProfile, {
                    verticalOffsetM: requestedOffset,
                    source: terrainReference.source,
                    datum: terrainReference.datum,
                    resolutionM: terrainReference.resolutionM,
                    minimumPairs: 2,
                    minimumCoverage: 0.1,
                    maximumMadM: 1,
                    lowerQuantile: 0.15,
                    anchorBandM: 1,
                    agreementToleranceM: 0.75,
                    obstacleMinHeightM: 1.5,
                    maximumGroundGrade: 0.2
                });
                if (fittedGround && fittedGround.ok) {
                    profile = fittedGround;
                } else if (visibleProfile) {
                    visibleProfile.referenceStatus = referenceProfile && referenceProfile.ok
                        ? (fittedGround && fittedGround.reason
                            ? fittedGround.reason : 'no-obstacle-backed-reference')
                        : 'invalid-reference-profile';
                }
            }
            if (profile) {
                // This is a display surface. Keep solved elevations, source
                // points and measured terrain intact when projecting the sketch.
                if (profile.ok && points.some(p => Number.isFinite(p.level) && p.level !== 0)) {
                    const { step } = root.__corridorLevels.rampRule(corridorProfile?.strips);
                    const stations = profile.stations;
                    let from = 0;
                    for (let to = 1; to < stations.length; to++) {
                        if (!stations[to].isSourceVertex) continue;
                        const a = stations[from], b = stations[to];
                        const low = points[a.sourceIndex]?.level || 0;
                        const high = points[b.sourceIndex]?.level || 0;
                        for (let i = from ? from + 1 : 0; i <= to; i++) {
                            const t = b.s > a.s ? (stations[i].s - a.s) / (b.s - a.s) : 1;
                            stations[i].z += step * (low + t * (high - low));
                        }
                        from = to;
                    }
                }
                // Profile projections clamp to their endpoints, so callers must not let one road arm
                // supply terrain to an unrelated road across the scene. This still leaves enough room
                // for the widest strip, its junction patch and the cut-wall overlap.
                profile.supportRadiusSceneM = Math.max(12,
                    (Number.isFinite(width) && width > 0 ? width / 2 : 0) + 8) * mercatorScale;
                profile.widthM = Number.isFinite(width) ? width : null;
                profile.mercatorScale = mercatorScale;
            }
            return profile || null;
        }

        function corridorFormationFailureSummary(profile) {
            const stations = profile && Array.isArray(profile.stations) ? profile.stations : [];
            return {
                reason: profile && profile.reason ? profile.reason : 'no-profile',
                stations: stations.length,
                sampledStations: stations.filter(station => Number.isFinite(station.rawZ)).length,
                firstSampled: !!(stations.length && Number.isFinite(stations[0].rawZ)),
                lastSampled: !!(stations.length && Number.isFinite(stations[stations.length - 1].rawZ)),
                unresolvedRanges: (profile && Array.isArray(profile.unresolvedRanges)
                    ? profile.unresolvedRanges : []).map(range => ({
                        startS: range.startS,
                        endS: range.endS,
                        bounded: range.bounded,
                        spanM: Number.isFinite(range.spanM) ? range.spanM : null
                    }))
            };
        }

        function terrainHeightFromProfiles(profiles, x, y) {
            const formation = root.__corridorTerrainFormation;
            if (!formation || !Array.isArray(profiles)) return null;
            let best = null;
            profiles.forEach(profile => {
                const sample = formation.projectToProfile(profile, x, y);
                if (!sample || !Number.isFinite(sample.z) || !Number.isFinite(sample.distance)) return;
                const supportRadius = Number(profile && profile.supportRadiusSceneM);
                if (Number.isFinite(supportRadius) && sample.distance > supportRadius) return;
                if (!best || sample.distance < best.distance) best = sample;
            });
            return best ? best.z : null;
        }

        // Interpolate the original Google top-hit support belonging to the same nearest accepted road
        // profile. Photoreal mode uses this only to close the vertical void left when a canopy component
        // lies wholly inside the road footprint and therefore never intersects the exterior cut plane.
        function terrainVisibleSurfaceFromProfiles(profiles, x, y) {
            const formation = root.__corridorTerrainFormation;
            if (!formation || !Array.isArray(profiles)) return null;
            let best = null;
            profiles.forEach(profile => {
                const sample = formation.projectToProfile(profile, x, y);
                const stations = profile && Array.isArray(profile.stations) ? profile.stations : [];
                if (!sample || !Number.isFinite(sample.distance) || !stations.length) return;
                const supportRadius = Number(profile.supportRadiusSceneM);
                if (Number.isFinite(supportRadius) && sample.distance > supportRadius) return;
                const stationValue = station => {
                    if (Number.isFinite(station && station.googleSupportZ)) return station.googleSupportZ;
                    if (Number.isFinite(station && station.rawZ)) {
                        return station.rawZ + (Number(profile.verticalOffsetM) || 0);
                    }
                    return Number.isFinite(station && station.z) ? station.z : null;
                };
                const index = Math.max(0, Math.min(stations.length - 1,
                    Number.isFinite(sample.segmentIndex) ? sample.segmentIndex : 0));
                const a = stations[index];
                const b = stations[Math.min(stations.length - 1, index + 1)];
                const aValue = stationValue(a);
                const bValue = stationValue(b);
                let value = null;
                if (Number.isFinite(aValue) && Number.isFinite(bValue)) {
                    const t = Number.isFinite(sample.t) ? sample.t : 0;
                    value = aValue + (bValue - aValue) * t;
                } else if (Number.isFinite(aValue)) value = aValue;
                else if (Number.isFinite(bValue)) value = bValue;
                if (!Number.isFinite(value)) return;
                if (!best || sample.distance < best.distance) best = { distance: sample.distance, value };
            });
            return best ? best.value : null;
        }

        function terrainHeightOrZero(heightAt, x, y) {
            const value = typeof heightAt === 'function' ? heightAt(x, y) : null;
            return Number.isFinite(value) ? value : 0;
        }

        function gradeRecordPointXY(point) {
            if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) return null;
            const [x, y] = latLngToXY(Number(point.lat), Number(point.lng));
            return { x, y };
        }

        function closestGradeSegmentSample(x, y, start, end, zStart, zEnd) {
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const lengthSq = dx * dx + dy * dy;
            const t = lengthSq > 1e-9
                ? Math.max(0, Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / lengthSq))
                : 0;
            const px = start.x + dx * t;
            const py = start.y + dy * t;
            return { distanceSq: (x - px) ** 2 + (y - py) ** 2, z: zStart + (zEnd - zStart) * t };
        }

        function gradeElevationAtXY(record, x, y) {
            const start = gradeRecordPointXY(record?.from);
            const crossing = gradeRecordPointXY(record?.crossing);
            const end = gradeRecordPointXY(record?.to);
            const peak = Number(record?.elevation) || (record?.mode === 'overpass' ? 5.2 : -3.2);
            if (!start || !crossing || !end) return 0;
            const before = closestGradeSegmentSample(x, y, start, crossing, 0, peak);
            const after = closestGradeSegmentSample(x, y, crossing, end, peak, 0);
            return before.distanceSq <= after.distanceSq ? before.z : after.z;
        }

        // The point on a polyline closest to (x, y), in scene XY. Used to ask the ROAD what height the
        // pavement beside it should take: the centerline sits inside the road's own terrain support, so
        // it answers where the pavement's own footprint cannot.
        function nearestOnPolylineXY(points, x, y) {
            let best = null;
            let bestDistance = Infinity;
            for (let i = 0; i < points.length - 1; i += 1) {
                const a = points[i];
                const b = points[i + 1];
                const dx = b[0] - a[0];
                const dy = b[1] - a[1];
                const length2 = dx * dx + dy * dy;
                if (length2 < 1e-9) continue;
                const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / length2));
                const px = a[0] + dx * t;
                const py = a[1] + dy * t;
                const distance = (x - px) * (x - px) + (y - py) * (y - py);
                if (distance < bestDistance) { bestDistance = distance; best = [px, py]; }
            }
            return best;
        }

        // Insert vertices along a lat/lng ring so no edge is longer than `maxMetres`. Earcut only ever
        // triangulates the vertices it is GIVEN: a long thin pavement described by its corners becomes
        // two enormous triangles, and moving their corners tilts a whole 70 m plane — the same trap
        // addTerrainStrip3D avoids by not using earcut at all.
        function densifyRingLngLat(ring, maxMetres) {
            if (!Array.isArray(ring) || ring.length < 2) return ring;
            const step = Number(maxMetres) > 0 ? Number(maxMetres) : 4;
            const mPerDegLat = 111320;
            const mPerDegLng = 111320 * Math.cos((Number(ring[0][1]) || 0) * Math.PI / 180);
            const out = [ring[0]];
            for (let i = 1; i < ring.length; i += 1) {
                const a = ring[i - 1];
                const b = ring[i];
                const pieces = Math.max(1, Math.ceil(
                    Math.hypot((b[0] - a[0]) * mPerDegLng, (b[1] - a[1]) * mPerDegLat) / step));
                for (let k = 1; k < pieces; k += 1) {
                    const t = k / pieces;
                    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
                }
                out.push(b);
            }
            return out;
        }

        function densifyPolygonFeature(feature, maxMetres) {
            const geometry = feature && feature.geometry;
            if (!geometry) return feature;
            const rings = list => list.map(ring => densifyRingLngLat(ring, maxMetres));
            if (geometry.type === 'Polygon') {
                return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: rings(geometry.coordinates) } };
            }
            if (geometry.type === 'MultiPolygon') {
                return { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: geometry.coordinates.map(rings) } };
            }
            return feature;
        }

        return {
            CORRIDOR_TERRAIN_CLEARANCE_M,
            CORRIDOR_DGU_PROFILE_STEP_M,
            corridorFormationForPoints,
            corridorFormationFailureSummary,
            terrainHeightFromProfiles,
            terrainVisibleSurfaceFromProfiles,
            terrainHeightOrZero,
            gradeRecordPointXY,
            gradeElevationAtXY,
            nearestOnPolylineXY,
            densifyPolygonFeature
        };
    }

    return { create };
});
