#!/usr/bin/env node
// Builds frontend/vendor/turf-6.5.0-polygon-clipping-0.15.7/turf.min.js (the turf the page and the government-plan
// worker load) from the @turf/turf backend/pnpm-lock.yaml installs, so the browser clips polygons with the same
// code as the backend and its tests. The published turf.min.js of 6.5.0 carries polygon-clipping 0.15.3 where npm
// installs 0.15.7 with it; the two give different shapes on about 3% of clips and the older fails on some the newer
// clips (measured on a block of 140 flats in Iskaznica, whose twin of this script is zagreb-zgrade's).
// The bundle holds only the turf functions the frontend calls, each from its own @turf package. Turf is handed around
// under many names here (turf, turfApi, turfRef, api, T), so every turf function name called as a method of anything
// counts: an extra function costs bytes, a missing one breaks the page. backend/test/turf-bundle.test.js fails when the
// frontend calls a turf function the bundle lacks; rebuild then.
// The bundle must not generate code at run time, so the page's Content-Security-Policy needs no 'unsafe-eval'
// (backend/test/turf-no-eval.test.js): rbush 2's accessor compiler is replaced with plain closures after bundling.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ESBUILD = 'esbuild@0.28.2';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const backend = join(root, 'backend');
export const BUNDLE = join(root, 'frontend/vendor/turf-6.5.0-polygon-clipping-0.15.7/turf.min.js');
// Everything that runs this bundle: the page and its workers (the app's scripts, the vendored interior-viewer bundles,
// the HTML pages) and the MCP server, which loads it through backend/agents/mcp-geometry.js.
const SOURCES = ['frontend/js', 'frontend/vendor/interior-viewer', 'backend/agents'];
const ts = () => new Date().toISOString();

// rbush 2 compiles its coordinate accessors with new Function() whenever it is given a format (concaveman and
// geojson-rbush pass ["[0]","[1]","[0]","[1]"] or ".minX" forms). These closures give the same results for the formats
// it documents, "[index]" or ".property". Matched on the minified source with esbuild's names captured.
const RBUSH_FORMAT = /_initFormat:function\((\w+)\)\{var (\w+)=\["return a"," - b",";"\];this\.compareMinX=new Function\("a","b",\2\.join\(\1\[0\]\)\),this\.compareMinY=new Function\("a","b",\2\.join\(\1\[1\]\)\),this\.toBBox=new Function\("a","return \{minX: a"\+\1\[0\]\+", minY: a"\+\1\[1\]\+", maxX: a"\+\1\[2\]\+", maxY: a"\+\1\[3\]\+"\};"\)\}/g;
const RBUSH_FORMAT_CLOSURES = '_initFormat:function(t){var g=function(s){var m=/^\\[(\\d+)\\]$|^\\.([A-Za-z_$][\\w$]*)$/.exec(s);'
    + 'if(!m)throw new Error("rbush format "+s+" is not [index] or .property");var k=m[1]!==void 0?+m[1]:m[2];'
    + 'return function(a){return a[k]}},x=g(t[0]),y=g(t[1]),X=g(t[2]),Y=g(t[3]);'
    + 'this.compareMinX=function(a,b){return x(a)-x(b)},this.compareMinY=function(a,b){return y(a)-y(b)},'
    + 'this.toBBox=function(a){return{minX:x(a),minY:y(a),maxX:X(a),maxY:Y(a)}}}';

// The bundle without run-time code generation: each rbush accessor compiler replaced, and nothing else left that
// would need 'unsafe-eval'. Throws rather than write a bundle the page's CSP would refuse.
export function withoutCodeGeneration(source) {
    const sites = source.match(RBUSH_FORMAT) || [];
    const out = source.replace(RBUSH_FORMAT, () => RBUSH_FORMAT_CLOSURES);
    const left = out.match(/new Function\b|Function\.apply\b|\beval\(/g);
    if (left) throw new Error(`turf bundle still generates code at run time (${left.join(', ')}; ${sites.length} rbush sites replaced)`);
    return { source: out, replaced: sites.length };
}
const turfModule = () => createRequire(join(backend, 'package.json'))('@turf/turf');

// Every turf function the frontend may call, sorted: names called as x.name( or written turf….name, that turf exports.
export function turfNamesUsed(turf = turfModule()) {
    const names = new Set();
    const scan = path => { for (const m of readFileSync(path, 'utf8').matchAll(/\.([a-z]\w*)\s*\(|\bturf\w*\??\.([a-z]\w*)/gi)) names.add(m[1] || m[2]); };
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (/\.m?js$/.test(entry.name) && !/\.test\.m?js$/.test(entry.name)) scan(path);
        }
    };
    for (const dir of SOURCES) walk(join(root, dir));
    for (const page of readdirSync(join(root, 'frontend')).filter(name => name.endsWith('.html'))) scan(join(root, 'frontend', page));
    return [...names].filter(name => Object.hasOwn(turf, name) && typeof turf[name] === 'function').sort();
}

