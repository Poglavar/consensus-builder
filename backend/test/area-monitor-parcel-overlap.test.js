// The browser's count of a new monitor's parcels (area-monitor/draw.js findParcelsInPolygon, also used by the
// paint tool): a parcel needs 1 m² inside the outline, as the server's MONITOR_PARCEL_SQL does; one that only shares
// an edge with it is not counted. draw.js runs in this realm so its free `turf` is the vendored one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const turf = require('../../frontend/vendor/turf-6.5.0-polygon-clipping-0.15.7/turf.min.js');
const source = readFileSync(new URL('../../frontend/js/area-monitor/draw.js', import.meta.url), 'utf8');

// About 7.8 m × 11 m boxes in Zagreb, side by side along longitude.
const box = (west, east) => turf.polygon([[[west, 45.862], [east, 45.862], [east, 45.8621], [west, 45.8621], [west, 45.862]]]);
const parcels = [{ id: 'A', feature: box(15.9860, 15.9861) }, { id: 'B', feature: box(15.9861, 15.9862) }];

let previousTurf;
let draw;
beforeEach(() => {
    previousTurf = globalThis.turf;
    globalThis.turf = turf;
    const win = {
        addEventListener() {},
        LiveParcelFabric: {
            queryBounds: () => parcels.map(p => p.feature),
            featureId: feature => parcels.find(p => p.feature === feature).id
        }
    };
    new Function('window', source)(win);
    draw = win.AreaMonitorDraw;
});
afterEach(() => { if (previousTurf === undefined) delete globalThis.turf; else globalThis.turf = previousTurf; });

describe('area monitor parcels found in the browser', () => {
    it('an outline traced along parcel A counts A, not B whose edge it shares', () => {
        expect(turf.booleanIntersects(box(15.9860, 15.9861), parcels[1].feature)).toBe(true);
        expect(draw.findParcelsInPolygon(box(15.9860, 15.9861).geometry).map(p => p.parcelId)).toEqual(['A']);
    });

    it('an outline holding a real part of both counts both', () => {
        const ids = draw.findParcelsInPolygon(box(15.98605, 15.98615).geometry).map(p => p.parcelId);
        expect(ids).toEqual(['A', 'B']);
    });

    it('a painted MultiPolygon outline is read too', () => {
        const multi = { type: 'MultiPolygon', coordinates: [box(15.98605, 15.98608).geometry.coordinates] };
        expect(draw.findParcelsInPolygon(multi).map(p => p.parcelId)).toEqual(['A']);
    });
});
