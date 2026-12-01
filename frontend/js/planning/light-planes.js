// Light planes: whether a building stays under a plane rising at a stated angle from a base (a plot
// boundary, a block's street edge), the test many building codes state ("must not be capable of being
// touched by a line elevated N degrees from the boundary"). Pure, in local metres (x east, y north):
// the caller projects geometry and builds the massing. A line from each base point to each point of the
// building rises at the plane's angle, which may depend on the line's compass direction; an
// intervening building can raise the line without rotating it until it just clears its top. The
// existing volume of a raised building never counts against a plane (codes allow keeping it).
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.LightPlanes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const RAD = Math.PI / 180;
    // How finely boundaries and footprints are sampled, and how deep a piercing must be to count.
    const STEP_M = 1;
    const TOLERANCE_M = 0.02;

    // Points every stepM along a ring (its vertices included).
    function sampleRing(ring, stepM = STEP_M) {
        const out = [];
        for (let i = 0; i + 1 < ring.length; i++) {
            const [ax, ay] = ring[i], [bx, by] = ring[i + 1];
            const length = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(length / stepM));
            for (let k = 0; k < n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
        }
        return out;
    }
    function inRing(ring, [x, y]) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }
    // polygons: [[outer, ...holes], ...]
    const inPolygons = (polygons, p) => polygons.some(polygon => inRing(polygon[0], p) && !polygon.slice(1).some(hole => inRing(hole, p)));
    function pointSegment([px, py], [ax, ay], [bx, by]) {
        const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
        return Math.hypot(px - ax - t * dx, py - ay - t * dy);
    }
    // Distance from a point to the nearest edge of polygons (0 on an edge).
    function edgeDistance(polygons, p) {
        let best = Infinity;
        for (const polygon of polygons) for (const ring of polygon) for (let i = 0; i + 1 < ring.length; i++) best = Math.min(best, pointSegment(p, ring[i], ring[i + 1]));
        return best;
    }
    const boxOf = points => points.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

    /**
     * The points of a massing to test: its footprint boundary every stepM, and a grid inside it.
     * polygons: [[outer, ...holes], ...] in local metres.
     */
    function massingPoints(polygons, stepM = STEP_M) {
        const out = polygons.flatMap(polygon => polygon.flatMap(ring => sampleRing(ring, stepM)));
        const box = boxOf(polygons.flatMap(polygon => polygon[0]));
        for (let x = box[0] + stepM / 2; x < box[2]; x += stepM) for (let y = box[1] + stepM / 2; y < box[3]; y += stepM) if (inPolygons(polygons, [x, y])) out.push([x, y]);
        return out;
    }

    /**
     * The elevation angle (degrees) of a plane's line in a compass direction (dx east, dy north).
     * `angle` is a number, or { northOfEastWest, fromSouth: { base, perDegree } }: a line running north
     * of due east or west rises at northOfEastWest; one x° away from due south at base + x·perDegree.
     */
    function degreesFor(angle, dx, dy) {
        if (finite(angle)) return angle;
        if (dy > 0) return angle.northOfEastWest;
        const fromSouth = Math.atan2(Math.abs(dx), -dy) / RAD;
        return angle.fromSouth.base + fromSouth * angle.fromSouth.perDegree;
    }

    // Where the segment q→p first enters a raiser's footprint (distance from q), or null.
    function entryDistance(q, p, raiser) {
        const dx = p[0] - q[0], dy = p[1] - q[1], length = Math.hypot(dx, dy);
        if (!length) return null;
        if (inPolygons(raiser.polygons, q)) return 0;
        let first = Infinity;
        for (const polygon of raiser.polygons) for (const ring of polygon) for (let i = 0; i + 1 < ring.length; i++) {
            const [ax, ay] = ring[i], ex = ring[i + 1][0] - ax, ey = ring[i + 1][1] - ay;
            const denominator = dx * ey - dy * ex;
            if (!denominator) continue;
            const t = ((ax - q[0]) * ey - (ay - q[1]) * ex) / denominator, u = ((ax - q[0]) * dy - (ay - q[1]) * dx) / denominator;
            if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && t < first) first = t;
        }
        return first === Infinity ? null : first * length;
    }

    /**
     * The plane's height at p: the lowest line from any base point to p. plane = { base: points,
     * baseHeightM, angle, raisers: [{ polygons, heightM, box }] } — a raiser is a building between the
     * base and the development that lifts the line, without rotating it, until it just touches its
     * top. `reachM` skips base points from which no line can be the lowest.
     */
    function heightAt(plane, p, reachM = Infinity) {
        let best = Infinity, from = null;
        for (const q of plane.base) {
            const dx = p[0] - q[0], dy = p[1] - q[1], d = Math.hypot(dx, dy);
            if (d > reachM) continue;
            const slope = Math.tan(degreesFor(plane.angle, dx, dy) * RAD);
            let start = plane.baseHeightM || 0;
            for (const raiser of plane.raisers || []) {
                const [minX, minY, maxX, maxY] = raiser.box;
                if (Math.max(q[0], p[0]) < minX || Math.min(q[0], p[0]) > maxX || Math.max(q[1], p[1]) < minY || Math.min(q[1], p[1]) > maxY) continue;
                const entry = entryDistance(q, p, raiser);
                if (entry !== null && entry < d) start = Math.max(start, raiser.heightM - entry * slope);
            }
            const height = start + d * slope;
            if (height < best) { best = height; from = q; }
        }
        return { heightM: best, from };
    }

    /**
     * Whether a massing stays under a plane. massing = { polygons, topAt(p) → metres or null,
     * exemptBelowM } where exemptBelowM is the existing building's height (its volume is kept), null
     * when unknown, or 0 for a new building. Returns { status: 'clear' | 'pierced' | 'unknown',
     * clearM (the least room above the massing, negative when pierced), at, from }.
     * `checkSteps` is the same as a generator that yields after each point of the massing, so a
     * caller can slice it between browser frames (work-slicer.js runSliced); `check` runs it through.
     */
    function check(plane, massing, options) {
        const steps = checkSteps(plane, massing, options);
        let step = steps.next();
        while (!step.done) step = steps.next();
        return step.value;
    }
    // The shallowest angle a plane's lines rise at, and how far from a base point a line can still be
    // the lowest under a top of `topM` (beyond it, skipped).
    const shallowestOf = angle => (finite(angle) ? angle : Math.min(angle.northOfEastWest, angle.fromSouth.base));
    const reachOf = (plane, topM, stepM) => (topM + Math.max(0, plane.baseHeightM || 0, ...(plane.raisers || []).map(raiser => raiser.heightM)))
        / Math.tan(shallowestOf(plane.angle) * RAD) + stepM;
    // A massing's points with their tops and the reach of the plane's lines over them, or null when a
    // top is unknown. checkSteps and drawing read the same points, so a drawing shows the verdict.
    function prepared(plane, massing, stepM) {
        const points = massingPoints(massing.polygons, stepM);
        const tops = points.map(p => massing.topAt(p));
        if (!points.length || tops.some(top => !finite(top))) return null;
        return { points, tops, reachM: reachOf(plane, Math.max(...tops), stepM), exempt: massing.exemptBelowM };
    }
    // The room above point i of a prepared massing under the plane: null where its kept volume is
    // never judged; else { p, topM, heightM (the plane), from, room (negative when through it),
    // unsure (through it within a volume that may be existing, of unknown height) }.
    function roomAt(plane, { points, tops, reachM, exempt }, i) {
        const p = points[i];
        if (finite(exempt) && tops[i] <= exempt) return null;
        const { heightM, from } = heightAt(plane, p, reachM);
        if (!finite(heightM)) return { p, topM: tops[i], heightM, from, room: Infinity, unsure: false };
        const room = (finite(exempt) ? Math.max(heightM, exempt) : heightM) - tops[i];
        return { p, topM: tops[i], heightM, from, room, unsure: room < -TOLERANCE_M && exempt === null };
    }
    function* checkSteps(plane, massing, { stepM = STEP_M } = {}) {
        const ready = prepared(plane, massing, stepM);
        if (!ready) return { status: 'unknown', clearM: null, at: null, from: null };
        let worst = { clearM: Infinity, at: null, from: null }, unsure = false;
        for (let i = 0; i < ready.points.length; i++) {
            const point = roomAt(plane, ready, i);
            if (!point) continue;
            yield;
            if (point.room === Infinity) continue;
            // Above the plane but within a volume that may be existing, of unknown height: unknown.
            if (point.unsure) { unsure = true; continue; }
            if (point.room < worst.clearM) worst = { clearM: point.room, at: point.p, from: point.from };
        }
        if (unsure && !(worst.clearM < -TOLERANCE_M)) return { status: 'unknown', clearM: null, at: null, from: null };
        if (worst.clearM === Infinity) return { status: 'clear', clearM: null, at: null, from: null };
        return { status: worst.clearM < -TOLERANCE_M ? 'pierced' : 'clear', clearM: Math.round(worst.clearM * 100) / 100, at: worst.at, from: worst.from };
    }

    /**
     * The points of plot boundaries that face away from the plots of one area: the edge of a block
     * (its plots' boundaries not shared with another of its plots). plots: [{ polygons }].
     */
    function outerEdge(plots, { stepM = STEP_M, toleranceM = 0.5 } = {}) {
        const out = [];
        const boxes = plots.map(plot => boxOf(plot.polygons.flatMap(polygon => polygon[0])));
        const near = (b, [x, y]) => x >= b[0] - toleranceM && x <= b[2] + toleranceM && y >= b[1] - toleranceM && y <= b[3] + toleranceM;
        plots.forEach((plot, index) => {
            for (const point of plot.polygons.flatMap(polygon => polygon.flatMap(ring => sampleRing(ring, stepM)))) {
                const shared = plots.some((other, j) => j !== index && near(boxes[j], point) && (inPolygons(other.polygons, point) || edgeDistance(other.polygons, point) <= toleranceM));
                if (!shared) out.push(point);
            }
        });
        return out;
    }

    /**
     * A plane drawn over a massing, from the points and lines check() reads, so the drawing cannot
     * disagree with the verdict: `breaches`, the massing's points above the plane ({ at, fromM: the
     * plane there, or the kept volume when higher, topM }), which check() finds it pierced at;
     * `uncertain`, those above it within a volume that may be existing, of unknown height (they make
     * the verdict unknown rather than pierced);
     * `surface`, the plane's height every `gridM` over the massing and the ground its lines rise
     * across towards it, as triangles ({ positions: [x, y, z, …], indices }), cut off at `capM`
     * (default 2 m over the massing's top) and leaving out ground in `outside` (the protected plots,
     * which the plane rises from) or not in `within` (a block's plots, for a plane from its edge);
     * `lines`, the base as segments [[a, b]] between neighbouring base points, within the plane's
     * reach of the massing. `unknown` when a top is unknown (nothing is drawn).
     */
    function drawing(plane, massing, { outside = [], within = null, stepM = STEP_M, gridM = 2, capM = null } = {}) {
        const ready = prepared(plane, massing, stepM);
        if (!ready) return { unknown: true, breaches: [], uncertain: [], surface: null, lines: [], capM: null };
        const breaches = [], uncertain = [];
        for (let i = 0; i < ready.points.length; i++) {
            const point = roomAt(plane, ready, i);
            if (point?.unsure) uncertain.push({ at: point.p, fromM: point.heightM, topM: point.topM });
            else if (point && point.room < -TOLERANCE_M) breaches.push({ at: point.p, fromM: Math.max(point.heightM, finite(ready.exempt) ? ready.exempt : 0), topM: point.topM });
        }
        const cap = finite(capM) ? capM : Math.max(...ready.tops) + 2;
        const reachM = reachOf(plane, cap, gridM);
        const [w, s, e, n] = boxOf(ready.points);
        const x0 = w - reachM, y0 = s - reachM, cols = Math.ceil((e - w + 2 * reachM) / gridM), rows = Math.ceil((n - s + 2 * reachM) / gridM);
        const heights = new Float64Array((cols + 1) * (rows + 1));
        for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) heights[r * (cols + 1) + c] = heightAt(plane, [x0 + c * gridM, y0 + r * gridM], reachM).heightM;
        const positions = [], indices = [], vertex = new Map();
        const at = (c, r) => {
            const key = r * (cols + 1) + c;
            if (!vertex.has(key)) { vertex.set(key, positions.length / 3); positions.push(x0 + c * gridM, y0 + r * gridM, Math.min(heights[key], cap)); }
            return vertex.get(key);
        };
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const corners = [heights[r * (cols + 1) + c], heights[r * (cols + 1) + c + 1], heights[(r + 1) * (cols + 1) + c + 1], heights[(r + 1) * (cols + 1) + c]];
            if (!corners.every(finite) || Math.min(...corners) > cap) continue;
            const middle = [x0 + (c + 0.5) * gridM, y0 + (r + 0.5) * gridM];
            if (outside.some(polygons => inPolygons(polygons, middle)) || (within && !within.some(polygons => inPolygons(polygons, middle)))) continue;
            const [a, b, cc, d] = [at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r + 1)];
            indices.push(a, b, cc, a, cc, d);
        }
        // The base between neighbouring points (sampled every stepM, so a gap over 1.5 steps is a
        // break between boundaries), within reach of the massing.
        const lines = [];
        const near = ([x, y]) => x >= w - reachM && x <= e + reachM && y >= s - reachM && y <= n + reachM;
        for (let i = 0; i + 1 < plane.base.length; i++) {
            const a = plane.base[i], b = plane.base[i + 1];
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1.5 * stepM && (near(a) || near(b))) lines.push([a, b]);
        }
        return { unknown: false, breaches, uncertain, surface: indices.length ? { positions, indices } : null, lines, capM: cap };
    }

    // The boundary points of polygons, every stepM.
    const boundaryPoints =(polygons, stepM = STEP_M) => polygons.flatMap(polygon => polygon.flatMap(ring => sampleRing(ring, stepM)));
    // Whether a massing stands on a plot: some of its footprint points lie inside it.
    function standsOn(plotPolygons, massingPolygons, { stepM = STEP_M } = {}) {
        return massingPoints(massingPolygons, stepM).some(p => inPolygons(plotPolygons, p) && edgeDistance(plotPolygons, p) > TOLERANCE_M);
    }
    // The least distance from one set of polygons' boundary to another's.
    function apart(a, b, { stepM = STEP_M } = {}) {
        let best = Infinity;
        for (const p of boundaryPoints(a, stepM)) best = Math.min(best, inPolygons(b, p) ? 0 : edgeDistance(b, p));
        return best;
    }
    const raiser = (polygons, heightM) => ({ polygons, heightM, box: boxOf(polygons.flatMap(polygon => polygon[0])) });

    return { STEP_M, TOLERANCE_M, sampleRing, inPolygons, edgeDistance, boxOf, massingPoints, degreesFor, heightAt, check, checkSteps, drawing, outerEdge, boundaryPoints, standsOn, apart, raiser };
});
