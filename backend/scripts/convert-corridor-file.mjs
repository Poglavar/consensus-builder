// Offline conversion. Never replace the input or another existing file.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { cidOfObject } from '../cid.js';
import { convertDesign, convertInventory } from './migrate-corridors.mjs';

const format = createRequire(import.meta.url)('../../frontend/js/corridor-format.js');
export function convertFile(file) {
    if (file?.project_data) return { ...file, project_data: convertFile(file.project_data) };
    if (file?.version === 15) return format.encodeProject(file);
    if (file?.version === 16) { format.decodeProject(file); return file; }
    if (file?.schema === 'design/v1') return convertDesign(file);
    if (file?.version === 0.6 && file.elements) {
        const extension = file['cb:definition'] || {};
        const engineering = format.engineeringFor(file, extension.engineering, null, { migrate: true });
        return { ...file, 'cb:definition': { ...extension, engineering } };
    }
    if (file?.schema !== 'ugt-plan-file/v1') throw Error('Unsupported file');
    const { designs, plan, designSources } = file;
    if (!Array.isArray(designs) || designs.length !== plan.designCids.length || designs.some((row, i) =>
        row.cid !== plan.designCids[i] || cidOfObject(row.content) !== row.cid)) throw Error('Invalid plan membership');
    const original = cidOfObject(plan);
    if (file.cid && original !== file.cid) throw Error('Plan id mismatch');
    const { changes, blockers } = convertInventory(designs, [{ cid: original, content: plan }]);
    if (blockers.length) throw Error(JSON.stringify(blockers));
    const replacement = new Map(changes.map(r => [r.original, r]));
    const next = replacement.get(original);
    if (!next) return file;
    const members = designs.map(d => {
        const r = replacement.get(d.cid);
        return r ? { cid: r.cid, content: r.content } : d;
    }).sort((a, b) => a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0);
    const sources = Object.fromEntries(Object.entries(designSources || {}).map(([id, source]) =>
        [replacement.get(id)?.cid || id, source]));
    return { ...file, ...(file.cid ? { cid: next.cid } : {}), plan: next.content, designs: members, designSources: sources };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [input, output, ...rest] = process.argv.slice(2);
    if (!input || !output || rest.length) throw Error('Usage: convert-corridor-file.mjs INPUT.json NEW.json');
    const result = convertFile(JSON.parse(await readFile(input, 'utf8')));
    await writeFile(output, JSON.stringify(result) + '\n', { flag: 'wx' });
}
