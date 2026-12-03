// Official OSTN15 transformation, with mandatory grid integrity and no Helmert fallback.
import proj4 from 'proj4';
import { sha256Hex } from './portable-hash.js';

export const OSTN15_GRID_SHA256 = 'bcb9c6b3b2760e2740fd80e2182fd2eec4e79038165bac703a9415ed1813dee2';
export const OSTN15_GRID_BYTES = 15240384;
export const OSTN15_OPERATION = 'OSGB36 to ETRS89 (2), EPSG:7709, OSTN15 NTv2; ETRS89 geographic coordinates used as WGS84 ensemble coordinates without inferring an epoch';

const GRID_NAME = 'OSTN15_NTv2_OSGBtoETRS';
const OSGB36_OSTN15 = 'OSGB36-OSTN15';
const WGS84 = 'EPSG:4326';
const OSGB36_DEF = `+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +nadgrids=${GRID_NAME} +units=m +no_defs +type=crs`;
// How the grid is registered: 'whole' (the NTv2 file) or 'pieces' (below); null before either.
let mode = null;

// ---- The grid by pieces ----
// A reader that needs the grid only around a view takes it in pieces: squares of OSTN15_PIECE_NODES
// cells, each holding its corner nodes too (ostn15-pieces.js cuts them; the browser loader fetches
// the ones an area needs). proj4 is given the grid's own header declaring no nodes, so it derives
// the grid's corner, spacing and size exactly as it does from the whole file, and its (empty) node
// list is replaced by one holding the pieces read so far. The interpolation is proj4's own on the
// same numbers, so a position comes out bit for bit as with the whole grid. A node of a piece not
// yet read stops the conversion with OSTN15_PIECE_MISSING: it never yields a number.
export const OSTN15_PIECE_NODES = 32;
export const OSTN15_HEADER_BYTES = 352;
export const OSTN15_HEADER_SHA256 = '04e8f92cd15537e0fea5ac70141714506bce5104e0bba09382113a775531e871';
// Of the manifest ostn15-pieces.js writes for this grid and piece size (scripts/build-ostn15-pieces.mjs).
export const OSTN15_PIECES_MANIFEST_SHA256 = '36fae96bd21531e2b447460abf18accf7273df1a39194d1cccb214a1d775191f';
export const OSTN15_PIECE_MISSING = 'ostn15-piece-missing';
// The file is its two headers, one 16-byte record per node and a closing END record.
const GRID_NODES = (OSTN15_GRID_BYTES - OSTN15_HEADER_BYTES - 16) / 16;
const D2R = Math.PI / 180;
// proj4's own conversion of a stored shift (nadgrid.js secondsToRadians), on the same float32.
const secondsToRadians = seconds => (seconds / 3600) * Math.PI / 180;
const missingNode = () => { throw Object.assign(new Error('The OSTN15 grid piece for this place is not loaded'), { code: OSTN15_PIECE_MISSING }); };
const MISSING_NODE = Object.freeze(Object.defineProperties({}, { 0: { get: missingNode }, 1: { get: missingNode } }));
// National Grid metres to OSGB36 longitude and latitude: the frame the grid's nodes are laid out in.
const NATIONAL_GRID = '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +units=m +no_defs';
const OSGB36_GEOGRAPHIC = '+proj=longlat +ellps=airy +no_defs';
let toOsgbGeographic = null;
let pieces = null; // { sub, cols, rows, loaded: Set of "col_row" }

function asArrayBuffer(data) {
    if (data instanceof ArrayBuffer) return data;
    if (ArrayBuffer.isView(data)) {
        return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }
    throw new TypeError('OSTN15 grid must be an ArrayBuffer or typed-array view');
}

