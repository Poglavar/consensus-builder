// Cuts the OSTN15 NTv2 grid into the pieces a reader fetches by area (osgb36-projection.js): each
// piece is a square of OSTN15_PIECE_NODES cells with its corner nodes, stored as little-endian
// float32 pairs [latitude shift, longitude shift] in arc seconds, row by row, as the grid's own
// records hold them (the two accuracy fields are left out). The manifest carries the grid's two
// headers and each piece's SHA-256, so a reader can check what it fetched.
import { sha256Hex } from './portable-hash.js';
import {
    OSTN15_GRID_BYTES, OSTN15_GRID_SHA256, OSTN15_HEADER_BYTES, OSTN15_PIECE_NODES, ostn15PieceShape
} from './osgb36-projection.js';

const SUBGRID_HEADER = 176; // after the overview header's 11 records of 16 bytes
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * `gridData`: the whole OSTN15 NTv2 file. Answers its pieces (Map "col_row" → Uint8Array), the
 * manifest (object and the exact bytes published) and the hashes a reader is bound to.
 */
export function cutOstn15Pieces(gridData) {
    const grid = gridData instanceof Uint8Array ? gridData : new Uint8Array(gridData);
    if (grid.byteLength !== OSTN15_GRID_BYTES || sha256Hex(grid) !== OSTN15_GRID_SHA256) {
        throw new Error('OSTN15 grid integrity check failed');
    }
    const view = new DataView(grid.buffer, grid.byteOffset, grid.byteLength);
    // NTv2 is big-endian when its first record count reads 11 that way (proj4 detectLittleEndian).
    const little = view.getInt32(8, false) !== 11;
    const seconds = offset => view.getFloat64(SUBGRID_HEADER + offset, little);
    // The grid's size as proj4 derives it from the sub-grid header (nadgrid.js readSubgrids).
    const cols = Math.round(1 + (seconds(120) - seconds(104)) / seconds(152));
    const rows = Math.round(1 + (seconds(88) - seconds(72)) / seconds(136));
    if (view.getInt32(40, little) !== 1 || view.getInt32(SUBGRID_HEADER + 168, little) !== cols * rows
        || OSTN15_HEADER_BYTES + cols * rows * 16 + 16 !== grid.byteLength) {
        throw new Error('The OSTN15 file is not one sub-grid of 16-byte records');
    }
    const header = grid.slice(0, OSTN15_HEADER_BYTES);
    const pieces = new Map(), hashes = {};
    for (let pieceRow = 0; pieceRow * OSTN15_PIECE_NODES <= rows - 2; pieceRow++) {
        for (let pieceCol = 0; pieceCol * OSTN15_PIECE_NODES <= cols - 2; pieceCol++) {
            const { col0, row0, width, height } = ostn15PieceShape(pieceCol, pieceRow, cols, rows);
            const bytes = new Uint8Array(width * height * 8), out = new DataView(bytes.buffer);
            for (let row = 0; row < height; row++) {
                for (let col = 0; col < width; col++) {
                    const node = OSTN15_HEADER_BYTES + ((row0 + row) * cols + col0 + col) * 16, to = (row * width + col) * 8;
                    out.setFloat32(to, view.getFloat32(node, little), true);
                    out.setFloat32(to + 4, view.getFloat32(node + 4, little), true);
                }
            }
            const key = `${pieceCol}_${pieceRow}`;
            pieces.set(key, bytes);
            hashes[key] = sha256Hex(bytes);
        }
    }
    const manifest = { schemaVersion: 1, grid: OSTN15_GRID_SHA256, pieceNodes: OSTN15_PIECE_NODES, cols, rows, header: hex(header), pieces: hashes };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    return { cols, rows, header, headerSha256: sha256Hex(header), pieces, manifest, manifestBytes, manifestSha256: sha256Hex(manifestBytes) };
}
