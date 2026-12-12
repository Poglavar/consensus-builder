// Building heights measured on demand from a height survey (data/height-surveys.json): a public
// surface map (roofs, trees) and terrain map (bare ground) in one metric grid. For the buildings
// asked about, it cuts one window of both maps around them, subtracts terrain from surface over the
// cells inside each footprint and keeps the numbers in memory; nothing is stored. The estimator is
// cadastre-data's raster tier (buildings/lidar/lib/heights.py estimate_from_rasters), whose
// percentiles were measured against Zagreb's surveyed 3D buildings. A building without enough clean
// cells gets no height and a reason, never a number. Three readings are this module's own, made after
// that estimator's: the outlines of a window are slid onto the roofs the survey sees where they were
// drawn off them (registration), a lower structure in a building's outline (a garage, a lean-to) is
// left out of its eaves, and a roof is read as pitched, with its eaves, or as one whose walls reach
// its top (roofShapes). Pure apart from `fetch`, so the browser and the MCP server share it; `proj4`
// is passed in.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.HeightSurvey = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';
    const finite = value => typeof value === 'number' && Number.isFinite(value);

    // The raster tier's settings (heights.py): ridge and eave percentiles, the inset that keeps
    // facade and neighbouring-roof cells out, and what a roof can plausibly be.
    const RIDGE_PERCENTILE = 90;
    const EAVE_PERCENTILE = 25;
    const INSET_M = 1.0;
    const MIN_CELLS = 9;
    const MIN_ROOF_HEIGHT_M = 1.5;
    const MAX_ROOF_HEIGHT_M = 80;
    // One window per group of buildings at most this wide: a street is one or two requests.
    const MAX_WINDOW_M = 600;
    // Around the buildings of a window: as far as their outlines may be slid, and a little more.
    const PAD_M = 10;
    // Sliding outlines onto roofs (registration): how far each way, what counts as roof, the share of
    // cells on roofs above which outlines are left where they are (roofs overhang their walls and
    // their edge cells are half ground, so outlines 2 m off still stand 85% on them), and what a
    // slide has to gain.
    const REGISTER_REACH_M = 8;
    const REGISTER_ON_ROOF_M = 2;
    const REGISTER_KEEP = 0.95;
    // An outline says something of its roof only when this share of it stands on one. Outlines drawn
    // from aerial imagery commonly stand a metre or two off their roofs, 15 to 30% of a house's
    // outline, also after a slide that suits most of a window (England, 2026-12: at 0.85 one house
    // in five was not read, and those read from 0.7 up read as their neighbours do).
    const ROOF_SEEN = 0.7;
    const REGISTER_GAIN = 0.05;
    // An outline has a say in the slide only when it already stands partly on a roof, and a slide
    // needs this many such outlines: one drawn where nothing stands must not be slid onto a neighbour.
    const REGISTER_SEES_ROOF = 0.2;
    const REGISTER_MIN_OUTLINES = 3;
    // So a few buildings measured alone cannot be slid onto their roofs, and one house's outline a
    // metre or two off its roof is then read by the part of it that stands on the roof, or, further
    // off, not at all. Fewer than NEIGHBOURS_BELOW buildings are
    // therefore measured with the buildings standing within NEIGHBOUR_REACH_M of them, where the
    // caller can name those (measure's `neighboursOf`).
    const NEIGHBOURS_BELOW = 12;
    const NEIGHBOUR_REACH_M = 50;
    // A lower structure in an outline (mainRoof): the step up from it, and the least share of the
    // cells the roof above the step must hold.
    const STEP_M = 1;
    const MAIN_SHARE = 0.35;
    // A roof's edge and form (roofShapes). A roof is followed from its top across neighbouring cells
    // that differ by at most ROOF_STEP_M a metre (a slope of about 39°; in a 1 m surface a wall
    // reads as a steeper ramp), and its edge is where a neighbour stands WALL_DROP_M or more lower.
    // Its top less where its walls end is its rise: PITCHED_RISE_M or more is a pitched roof, under
    // FLAT_RISE_M one whose walls reach its top, and eaves more than MAX_ROOF_RISE_M under the top
    // are a lower roof's (4 m is a 45° roof over a house 8 m deep). An edge, and one level of a
    // roof's eaves, is MIN_EDGE_CELLS cells or more.
    const ROOF_STEP_M = 0.8;
    const WALL_DROP_M = 1.5;
    const PITCHED_RISE_M = 1.2;
    const FLAT_RISE_M = 0.8;
    const MAX_ROOF_RISE_M = 4;
    const MIN_EDGE_CELLS = 4;
    // A pitched roof's eaves (roofShapes): the cells of its edge it rises inward from. How a roof
    // lies at an edge cell is read from the plane through its cells within EAVES_REACH_M of it,
    // PLANE_CELLS of them at least: it rises inward where the way it rises points within about 50°
    // of straight in (EAVES_TOWARDS, a cosine), and runs along the edge, as at a gable end, where
    // that points across. One level of the eaves is the building's where it holds LEVEL_SHARE of
    // their cells. A cell of the edge that reads OFF_ROOF_M lower than the roof's fall puts it lies
    // partly off the roof (edgeBy). A level's cells pin the roof's edge down where MIN_EDGE_CELLS of
    // them or more lie wholly on the roof and put the edge at one height: the middle distance
    // between where they put it and its middle, over the root of their number (about how far off
    // their middle may be), within EAVES_SURE_M. Real eaves do (England, 2026-12: every house of
    // Cranbourne Drive, 0.11 at most); the few cells where a parapet steps do not (Packington
    // Street, 0.2 to 0.3).
    const EAVES_REACH_M = 2;
    const PLANE_CELLS = 6;
    const EAVES_TOWARDS = 0.64;
    const LEVEL_SHARE = 1 / 3;
    const OFF_ROOF_M = 0.2;
    const EAVES_SURE_M = 0.12;

    // --- GeoTIFF ---------------------------------------------------------------------------
    // The subset a WCS answers with: one band of uncompressed 32- or 64-bit floats in strips or
    // tiles, georeferenced by ModelPixelScale + ModelTiepoint or by a north-up ModelTransformation,
    // with GDAL's no-data tag. Anything else throws,
    // naming what it found, rather than decoding garbage.
    const TAG = { width: 256, height: 257, bits: 258, compression: 259, stripOffsets: 273, samples: 277,
        rowsPerStrip: 278, stripBytes: 279, tileWidth: 322, tileLength: 323, tileOffsets: 324, tileBytes: 325,
        sampleFormat: 339, pixelScale: 33550, tiepoint: 33922, transformation: 34264, noData: 42113 };
    const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8 };
    function readGeoTiff(buffer) {
        const view = new DataView(buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
        const order = view.getUint16(0);
        if (order !== 0x4949 && order !== 0x4d4d) throw new Error('Not a TIFF (no byte-order mark).');
        const little = order === 0x4949;
        if (view.getUint16(2, little) !== 42) throw new Error('Not a classic TIFF (BigTIFF is not read).');
        const ifd = view.getUint32(4, little), count = view.getUint16(ifd, little), tags = {};
        const valueOf = (type, at) => type === 3 ? view.getUint16(at, little) : type === 4 || type === 16 ? view.getUint32(at, little)
            : type === 11 ? view.getFloat32(at, little) : type === 12 ? view.getFloat64(at, little) : view.getUint8(at);
        for (let i = 0; i < count; i++) {
            const at = ifd + 2 + i * 12, tag = view.getUint16(at, little), type = view.getUint16(at + 2, little), n = view.getUint32(at + 4, little);
            const size = (TYPE_SIZE[type] || 1) * n, start = size <= 4 ? at + 8 : view.getUint32(at + 8, little);
            if (type === 2) { let text = ''; for (let k = 0; k < n; k++) { const c = view.getUint8(start + k); if (c) text += String.fromCharCode(c); } tags[tag] = text; continue; }
            const values = []; for (let k = 0; k < n; k++) values.push(valueOf(type, start + k * (TYPE_SIZE[type] || 1)));
            tags[tag] = values;
        }
        const first = tag => tags[tag]?.[0];
        const width = first(TAG.width), height = first(TAG.height), bits = first(TAG.bits);
        if ((first(TAG.compression) ?? 1) !== 1) throw new Error(`Compressed TIFF (compression ${first(TAG.compression)}) is not read.`);
        if ((first(TAG.samples) ?? 1) !== 1) throw new Error('Only one-band TIFFs are read.');
        if (first(TAG.sampleFormat) !== 3 || ![32, 64].includes(bits)) throw new Error(`Only float samples are read (format ${first(TAG.sampleFormat)}, ${bits} bits).`);
        const grid = gridOf(tags);
        const values = new Float64Array(width * height).fill(NaN), bytes = bits / 8;
        const read = at => bits === 32 ? view.getFloat32(at, little) : view.getFloat64(at, little);
        const put = (row, col, at) => { if (row < height && col < width) values[row * width + col] = read(at); };
        if (tags[TAG.tileOffsets]) {
            const tw = first(TAG.tileWidth), th = first(TAG.tileLength), across = Math.ceil(width / tw);
            tags[TAG.tileOffsets].forEach((offset, index) => {
                const row0 = Math.floor(index / across) * th, col0 = (index % across) * tw;
                for (let r = 0; r < th; r++) for (let c = 0; c < tw; c++) put(row0 + r, col0 + c, offset + (r * tw + c) * bytes);
            });
        } else {
            const rowsPerStrip = first(TAG.rowsPerStrip) ?? height;
            tags[TAG.stripOffsets].forEach((offset, index) => {
                for (let r = 0; r < rowsPerStrip; r++) for (let c = 0; c < width; c++) put(index * rowsPerStrip + r, c, offset + (r * width + c) * bytes);
            });
        }
        const noData = tags[TAG.noData] != null ? Number(String(tags[TAG.noData]).trim()) : null;
        for (let i = 0; i < values.length; i++) {
            const v = values[i];
            if (!Number.isFinite(v) || v < -1e30 || (noData !== null && v === noData)) values[i] = NaN;
        }
        return { values, width, height, ...grid };
    }
    // The grid's pixel size and top-left corner. A tiepoint pins raster (i, j) to model (x, y); a
    // transformation is the 4×4 matrix x = a·i + b·j + d, y = e·i + f·j + h.
    function gridOf(tags) {
        const scale = tags[TAG.pixelScale], tie = tags[TAG.tiepoint], matrix = tags[TAG.transformation];
        let pixel, minx, maxy;
        if (scale && tie) {
            if (Math.abs(scale[1] - scale[0]) > 1e-9) throw new Error('Only square pixels are read.');
            pixel = scale[0]; minx = tie[3] - tie[0] * pixel; maxy = tie[4] + tie[1] * pixel;
        } else if (matrix?.length === 16) {
            const [a, b, , d, e, f, , h] = matrix;
            if (b !== 0 || e !== 0 || Math.abs(f + a) > 1e-9) throw new Error('Only north-up square-pixel grids are read.');
            pixel = a; minx = d; maxy = h;
        } else throw new Error('The TIFF has no georeference (ModelPixelScale/ModelTiepoint or ModelTransformation).');
        return { pixel, minx, maxy };
    }
    // Nearest-cell value; outside the window it is NaN, never a plausible elevation.
    function sample(raster, x, y) {
        const col = Math.floor((x - raster.minx) / raster.pixel), row = Math.floor((raster.maxy - y) / raster.pixel);
        if (col < 0 || row < 0 || col >= raster.width || row >= raster.height) return NaN;
        return raster.values[row * raster.width + col];
    }

    // --- Estimator -------------------------------------------------------------------------
    // numpy's default (linear) percentile.
    function percentile(values, q) {
        if (!values.length) return null;
        const sorted = Float64Array.from(values).sort(), at = (sorted.length - 1) * q / 100, low = Math.floor(at);
        const value = sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
        return Number.isFinite(value) ? value : null;
    }
    function confidenceOf(coverage, cells) {
        if (coverage >= 0.6 && cells >= 30) return 'high';
        if (coverage >= 0.3) return 'medium';
        return 'low';
    }
    // Rings of a metric Polygon or MultiPolygon as [[outer, ...holes], ...].
    const polygonsOf = geometry => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    function ringContains(ring, x, y) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }
    const contains = (polygons, x, y) => polygons.some(([outer, ...holes]) => ringContains(outer, x, y) && !holes.some(hole => ringContains(hole, x, y)));
    function edgeDistance(polygons, x, y) {
        let best = Infinity;
        for (const rings of polygons) for (const ring of rings) for (let i = 1; i < ring.length; i++) {
            const [ax, ay] = ring[i - 1], [bx, by] = ring[i], dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
            best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
        }
        return best;
    }
    function areaOf(polygons) {
        let total = 0;
        for (const rings of polygons) rings.forEach((ring, index) => {
            let sum = 0;
            for (let i = 1; i < ring.length; i++) sum += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
            total += (index === 0 ? 1 : -1) * Math.abs(sum) / 2;
        });
        return Math.max(0, total);
    }
    // Surface minus terrain over the cells whose centres lie inside the footprint and at least
    // INSET_M from its edge (heights.py `inset` + `estimate_from_rasters`). A footprint the inset
    // leaves no cell of is measured over its whole outline, as heights.py keeps a footprint the
    // inset would erase. `geometry` is in the survey's metric CRS.
    function estimate(geometry, surface, terrain) {
        const polygons = polygonsOf(geometry);
        if (!polygons.length) return { rejection: 'no-footprint' };
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        for (const [outer] of polygons) for (const [x, y] of outer) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
        const p = surface.pixel, inside = [], inset = [];
        const col0 = Math.floor((minx - surface.minx) / p), col1 = Math.floor((maxx - surface.minx) / p);
        const row0 = Math.floor((surface.maxy - maxy) / p), row1 = Math.floor((surface.maxy - miny) / p);
        for (let row = row0; row <= row1; row++) for (let col = col0; col <= col1; col++) {
            const x = surface.minx + (col + 0.5) * p, y = surface.maxy - (row + 0.5) * p;
            if (!contains(polygons, x, y)) continue;
            inside.push([x, y]);
            if (edgeDistance(polygons, x, y) >= INSET_M) inset.push([x, y]);
        }
        const cells = inset.length ? inset : inside;
        if (!cells.length) return { rejection: 'smaller-than-a-cell' };
        const heights = [], grounds = [];
        for (const [x, y] of cells) {
            const top = sample(surface, x, y), ground = sample(terrain, x, y);
            if (Number.isFinite(top) && Number.isFinite(ground)) { heights.push(top - ground); grounds.push(ground); }
        }
        if (!heights.length) return { cells: 0, rejection: 'no-survey-data' };
        if (heights.length < MIN_CELLS) return { cells: heights.length, rejection: 'too-few-cells' };
        const ridge = percentile(heights, RIDGE_PERCENTILE);
        // The eaves of the roof proper: a garage or lean-to in the same outline is not the building's eaves.
        let eave = percentile(mainRoof(heights).values, EAVE_PERCENTILE);
        const groundZ = percentile(grounds, 50);
        const measuredArea = inset.length ? Math.max(areaOf(polygons) - edgeLength(polygons) * INSET_M, p * p) : areaOf(polygons);
        const coverage = Math.min(heights.length / Math.max(measuredArea / (p * p), 1), 1);
        const base = { cells: heights.length, coverage, groundZ };
        // A surface barely above the terrain is not a building: the footprint is stale or misaligned.
        if (ridge === null || ridge < MIN_ROOF_HEIGHT_M) return { ...base, rejection: 'no-building-seen' };
        if (ridge > MAX_ROOF_HEIGHT_M) return { ...base, rejection: 'implausibly-tall' };
        // An eave at ground level is the inset catching ground, not an eave.
        if (eave !== null && eave < MIN_ROOF_HEIGHT_M) eave = null;
        const confidence = confidenceOf(coverage, heights.length);
        if (confidence === 'low') return { ...base, rejection: 'low-confidence' };
        return { ...base, heightM: ridge, eaveM: eave, confidence };
    }
    // The roof proper among a building's cell heights: where the sorted heights step up by STEP_M or
    // more with at least MAIN_SHARE of the cells above the step, the cells below are a lower structure
    // in the same outline (a garage, a lean-to, a yard the outline strays over) and are left out. The
    // highest such step counts; one with less above it is a chimney stack or roof plant, not the roof.
    // Without a step every cell is roof. { cut, values }: the height the roof starts above (-Infinity
    // for every cell) and its cells' heights.
    function mainRoof(heights) {
        const sorted = Float64Array.from(heights).sort();
        for (let i = sorted.length - 2; i >= 0; i--) {
            if (sorted[i + 1] - sorted[i] < STEP_M || (sorted.length - 1 - i) / sorted.length < MAIN_SHARE) continue;
            const cut = (sorted[i] + sorted[i + 1]) / 2;
            return { cut, values: heights.filter(height => height >= cut) };
        }
        return { cut: -Infinity, values: heights };
    }

    // --- Outlines and roofs over a window -----------------------------------------------------
    // Height above ground over a window, cell by cell: surface minus terrain, NaN where either map has
    // no value. The two maps answer the same window.
    function aboveGround(surface, terrain) {
        const { width, height, pixel, minx, maxy } = surface, values = new Float32Array(width * height);
        for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
            const x = minx + (col + 0.5) * pixel, y = maxy - (row + 0.5) * pixel;
            values[row * width + col] = sample(surface, x, y) - sample(terrain, x, y);
        }
        return { values, width, height, pixel, minx, maxy };
    }
    // The grid cells whose centres lie inside an outline (metric polygons), as [col, row].
    function cellsInside(polygons, grid) {
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        for (const [outer] of polygons) for (const [x, y] of outer) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
        const p = grid.pixel, cells = [];
        const col0 = Math.max(0, Math.floor((minx - grid.minx) / p)), col1 = Math.min(grid.width - 1, Math.floor((maxx - grid.minx) / p));
        const row0 = Math.max(0, Math.floor((grid.maxy - maxy) / p)), row1 = Math.min(grid.height - 1, Math.floor((grid.maxy - miny) / p));
        for (let row = row0; row <= row1; row++) for (let col = col0; col <= col1; col++) {
            if (contains(polygons, grid.minx + (col + 0.5) * p, grid.maxy - (row + 0.5) * p)) cells.push([col, row]);
        }
        return cells;
    }

    // Outlines drawn from aerial imagery can sit metres from where the survey sees the roofs (a
    // street in Highbury, London, 2026-12: about 6 m). Measured over such an outline a third of the
    // cells are garden or street: the top survives, the eaves and the roof's form do not. So the
    // outlines of a window are slid together, by whole cells and at most REGISTER_REACH_M each way, to
    // where most of their cells stand on something REGISTER_ON_ROOF_M high. Outlines that already
    // stand on roofs (REGISTER_KEEP of their cells) are left where they are, a slide has to gain
    // REGISTER_GAIN, and among slides as good as the best the shortest wins, so a terrace is not slid
    // along its row. Only outlines that already stand partly on a roof (REGISTER_SEES_ROOF) have a
    // say, and fewer than REGISTER_MIN_OUTLINES of them slide nothing: an outline drawn where
    // nothing stands (a building gone, or not yet built) stays where it is and reads as no building,
    // never as its neighbour. `outlines`: metric polygons per building. { east, north } in metres
    // (0, 0: left where they are), with the share of the deciding cells on roofs before and after.
    function registration(outlines, grid) {
        const onRoof = cells => {
            const seen = cells.map(([col, row]) => grid.values[row * grid.width + col]).filter(Number.isFinite);
            return seen.length ? seen.filter(height => height >= REGISTER_ON_ROOF_M).length / seen.length : 0;
        };
        const deciding = outlines.map(polygons => cellsInside(polygons, grid)).filter(cells => cells.length >= MIN_CELLS && onRoof(cells) >= REGISTER_SEES_ROOF);
        const cells = deciding.flat();
        const share = (dc, dr) => {
            let roof = 0, seen = 0;
            for (const [col, row] of cells) {
                const c = col + dc, r = row + dr;
                if (c < 0 || r < 0 || c >= grid.width || r >= grid.height) continue;
                const height = grid.values[r * grid.width + c];
                if (!Number.isFinite(height)) continue;
                seen += 1;
                if (height >= REGISTER_ON_ROOF_M) roof += 1;
            }
            return seen ? roof / seen : 0;
        };
        const before = share(0, 0), stay = { east: 0, north: 0, onRoofBefore: before, onRoofAfter: before };
        if (deciding.length < REGISTER_MIN_OUTLINES || before >= REGISTER_KEEP) return stay;
        const reach = Math.round(REGISTER_REACH_M / grid.pixel), slides = [];
        for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) slides.push({ dc, dr, value: share(dc, dr) });
        const best = slides.reduce((most, slide) => Math.max(most, slide.value), before);
        if (best - before < REGISTER_GAIN) return stay;
        const chosen = slides.filter(slide => slide.value >= best - 0.01).sort((a, b) => Math.hypot(a.dc, a.dr) - Math.hypot(b.dc, b.dr))[0];
        // A row up the grid is north.
        return { east: chosen.dc * grid.pixel, north: -chosen.dr * grid.pixel, onRoofBefore: before, onRoofAfter: chosen.value };
    }

    // Where each building's walls end, and whether its roof rises above them. A building's roof is
    // followed from its top quarter of cells across neighbouring cells of its outline that differ by
    // at most ROOF_STEP_M a metre: a roof slopes, a wall drops, so what is reached is the roof itself,
    // and the yard beside it is not. Its edge is its cells with a neighbour standing WALL_DROP_M or
    // more lower: a wall falls away there. The roof of the next house in a terrace is no such
    // neighbour, so a party wall is not an edge, whether or not that house was asked about.
    // A pitched roof's walls end at its eaves: the cells of its edge it rises inward from (lieAt).
    // A gable end is edge too, but the roof runs along it and climbs to the ridge, so it says nothing
    // of the eaves (England, 2026-12: gabled bungalows read 1 m high by the middle of their whole
    // edge, or not at all). A lean-to, a lower wing or a garage joined to a building by a wall of
    // under about 2 m is followed with the building's roof, since such a wall reads as a slope in a
    // 1 m surface, and has eaves of its own (Cranbourne Drive, 2026-12: houses with a lean-to read
    // 1 m low). So the eaves are taken level by level from the highest down, a level being the cells
    // within WALL_DROP_M of their own middle, and the building's is the first that holds
    // MIN_EDGE_CELLS cells and LEVEL_SHARE of the eaves (a few higher cells are a dormer's). The
    // walls end (`eaveM`) where the roof's edge stands, and that is lower than the level's cells
    // read: a cell's height is the mean over the cell, so the cells that read as the roof does lie
    // wholly on it, a cell or so in from its edge, and the roof falls on past their centres (edgeBy;
    // York and Eastleigh, 2026-12: taken half a cell in, two-storey houses' eaves stood 0.3 m above
    // those their planning drawings give). Where the level's cells pin the edge down (EAVES_SURE_M),
    // the middle of where they put it is `eaveM`, and the top of the roof cells standing no wall's
    // drop under the level, less `eaveM`, is the roof's rise (`riseM`), 'pitched' from
    // PITCHED_RISE_M. Where they do not, the roof is no plain slope to its edge: `eaveM` is the
    // level's middle less half a cell of what the roof's plane rises there, and the rise is counted
    // from the level's middle. Eaves say nothing under a roof that rises
    // more than MAX_ROOF_RISE_M above them (they are a lower roof's), or whose top stands at a wall:
    // cells of the edge among its highest that are no gable end's, more than two and more than
    // LEVEL_SHARE of the level's cells, as where a roof falls from a high wall to a low one.
    // Eaves pinned down that a roof rises FLAT_RISE_M or more from, but less than PITCHED_RISE_M,
    // are its walls' end all the same: a shallow roof over eaves, its form not said.
    // Any other roof is read by its whole edge, whose middle height is where the walls
    // end: the parapet of a roof falling inward behind one, the top of a flat roof ('flat' under
    // FLAT_RISE_M; from there to PITCHED_RISE_M the form is not said). Where the top stands
    // PITCHED_RISE_M or more above that middle the edge is no wall's top: the roof is read by eaves
    // it rises less from, where it has them, and else not at all (null eaves). Nothing is said
    // either of a roof that is too small a part of its outline (MAIN_SHARE, MIN_CELLS) or has too
    // short an edge (MIN_EDGE_CELLS).
    // `outlines`: metric polygons per building, where they are measured. Per building { roof:
    // 'pitched' | 'flat' | null, eaveM, riseM } or null (too few cells, or an outline less than
    // ROOF_SEEN on a roof).
    function roofShapes(outlines, grid) {
        const { width, height: rows, pixel, values } = grid;
        const NEAR = [[1, 0], [-1, 0], [0, 1], [0, -1]], AROUND = [...NEAR, [1, 1], [1, -1], [-1, 1], [-1, -1]];
        const unsaid = { roof: null, eaveM: null, riseM: null }, reach = Math.max(1, Math.round(EAVES_REACH_M / pixel));
        const heightsOf = indexes => indexes.map(index => values[index]);
        const middle = indexes => percentile(heightsOf(indexes), 50);
        return outlines.map(polygons => {
            const cells = cellsInside(polygons, grid).map(([col, row]) => row * width + col).filter(index => Number.isFinite(values[index]));
            if (cells.length < MIN_CELLS) return null;
            // An outline that does not stand on its roof (drawn off it and not slid) says nothing of the roof.
            if (cells.filter(index => values[index] >= REGISTER_ON_ROOF_M).length < ROOF_SEEN * cells.length) return null;
            const inside = new Set(cells), from = percentile(cells.map(index => values[index]), 75);
            const body = new Set(cells.filter(index => values[index] >= from)), queue = [...body];
            while (queue.length) {
                const index = queue.pop(), col = index % width, row = (index - col) / width;
                for (const [dc, dr] of AROUND) {
                    const c = col + dc, r = row + dr, next = r * width + c;
                    if (c < 0 || r < 0 || c >= width || r >= rows || !inside.has(next) || body.has(next)) continue;
                    if (values[next] < MIN_ROOF_HEIGHT_M || Math.abs(values[next] - values[index]) > ROOF_STEP_M * pixel * Math.hypot(dc, dr)) continue;
                    body.add(next);
                    queue.push(next);
                }
            }
            const roofCells = [...body];
            const edge = roofCells.filter(index => {
                const col = index % width, row = (index - col) / width;
                return NEAR.some(([dc, dr]) => {
                    const c = col + dc, r = row + dr;
                    if (c < 0 || r < 0 || c >= width || r >= rows) return false;
                    const beside = values[r * width + c];
                    return Number.isFinite(beside) && values[index] - beside >= WALL_DROP_M;
                });
            });
            if (roofCells.length < MIN_CELLS || roofCells.length < MAIN_SHARE * cells.length || edge.length < MIN_EDGE_CELLS) return unsaid;
            // How the roof lies at a cell of its edge. Outward is towards the neighbours standing a
            // wall's drop lower. The roof's slope is that of the plane through its cells within reach
            // that stand no wall's drop lower and are not at the edge themselves, where a cell half off
            // the roof reads lower than the roof does (all of them where those are too few). `eaves`:
            // the roof rises inward from the cell; `rake`: it runs along the edge; `rise`: what it
            // gains a cell inward.
            const atEdge = new Set(edge);
            const lieAt = index => {
                const col = index % width, row = (index - col) / width, floor = values[index] - WALL_DROP_M;
                let outX = 0, outY = 0;
                for (const [dc, dr] of AROUND) {
                    const c = col + dc, r = row + dr;
                    if (c < 0 || r < 0 || c >= width || r >= rows || !(values[r * width + c] <= floor)) continue;
                    outX += dc / Math.hypot(dc, dr);
                    outY += dr / Math.hypot(dc, dr);
                }
                const nearby = withEdge => {
                    const found = [];
                    for (let dr = -reach; dr <= reach; dr++) for (let dc = -reach; dc <= reach; dc++) {
                        const c = col + dc, beside = (row + dr) * width + c;
                        if (c >= 0 && c < width && body.has(beside) && values[beside] > floor && (withEdge || !atEdge.has(beside))) found.push([dc, dr, values[beside]]);
                    }
                    return found;
                };
                const out = Math.hypot(outX, outY), inner = nearby(false), near = inner.length < PLANE_CELLS ? nearby(true) : inner, n = near.length;
                if (out < 1e-6 || n < PLANE_CELLS) return { eaves: false, rake: false, rise: 0 };
                const mean = axis => near.reduce((sum, cell) => sum + cell[axis], 0) / n, mx = mean(0), my = mean(1), mz = mean(2);
                let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0;
                for (const [x, y, z] of near) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); xz += (x - mx) * (z - mz); yz += (y - my) * (z - mz); }
                const det = xx * yy - xy * xy;
                // Cells in one line span no plane.
                if (det < 1e-6 * n * n) return { eaves: false, rake: false, rise: 0 };
                const slopeX = (xz * yy - yz * xy) / det, slopeY = (yz * xx - xz * xy) / det, slope = Math.hypot(slopeX, slopeY);
                const rise = -(slopeX * outX + slopeY * outY) / out;
                return { eaves: rise > 0 && rise >= EAVES_TOWARDS * slope, rake: Math.abs(rise) < EAVES_TOWARDS * slope, rise };
            };
            const lies = new Map(edge.map(index => [index, lieAt(index)]));
            // Where the roof's edge stands by a cell of its edge. Past the cell's centre the roof
            // falls on for half a cell and for the part it covers of the next cell out, the one
            // standing a wall's drop lower: that cell reads between the roof and what lies beyond it
            // (the cell after it, or the ground), in the measure the roof covers it. What the roof
            // falls a cell is read behind the cell, along the same line: between the two cells behind
            // it where the roof still rises behind those, else between the cell and the one behind it
            // (a narrow roof, whose next cell holds its ridge). A cell that reads lower than that fall
            // puts it lies partly off the roof itself (`off`). `at`: the edge's height.
            const heightAt = (col, row) => (col < 0 || row < 0 || col >= width || row >= rows ? NaN : values[row * width + col]);
            const roofAt = (col, row) => (col >= 0 && row >= 0 && col < width && row < rows && body.has(row * width + col) ? values[row * width + col] : NaN);
            const edgeBy = index => {
                const col = index % width, row = (index - col) / width, own = values[index];
                let found = { step: -1 };
                for (const [dc, dr] of NEAR) {
                    const out = heightAt(col + dc, row + dr);
                    if (!(own - out >= WALL_DROP_M)) continue;
                    const [behind, second, third] = [1, 2, 3].map(k => roofAt(col - dc * k, row - dr * k)), step = behind > own ? behind - own : 0;
                    if (step > found.step) found = { step, out, past: heightAt(col + 2 * dc, row + 2 * dr), fall: third > second && second > behind ? second - behind : step };
                }
                const fall = Math.min(found.fall, ROOF_STEP_M * pixel), beyond = Math.max(0, Math.min(found.out, Number.isFinite(found.past) ? found.past : 0));
                const covered = Math.max(0, Math.min(1, (found.out - beyond) / (own - 0.5 * fall - beyond)));
                return { at: own - fall * (0.5 + covered), off: found.step > found.fall + OFF_ROOF_M };
            };
            const eaves = edge.filter(index => lies.get(index).eaves).sort((a, b) => values[b] - values[a]);
            let shallow = null;
            for (let rest = eaves; rest.length >= MIN_EDGE_CELLS;) {
                // The highest level left: the cells within a wall's drop of their own middle.
                let group = rest.filter(index => values[index] > values[rest[0]] - WALL_DROP_M), level = middle(group);
                for (let wider; (wider = rest.filter(index => values[index] > level - WALL_DROP_M)).length > group.length;) {
                    group = wider;
                    level = middle(group);
                }
                rest = rest.slice(group.length);
                if (group.length < MIN_EDGE_CELLS || group.length < LEVEL_SHARE * eaves.length) continue;
                // This level is the building's, or it has none. Its walls end where the roof's edge
                // stands by its cells, those partly off the roof left out where enough others are.
                const stands = group.map(edgeBy).filter(cell => !cell.off).map(cell => cell.at), stood = percentile(stands, 50);
                const sure = stands.length >= MIN_EDGE_CELLS && percentile(stands.map(at => Math.abs(at - stood)), 50) / Math.sqrt(stands.length) <= EAVES_SURE_M;
                const eaveM = sure ? stood : level - 0.5 * percentile(group.map(index => lies.get(index).rise), 50);
                const above = roofCells.filter(index => values[index] > level - WALL_DROP_M), riseM = percentile(heightsOf(above), RIDGE_PERCENTILE) - (sure ? eaveM : level);
                if (riseM > MAX_ROOF_RISE_M) break;
                const high = percentile(heightsOf(above), 85), wallTop = edge.filter(index => values[index] >= high && !lies.get(index).rake).length;
                if (wallTop > Math.max(2, LEVEL_SHARE * group.length)) break;
                if (eaveM < MIN_ROOF_HEIGHT_M) break;
                if (riseM >= PITCHED_RISE_M) return { roof: 'pitched', eaveM, riseM };
                shallow = { reading: { roof: riseM < FLAT_RISE_M ? 'flat' : null, eaveM, riseM }, overEaves: sure && riseM >= FLAT_RISE_M };
                break;
            }
            if (shallow?.overEaves) return shallow.reading;
            const level = middle(edge), riseM = percentile(heightsOf(roofCells), RIDGE_PERCENTILE) - level;
            if (riseM < PITCHED_RISE_M) return { roof: riseM < FLAT_RISE_M ? 'flat' : null, eaveM: level, riseM };
            return shallow?.reading || { ...unsaid, riseM };
        });
    }

    // The inset band's area, approximately perimeter × inset (the coverage ratio's denominator).
    function edgeLength(polygons) {
        let total = 0;
        for (const rings of polygons) for (const ring of rings) for (let i = 1; i < ring.length; i++) total += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
        return total;
    }

    // --- Requests --------------------------------------------------------------------------
    const surveyAt = (surveys, [lng, lat]) => (surveys || []).find(survey => {
        const [w, s, e, n] = survey.coverage?.bbox || [];
        return lng >= w && lng <= e && lat >= s && lat <= n;
    }) || null;
    function coverageUrl(layer, [minx, miny, maxx, maxy]) {
        const url = new URL(layer.endpoint);
        for (const [key, value] of [['service', 'WCS'], ['version', '2.0.1'], ['request', 'GetCoverage'], ['CoverageId', layer.coverageId],
            ['subset', `E(${minx},${maxx})`], ['subset', `N(${miny},${maxy})`], ['format', 'image/tiff']]) url.searchParams.append(key, value);
        return url.href;
    }
    const timeoutError = ms => Object.assign(new Error(`No answer within ${ms / 1000} s`), { code: 'hang' });
    // A survey service answers in about a second, but now and then a request hangs for a minute.
    // Each attempt is given `attemptMs`; a hang, a network error or a 5xx is retried at once, up to
    // `attempts` times. A 4xx is the request's fault and is not retried. A hang is asked again at once;
    // a request that fails outright (a network error, a 5xx) is asked again after a pause that doubles
    // from `backoffMs`, since an immediate repeat fails the same way.
    const pause = (ms, signal) => new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason || new Error('Aborted'));
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('Aborted')); }, { once: true });
    });
    async function fetchPatiently(url, { fetchImpl = fetch, attemptMs = 6000, attempts = 6, backoffMs = 500, signal, as = 'arrayBuffer', log = () => {} } = {}) {
        let last;
        for (let attempt = 1; attempt <= attempts; attempt++) {
            if (signal?.aborted) throw signal.reason || new Error('Aborted');
            const controller = new AbortController(), stop = () => controller.abort(signal.reason);
            signal?.addEventListener('abort', stop, { once: true });
            const timer = setTimeout(() => controller.abort(timeoutError(attemptMs)), attemptMs);
            try {
                const response = await fetchImpl(url, { signal: controller.signal });
                if (response.status >= 400 && response.status < 500) throw Object.assign(new Error(`HTTP ${response.status}`), { code: 'refused' });
                if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { code: 'failed' });
                return await response[as]();
            } catch (error) {
                if (error?.code === 'refused' || signal?.aborted) throw error;
                last = controller.signal.aborted && controller.signal.reason?.code === 'hang' ? controller.signal.reason : error;
                log(`attempt ${attempt}/${attempts} failed (${last.message}); ${attempt < attempts ? 'retrying' : 'giving up'}`);
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener('abort', stop);
            }
            if (attempt < attempts && last?.code !== 'hang' && backoffMs > 0) await pause(backoffMs * 2 ** (attempt - 1), signal);
        }
        throw Object.assign(new Error(`The height survey did not answer after ${attempts} attempts: ${last?.message}`), { code: 'unavailable' });
    }

    // Buildings grouped so no window is wider than `size` (MAX_WINDOW_M unless given): by the grid cell of
    // their first vertex, the grid anchored at the group's own south-west corner (so a group that fits is
    // one window).
    function windowsFor(entries, size = MAX_WINDOW_M) {
        const firsts = entries.map(entry => polygonsOf(entry.metric)[0][0][0]);
        const x0 = Math.min(...firsts.map(([x]) => x)), y0 = Math.min(...firsts.map(([, y]) => y));
        const groups = new Map();
        for (const [index, entry] of entries.entries()) {
            const [x, y] = firsts[index];
            const key = `${Math.floor((x - x0) / size)}:${Math.floor((y - y0) / size)}`;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(entry);
        }
        return [...groups.values()].map(members => {
            let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
            for (const entry of members) for (const [outer] of polygonsOf(entry.metric)) for (const [x, y] of outer) {
                minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y);
            }
            return { members, box: [Math.floor(minx - PAD_M), Math.floor(miny - PAD_M), Math.ceil(maxx + PAD_M), Math.ceil(maxy + PAD_M)] };
        });
    }
    // Few windows that still fill a view from its centre outwards: a `coreM` square around `centre`
    // (metric [x, y]) first, then the rest as four strips (north, south, east, west of the core), each
    // cut by windowsFor where it is wider than MAX_WINDOW_M. A survey service limits how often it may
    // be asked, so a view costs about five windows, not a grid of small ones.
    function windowsAround(entries, centre, coreM, size = MAX_WINDOW_M) {
        const half = coreM / 2, groups = { core: [], north: [], south: [], east: [], west: [] };
        for (const entry of entries) {
            const [x, y] = polygonsOf(entry.metric)[0][0][0], dx = x - centre[0], dy = y - centre[1];
            const side = Math.abs(dx) <= half && Math.abs(dy) <= half ? 'core' : dy > half ? 'north' : dy < -half ? 'south' : dx > 0 ? 'east' : 'west';
            groups[side].push(entry);
        }
        return Object.values(groups).filter(group => group.length).flatMap(group => windowsFor(group, size));
    }
    const mapCoords = (geometry, fn) => ({ type: geometry.type, coordinates: geometry.type === 'Polygon'
        ? geometry.coordinates.map(ring => ring.map(fn)) : geometry.coordinates.map(poly => poly.map(ring => ring.map(fn))) });
    function firstPoint(geometry) { return polygonsOf(geometry)[0]?.[0]?.[0] || null; }
    // A WGS84 geometry's [w, s, e, n], and the box `reachM` metres around it as a polygon.
    function lngLatBox(geometry) {
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [outer] of polygonsOf(geometry)) for (const [lng, lat] of outer) {
            w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
        }
        return [w, s, e, n];
    }
    function reachBox(geometry, reachM) {
        const [w, s, e, n] = lngLatBox(geometry), dLat = reachM / 111320, dLng = dLat / Math.cos(((s + n) / 2) * Math.PI / 180);
        return { type: 'Polygon', coordinates: [[[w - dLng, s - dLat], [e + dLng, s - dLat], [e + dLng, n + dLat], [w - dLng, n + dLat], [w - dLng, s - dLat]]] };
    }
    const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
    // When the patch holding a building was flown: the survey's date index, read for the window's
    // WGS84 box, matched by the building's first vertex. Unknown dates stay null.
    async function datesFor(survey, members, { log, signal, ...patience }) {
        if (!survey.dates?.endpoint) return null;
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const entry of members) for (const [outer] of polygonsOf(entry.geometry)) for (const [lng, lat] of outer) {
            w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
        }
        const url = new URL(survey.dates.endpoint);
        url.searchParams.set('f', 'json'); url.searchParams.set('bbox', [w, s, e, n].join(',')); url.searchParams.set('limit', '50');
        try {
            const answer = await fetchPatiently(url.href, { ...patience, signal, as: 'json', log });
            return (answer.features || []).filter(feature => ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type));
        } catch (error) {
            if (signal?.aborted) throw error;
            log(`survey dates unavailable: ${error.message}`);
            return null;
        }
    }
    const dayOf = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

    // A building's measurement with what was read of its roof: where its walls end in place of the
    // percentile's eave (`eaveM`, then `eaveRead: true`; never above its height), `roof` ('pitched'
    // or 'flat') where the survey can tell, and `slidM` ([east, north]) when the window's outlines
    // were measured away from where they are drawn.
    function withRoof(result, shape, slide) {
        if (!finite(result?.heightM)) return result;
        const read = finite(shape?.eaveM);
        return { ...result, ...(read ? { eaveM: Math.min(shape.eaveM, result.heightM), eaveRead: true } : {}), roof: read ? shape.roof ?? null : null,
            ...(slide && (slide.east || slide.north) ? { slidM: [slide.east, slide.north] } : {}) };
    }

    // A measurer over the configured surveys with an in-memory cache, one entry per survey and
    // building id. `measure(buildings)` takes [{ id, geometry }] (GeoJSON in WGS84) and resolves to
    // a Map id → result: { heightM, eaveM, confidence, survey, surveyedFrom, surveyedTo } when
    // measured, or { rejection } when not (`outside-surveys` where no survey covers the building,
    // `survey-unavailable` when its service never answered). `maxWindowM`: the widest window read at
    // once (MAX_WINDOW_M unless given); a job that measures a whole district asks for fewer, larger ones,
    // since the service limits how often it may be asked.
    // `projectorFor(survey)`: the caller's own conversion from longitude and latitude to that survey's
    // grid ({ forward([lng, lat]) → [x, y] }, or a promise of one), where it has a better one than the
    // survey's proj4 definition; null or absent for that definition. (Great Britain's 7-parameter
    // definition puts a point 1.5 to 2 m east of where the official OSTN15 grid does across London.)
    function createMeasurer({ surveys, proj4, projectorFor = null, fetchImpl = (...args) => fetch(...args), log = () => {}, attemptMs, attempts, backoffMs, maxWindowM = MAX_WINDOW_M }) {
        const patience = { fetchImpl, log, ...(attemptMs ? { attemptMs } : {}), ...(attempts ? { attempts } : {}), ...(backoffMs !== undefined ? { backoffMs } : {}) };
        if (!proj4) throw new TypeError('A height measurer needs proj4.');
        const cache = new Map(), projections = new Map();
        // One conversion per survey, asked for once; one that could not be had is asked for again.
        const projectorOf = survey => {
            if (!projections.has(survey.id)) projections.set(survey.id, Promise.resolve(projectorFor ? projectorFor(survey) : null)
                .then(own => own || proj4('EPSG:4326', survey.proj4)).catch(error => { projections.delete(survey.id); throw error; }));
            return projections.get(survey.id);
        };
        async function measureWindow(survey, window, datesRead, signal) {
            // One map failing for good makes the other useless: it stops asking too.
            const pair = new AbortController(), stop = () => pair.abort(signal.reason);
            signal?.addEventListener('abort', stop, { once: true });
            const read = layer => fetchPatiently(coverageUrl(layer, window.box), { ...patience, signal: pair.signal })
                .catch(error => { pair.abort(error); throw error; });
            const [surfaceBuffer, terrainBuffer, dates] = await Promise.all([read(survey.surface), read(survey.terrain), datesRead])
                .finally(() => signal?.removeEventListener('abort', stop));
            const surface = readGeoTiff(surfaceBuffer), terrain = readGeoTiff(terrainBuffer);
            // The window's outlines where the survey sees their roofs, then each building measured
            // there, with what its roof is (roofShapes).
            const grid = aboveGround(surface, terrain);
            const slide = registration(window.members.map(entry => polygonsOf(entry.metric)), grid);
            const slid = slide.east || slide.north;
            const metrics = window.members.map(entry => (slid ? mapCoords(entry.metric, c => [c[0] + slide.east, c[1] + slide.north]) : entry.metric));
            const shapes = roofShapes(metrics.map(polygonsOf), grid);
            const results = new Map();
            for (const [index, entry] of window.members.entries()) {
                const result = withRoof(estimate(metrics[index], surface, terrain), shapes[index], slide);
                const point = firstPoint(entry.geometry);
                const patch = point && dates?.find(feature => contains(polygonsOf(feature.geometry), point[0], point[1]));
                results.set(entry.id, { ...result, survey: { id: survey.id, name: survey.name },
                    surveyedFrom: dayOf(patch?.properties?.[survey.dates.from]), surveyedTo: dayOf(patch?.properties?.[survey.dates.to]) });
            }
            return results;
        }
        // Options for a view that fills in as answers arrive: `around` ([lng, lat]) reads the windows
        // nearest it first, and with `coreM` cuts them as a core and four strips (windowsAround); at
        // most `concurrency` windows are read at once, and `onWindow(results)` gets each window's Map
        // as it lands (first the buildings already known, in one call). The flight dates are read once
        // per survey for the whole call.
        // `neighboursOf(regions, { signal })` → [{ id, geometry }]: the building source's outlines under
        // WGS84 polygons. Given it, fewer than NEIGHBOURS_BELOW buildings still to measure are measured
        // with the buildings standing within NEIGHBOUR_REACH_M of them (one region per building; an
        // answer may hold more, only those reaching into a region are taken): their outlines are slid
        // onto the roofs together (registration), which one house alone cannot be. A neighbour is
        // measured too and kept for the session under its id, so asking about it later reads nothing;
        // one measured before keeps that reading and only helps place the window. Neighbours are not
        // in the answer. A neighbours read that fails is logged and the buildings are measured alone.
        async function measure(buildings, { signal, around = null, coreM = null, concurrency = 2, onWindow = null, neighboursOf = null } = {}) {
            const out = new Map(), pending = new Map(), known = [];
            for (const building of buildings || []) {
                const id = String(building.id), point = building.geometry && firstPoint(building.geometry);
                const survey = point && surveyAt(surveys, point);
                if (!survey) { out.set(id, { rejection: 'outside-surveys' }); known.push(id); continue; }
                const key = `${survey.id}:${id}`;
                if (cache.has(key)) { out.set(id, cache.get(key)); known.push(id); continue; }
                const projector = await projectorOf(survey);
                if (!pending.has(survey.id)) pending.set(survey.id, { survey, entries: [] });
                pending.get(survey.id).entries.push({ id, key, geometry: building.geometry, metric: mapCoords(building.geometry, c => projector.forward([c[0], c[1]])) });
            }
            const toMeasure = [...pending.values()].flatMap(group => group.entries);
            if (neighboursOf && toMeasure.length && toMeasure.length < NEIGHBOURS_BELOW) {
                const regions = toMeasure.map(entry => reachBox(entry.geometry, NEIGHBOUR_REACH_M)), boxes = regions.map(lngLatBox);
                let nearby = [];
                try { nearby = await neighboursOf(regions, { signal }) || []; } catch (error) {
                    if (signal?.aborted) throw error;
                    log(`the buildings around ${toMeasure.length} to measure could not be read (${error.message}); they are measured alone`);
                }
                const taken = new Set(toMeasure.map(entry => entry.id));
                for (const building of nearby) {
                    const id = building?.id == null ? '' : String(building.id), point = building?.geometry && firstPoint(building.geometry);
                    const survey = point && surveyAt(surveys, point);
                    if (!id || taken.has(id) || !survey || !pending.has(survey.id)) continue;
                    const box = lngLatBox(building.geometry);
                    if (!boxes.some(region => boxesMeet(region, box))) continue;
                    taken.add(id);
                    const projector = await projectorOf(survey);
                    pending.get(survey.id).entries.push({ id, key: `${survey.id}:${id}`, geometry: building.geometry, neighbour: true,
                        metric: mapCoords(building.geometry, c => projector.forward([c[0], c[1]])) });
                }
            }
            const windows = [];
            for (const { survey, entries } of pending.values()) {
                const datesRead = datesFor(survey, entries, { ...patience, signal });
                const centre = around ? (await projectorOf(survey)).forward(around) : null;
                for (const window of centre && coreM ? windowsAround(entries, centre, coreM, maxWindowM) : windowsFor(entries, maxWindowM)) {
                    // A window of neighbours alone measures nothing that was asked.
                    if (window.members.every(entry => entry.neighbour)) continue;
                    const [minx, miny, maxx, maxy] = window.box;
                    windows.push({ survey, window, datesRead, distance: centre ? Math.hypot((minx + maxx) / 2 - centre[0], (miny + maxy) / 2 - centre[1]) : 0 });
                }
            }
            windows.sort((a, b) => a.distance - b.distance);
            const reported = onWindow ? Promise.all(known.map(id => out.get(id))).then(values => onWindow(new Map(known.map((id, index) => [id, values[index]])))) : null;
            // A window waits for a free slot (`concurrency` reading at once), nearest first.
            let running = 0;
            const waiting = [];
            const slot = () => running < concurrency ? (running++, Promise.resolve()) : new Promise(resolve => waiting.push(resolve));
            const release = () => { const next = waiting.shift(); if (next) next(); else running--; };
            const landed = [];
            for (const { survey, window, datesRead } of windows) {
                const read = slot().then(() => measureWindow(survey, window, datesRead, signal)).finally(release);
                for (const entry of window.members) {
                    // A neighbour measured before keeps that reading: here it only helps place the window's outlines.
                    if (entry.neighbour && cache.has(entry.key)) continue;
                    const one = read.then(results => results.get(entry.id), error => {
                        cache.delete(entry.key);
                        if (signal?.aborted) throw error;
                        log(`height survey ${survey.id} unavailable: ${error.message}`);
                        return { rejection: 'survey-unavailable', survey: { id: survey.id, name: survey.name } };
                    });
                    cache.set(entry.key, one);
                    one.catch(() => {
                        // Aborting rejects the entire window. The caller observes the first failure,
                        // but cached readings for neighbours may never be awaited.
                    });
                    if (!entry.neighbour) out.set(entry.id, one);
                }
                const asked = window.members.filter(entry => !entry.neighbour);
                if (onWindow) landed.push(Promise.all(asked.map(entry => out.get(entry.id)))
                    .then(values => reported.then(() => onWindow(new Map(asked.map((entry, index) => [entry.id, values[index]]))))));
            }
            await Promise.all(landed);
            const settled = new Map();
            for (const [id, value] of out) settled.set(id, await value);
            return settled;
        }
        return { measure };
    }

    // A building record with a survey's measured height in place of whatever height its own source gave
    // (a tagged height, storeys × 3 m or an estimate): `height_m` (which the footprint pool and rule
    // terms read as measured) and `height_survey`, the evidence. Where the survey read the roof's edge
    // (`eaveRead`), the record states its eaves as the building facts do (`eave_m`: where its walls
    // end). A stated storey count stays as it is.
    function withMeasuredHeight(record, result) {
        if (!finite(result?.heightM)) return record;
        const roof = result.roof === 'pitched' || result.roof === 'flat' ? result.roof : null;
        const eaves = result.eaveRead === true && finite(result.eaveM) ? result.eaveM : null;
        const evidence = { id: result.survey?.id || null, name: result.survey?.name || null, eaveM: finite(result.eaveM) ? result.eaveM : null,
            confidence: result.confidence, surveyedFrom: result.surveyedFrom || null, surveyedTo: result.surveyedTo || null,
            ...(roof ? { roof } : {}), ...(Array.isArray(result.slidM) ? { slidM: result.slidM } : {}) };
        const measured = { height_m: result.heightM, height_source: 'measured', height_survey: evidence, ...(eaves !== null ? { eave_m: eaves } : {}) };
        if (record?.type === 'Feature') return { ...record, properties: { ...record.properties, ...measured } };
        return { ...record, ...measured };
    }

    // `records` with a survey's height on each one a survey measures, in the same order: the best
    // measure available. A record the survey gives no height for (outside it, no building seen, not
    // answering) keeps its own. `idOf(record)` names a record; one measure() call covers all, with the
    // buildings around a few of them where `neighboursOf` names those (measure).
    const surveyed = record => Boolean((record?.properties || record)?.height_survey);
    async function withSurveyedHeights(measurer, records, { idOf, signal, neighboursOf = null } = {}) {
        const lacking = (records || []).filter(record => record?.geometry && !surveyed(record));
        if (!lacking.length) return records;
        const ids = new Map(lacking.map((record, index) => [record, String(idOf?.(record) ?? record.id ?? record.properties?.id ?? `record-${index}`)]));
        const results = await measurer.measure(lacking.map(record => ({ id: ids.get(record), geometry: record.geometry })), { signal, neighboursOf });
        return records.map(record => ids.has(record) ? withMeasuredHeight(record, results.get(ids.get(record))) : record);
    }

    return { readGeoTiff, sample, percentile, estimate, mainRoof, aboveGround, registration, roofShapes, withRoof, coverageUrl, fetchPatiently, windowsFor, windowsAround, surveyAt, createMeasurer, withMeasuredHeight, withSurveyedHeights,
        settings: Object.freeze({ RIDGE_PERCENTILE, EAVE_PERCENTILE, INSET_M, MIN_CELLS, MIN_ROOF_HEIGHT_M, MAX_ROOF_HEIGHT_M, MAX_WINDOW_M }) };
});