/** Register the official OSTN15 NTv2 grid before using either transform. */
export async function initializeOstn15(gridData) {
    const grid = asArrayBuffer(gridData);
    if (grid.byteLength !== OSTN15_GRID_BYTES || sha256Hex(new Uint8Array(grid)) !== OSTN15_GRID_SHA256) {
        throw new Error('OSTN15 grid integrity check failed');
    }
    if (mode === 'whole') return;
    proj4.nadgrid(GRID_NAME, grid);
    proj4.defs(OSGB36_OSTN15, OSGB36_DEF);
    mode = 'whole';
    pieces = null;
}

/**
 * Register the grid by pieces: `headerData` is the NTv2 file's first OSTN15_HEADER_BYTES bytes (its
 * two headers). Nothing happens once the whole grid, or the pieces, are registered.
 */
export function beginOstn15Pieces(headerData) {
    if (mode) return;
    const header = new Uint8Array(asArrayBuffer(headerData));
    if (header.byteLength !== OSTN15_HEADER_BYTES || sha256Hex(header) !== OSTN15_HEADER_SHA256) {
        throw new Error('OSTN15 grid integrity check failed');
    }
    // The header as proj4 reads it, declaring no nodes (GS_COUNT, the sub-grid header's last field).
    new DataView(header.buffer).setInt32(176 + 168, 0, true);
    const parsed = proj4.nadgrid(GRID_NAME, header.buffer);
    const sub = parsed && Array.isArray(parsed.subgrids) && parsed.subgrids.length === 1 ? parsed.subgrids[0] : null;
    if (!sub || !Array.isArray(sub.cvs) || sub.cvs.length !== 0 || !Array.isArray(sub.lim) || !Array.isArray(sub.ll) || !Array.isArray(sub.del)
        || sub.lim[0] * sub.lim[1] !== GRID_NODES) {
        throw new Error('proj4 does not read the OSTN15 grid header as expected');
    }
    sub.cvs = new Array(GRID_NODES).fill(MISSING_NODE);
    sub.count = GRID_NODES;
    proj4.defs(OSGB36_OSTN15, OSGB36_DEF);
    pieces = { sub, cols: sub.lim[0], rows: sub.lim[1], loaded: new Set() };
    mode = 'pieces';
}

/** How many nodes a piece holds along each side: OSTN15_PIECE_NODES cells and their far edge, less at the grid's own edge. */
export function ostn15PieceShape(pieceCol, pieceRow, cols, rows) {
    const col0 = pieceCol * OSTN15_PIECE_NODES, row0 = pieceRow * OSTN15_PIECE_NODES;
    if (!Number.isInteger(pieceCol) || !Number.isInteger(pieceRow) || col0 < 0 || row0 < 0 || col0 > cols - 2 || row0 > rows - 2) {
        throw new RangeError('No such OSTN15 grid piece');
    }
    return { col0, row0, width: Math.min(OSTN15_PIECE_NODES, cols - 1 - col0) + 1, height: Math.min(OSTN15_PIECE_NODES, rows - 1 - row0) + 1 };
}

/**
 * Add one piece's nodes: little-endian float32 pairs [latitude shift, longitude shift] in arc
 * seconds, row by row, as the NTv2 file stores them. Ignored once the whole grid is registered.
 */
export function addOstn15Piece(pieceCol, pieceRow, data) {
    if (mode !== 'pieces') return;
    const { sub, cols, rows, loaded } = pieces;
    const { col0, row0, width, height } = ostn15PieceShape(pieceCol, pieceRow, cols, rows);
    const bytes = ArrayBuffer.isView(data) ? data : new Uint8Array(asArrayBuffer(data));
    if (bytes.byteLength !== width * height * 8) throw new Error('OSTN15 grid integrity check failed');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const at = (row * width + col) * 8;
            // proj4's node: [longitude shift, latitude shift] in radians (nadgrid.js mapNodes).
            sub.cvs[(row0 + row) * cols + col0 + col] = [secondsToRadians(view.getFloat32(at + 4, true)), secondsToRadians(view.getFloat32(at, true))];
        }
    }
    loaded.add(`${pieceCol}_${pieceRow}`);
}

