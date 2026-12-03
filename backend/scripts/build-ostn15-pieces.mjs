// Cuts the vendored OSTN15 grid into the pieces browsers fetch by area and writes them, brotli-encoded,
// with their manifest, ready to upload beside the grid in the uk-cadastre bucket
// (grids/<grid sha256>/pieces-<nodes>/, each object stored with Content-Encoding: br).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { brotliCompressSync, constants } from 'node:zlib';
import { join, resolve } from 'node:path';
import { cutOstn15Pieces } from '../parcels/ostn15-pieces.js';
import { OSTN15_GRID_SHA256, OSTN15_HEADER_SHA256, OSTN15_PIECES_MANIFEST_SHA256, OSTN15_PIECE_NODES } from '../parcels/osgb36-projection.js';

const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
if (!out || args.includes('--help')) {
    console.log(`Usage: node scripts/build-ostn15-pieces.mjs --out <folder>
  Writes <folder>/manifest.json and <folder>/<col>_<row>.bin, each brotli-encoded, cut from
  parcels/grids/ostn15/OSTN15_NTv2_OSGBtoETRS.gsb. Upload the folder's files to
  grids/${OSTN15_GRID_SHA256}/pieces-${OSTN15_PIECE_NODES}/ with Content-Encoding: br.
  The run fails when its hashes differ from the ones osgb36-projection.js is bound to.`);
    process.exit(0);
}
const log = message => console.log(`[${new Date().toISOString()}] [ostn15-pieces] ${message}`);
const brotli = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength } });

const grid = await readFile(new URL('../parcels/grids/ostn15/OSTN15_NTv2_OSGBtoETRS.gsb', import.meta.url));
const cut = cutOstn15Pieces(grid);
log(`grid of ${cut.cols} × ${cut.rows} nodes → ${cut.pieces.size} pieces of ${OSTN15_PIECE_NODES} cells`);
log(`header sha256 ${cut.headerSha256}`);
log(`manifest sha256 ${cut.manifestSha256} (${cut.manifestBytes.byteLength} bytes)`);
if (cut.headerSha256 !== OSTN15_HEADER_SHA256 || cut.manifestSha256 !== OSTN15_PIECES_MANIFEST_SHA256) {
    log('these differ from OSTN15_HEADER_SHA256 / OSTN15_PIECES_MANIFEST_SHA256 in parcels/osgb36-projection.js: nothing written');
    process.exit(1);
}
const folder = resolve(out);
await mkdir(folder, { recursive: true });
let raw = 0, packed = 0, done = 0;
const manifest = brotli(cut.manifestBytes);
await writeFile(join(folder, 'manifest.json'), manifest);
for (const [key, bytes] of cut.pieces) {
    const encoded = brotli(bytes);
    await writeFile(join(folder, `${key}.bin`), encoded);
    raw += bytes.byteLength; packed += encoded.byteLength; done++;
    if (done % 200 === 0 || done === cut.pieces.size) log(`${done}/${cut.pieces.size} pieces written`);
}
log(`pieces: ${(raw / 1e6).toFixed(1)} MB → ${(packed / 1e6).toFixed(1)} MB encoded; manifest ${cut.manifestBytes.byteLength} → ${manifest.byteLength} bytes; folder ${folder}`);