// name → [package, export] from turf's own index (`export { default as buffer } from '@turf/buffer'`), and the
// `export * from` packages (helpers, meta, invariant) for the rest.
function turfSources(names) {
    const require = createRequire(join(backend, 'package.json'));
    const index = readFileSync(join(backend, 'node_modules/@turf/turf/dist/es/index.js'), 'utf8'), source = new Map();
    for (const m of index.matchAll(/export \{([^}]+)\} from '([^']+)'/g))
        for (const part of m[1].split(',')) {
            const [from, as] = part.includes(' as ') ? part.trim().split(/\s+as\s+/) : [part.trim(), part.trim()];
            source.set(as, [m[2], from]);
        }
    const star = [...index.matchAll(/export \* from '([^']+)'/g)].map(m => m[1]);
    return new Map(names.map(name => [name, source.get(name) || [star.find(p => typeof require(p)[name] === 'function'), name]]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv.includes('--help') || process.argv.includes('-h') || !process.argv.includes('--write')) {
        console.log(`Usage: node scripts/build-turf-bundle.mjs --write

Bundles the turf functions the frontend calls (${SOURCES.join(', ')}, frontend/*.html) from backend/node_modules
(run pnpm install --frozen-lockfile in backend first) with ${ESBUILD} into
  ${BUNDLE.slice(root.length + 1)}
as a classic script that sets the global turf (page, worker importScripts) and module.exports (node).`);
        process.exit(process.argv.includes('--write') ? 0 : 1);
    }
    const version = name => JSON.parse(readFileSync(join(backend, 'node_modules', name, 'package.json'), 'utf8')).version;
    const turf = version('@turf/turf'), clipping = version('polygon-clipping');
    if (!BUNDLE.includes(`turf-${turf}-polygon-clipping-${clipping}/`)) throw new Error(`backend installs turf ${turf} with polygon-clipping ${clipping}: rename the vendor folder in BUNDLE, index.html and government-plan-worker.js`);
    const found = turfSources(turfNamesUsed());
    console.log(`[${ts()}] bundling ${found.size} functions of @turf/turf ${turf} with polygon-clipping ${clipping}`);
    const entry = `module.exports = {\n${[...found].map(([name, [pkg, key]]) => `  ${name}: require('${pkg}').${key},`).join('\n')}\n};\n`;
    // mainFields: the CommonJS builds node loads (turf's "browser" field names the published turf.min.js, and its ES
    // builds bundled this way broke lineSplit: geojson-rbush requires rbush, whose ES build then hands it a namespace).
    execFileSync('npx', ['--yes', ESBUILD, '--bundle', '--minify', '--format=iife', '--global-name=turf', '--platform=browser',
        '--main-fields=main', '--legal-comments=none', `--outfile=${BUNDLE}`,
        `--banner:js=/* @turf/turf ${turf} (${found.size} functions) with polygon-clipping ${clipping}, built by scripts/build-turf-bundle.mjs (MIT, see LICENSE) */`,
        `--footer:js=if (typeof module === "object" && module.exports) module.exports = turf;`],
    { cwd: backend, input: entry, stdio: ['pipe', 'inherit', 'inherit'] });
    const { source, replaced } = withoutCodeGeneration(readFileSync(BUNDLE, 'utf8'));
    writeFileSync(BUNDLE, source);
    console.log(`[${ts()}] wrote ${BUNDLE} (${(source.length / 1024).toFixed(0)} KiB, ${replaced} rbush accessor compiler(s) replaced)`);
}