/**
 * The pieces an area needs that are not registered yet, as [col, row] pairs. `area` is
 * `{ wgs: [west, south, east, north] }` in degrees or `{ native: [minE, minN, maxE, maxN] }` in
 * National Grid metres. None once the whole grid is registered. The cells are found with proj4's
 * own arithmetic and widened: by one for a native box (a converted point reads the four nodes of
 * its cell; the way back starts from the same place some 100 m off), by two for a WGS84 box, whose
 * corners are that far from where the grid counts them.
 */
export function ostn15PiecesFor(area) {
    if (mode !== 'pieces') return [];
    const { sub, cols, rows, loaded } = pieces;
    const box = area && (area.wgs || area.native);
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || box[0] > box[2] || box[1] > box[3]) {
        throw new TypeError('An OSTN15 area is { wgs: [west, south, east, north] } or { native: [minE, minN, maxE, maxN] }');
    }
    const points = [];
    if (area.wgs) {
        points.push([box[0], box[1]], [box[2], box[3]]);
    } else {
        // A National Grid rectangle is slightly curved in longitude and latitude: its corners and edge middles bound it.
        if (!toOsgbGeographic) toOsgbGeographic = proj4(NATIONAL_GRID, OSGB36_GEOGRAPHIC);
        const middleE = (box[0] + box[2]) / 2, middleN = (box[1] + box[3]) / 2;
        for (const point of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]],
            [middleE, box[1]], [middleE, box[3]], [box[0], middleN], [box[2], middleN]]) points.push(toOsgbGeographic.forward(point));
    }
    const margin = area.wgs ? 2 : 1;
    // proj4 counts longitude positive west from the grid's corner (datum_transform.js applyGridShift).
    const cellsX = points.map(point => Math.floor((-point[0] * D2R - sub.ll[0]) / sub.del[0]));
    const cellsY = points.map(point => Math.floor((point[1] * D2R - sub.ll[1]) / sub.del[1]));
    if (![...cellsX, ...cellsY].every(Number.isFinite)) throw new RangeError('The area is outside OSTN15 grid coverage');
    const clamp = (value, last) => Math.min(last, Math.max(0, value));
    const x0 = clamp(Math.min(...cellsX) - margin, cols - 2), x1 = clamp(Math.max(...cellsX) + margin, cols - 2);
    const y0 = clamp(Math.min(...cellsY) - margin, rows - 2), y1 = clamp(Math.max(...cellsY) + margin, rows - 2);
    const needed = [];
    for (let pieceRow = Math.floor(y0 / OSTN15_PIECE_NODES); pieceRow <= Math.floor(y1 / OSTN15_PIECE_NODES); pieceRow++) {
        for (let pieceCol = Math.floor(x0 / OSTN15_PIECE_NODES); pieceCol <= Math.floor(x1 / OSTN15_PIECE_NODES); pieceCol++) {
            if (!loaded.has(`${pieceCol}_${pieceRow}`)) needed.push([pieceCol, pieceRow]);
        }
    }
    return needed;
}

/** 'whole', 'pieces' or null: how the grid is registered. */
export function ostn15Mode() { return mode; }

function transform(from, to, point, label) {
    if (!mode) throw new Error('OSTN15 grid is not initialized');
    if (!Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(Number.isFinite)) {
        throw new TypeError(`${label} point must contain two finite numbers`);
    }
    const result = proj4(from, to).forward(point.slice(0, 2));
    if (!Array.isArray(result) || result.length < 2 || !result.slice(0, 2).every(Number.isFinite)) {
        throw new RangeError(`${label} point is outside OSTN15 grid coverage`);
    }
    return result.slice(0, 2);
}

/** Convert OSGB36 / British National Grid [easting, northing] to [longitude, latitude]. */
export function toWgs84(point) {
    return transform(OSGB36_OSTN15, WGS84, point, 'OSGB36');
}

/** Convert WGS84 [longitude, latitude] to OSGB36 / British National Grid [easting, northing]. */
export function fromWgs84(point) {
    return transform(WGS84, OSGB36_OSTN15, point, 'WGS84');
}
