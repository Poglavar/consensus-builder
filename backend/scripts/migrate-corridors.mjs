// One-off, additive conversion. Existing immutable bytes and agreements stay addressable.
// Run from backend with node --env-file=.env scripts/migrate-corridors.mjs [--apply].
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cidOfObject } from '../cid.js';
import db from '../db/connection.cjs';
const require = createRequire(import.meta.url);
const form = require('../../frontend/js/corridor-osm-form.js');
const plans = require('../../frontend/js/plan-record.js');
const format = require('../../frontend/js/corridor-format.js');

export function convertDesign(content) {
    const source = content.roadProposal?.definition;
    if (!source) return content;
    const definition = form.toRecord(source, { migrate: true });
    if (!definition.osm) return content; // a designation with no centreline
    if (!isDeepStrictEqual(definition.polygon, source.polygon)) throw Error('surface claim changed');
    if (source.osm && !isDeepStrictEqual(definition.osm, source.osm)) throw Error('OSM changed');
    if (!source.osm && form.disagreement(source, definition.osm)) throw Error('geometry changed');
    if (!isDeepStrictEqual(definition, form.toRecord(definition, { migrate: true }))) throw Error('unstable conversion');
    format.paths(definition.osm);
    return { ...content, roadProposal: { ...content.roadProposal, definition } };
}
export function convertInventory(designs, namedPlans) {
    const changes = [], blockers = [], replacements = new Map(), known = new Set(designs.map(d => d.cid));
    function record(kind, row, content) {
        if (isDeepStrictEqual(content, row.content)) return;
        if (cidOfObject(row.content) !== row.cid) throw Error('source CID mismatch');
        const cid = cidOfObject(content);
        if (cid === row.cid) throw Error('unexpected content identity');
        replacements.set(row.cid, cid);
        changes.push({ kind, original: row.cid, cid, content });
    }
    const remap = id => replacements.get(id) || id;
    for (const row of designs) {
        try { record('design', row, convertDesign(row.content)); }
        catch (error) { blockers.push({ cid: row.cid, reason: error.message }); }
    }
    for (const row of designs) {
        const station = row.content.structureProposal;
        const a = station?.attachment;
        if (!a || (!replacements.has(a.sourceId) && !replacements.has(a.proposalId))) continue;
        const attachment = { ...a };
        for (const key of ['sourceId', 'proposalId']) if (a[key]) attachment[key] = remap(a[key]);
        try { record('design', row, { ...row.content, structureProposal: { ...station, attachment } }); }
        catch (error) { blockers.push({ cid: row.cid, reason: error.message }); }
    }
    for (const row of namedPlans) {
        try {
            const ids = row.content.designCids;
            if (!ids.every(id => known.has(id))) throw Error('missing plan member');
            if (!ids.some(id => replacements.has(id))) continue;
            const content = { ...row.content, designCids: ids.map(remap).sort() };
            if (content.schedule) content.schedule = Object.fromEntries(Object.entries(content.schedule).map(([id, window]) => [remap(id), window]));
            const problem = plans.validate(content);
            if (problem) throw Error(problem);
            record('plan', row, content);
        } catch (error) { blockers.push({ cid: row.cid, reason: error.message }); }
    }
    return { changes, blockers };
}
export async function migrate(client, apply) {
    await client.query(apply ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
        if (apply) await client.query('LOCK TABLE consensus.design, consensus.plan IN SHARE ROW EXCLUSIVE MODE');
        const { rows: designs } = await client.query('SELECT cid, content FROM consensus.design ORDER BY cid');
        const { rows: namedPlans } = await client.query('SELECT cid, content FROM consensus.plan ORDER BY cid');
        const { changes, blockers } = convertInventory(designs, namedPlans);
        const exists = (await client.query("SELECT to_regclass('consensus.corridor_conversion') AS relation")).rows[0].relation;
        const previous = new Map(exists ? (await client.query('SELECT original, converted FROM consensus.corridor_conversion')).rows.map(r => [r.original, r.converted]) : []);
        const inventory = new Map([...designs, ...namedPlans].map(row => [row.cid, row.content]));
        const pending = changes.filter(change => {
            if (!previous.has(change.original)) return true;
            if (previous.get(change.original) !== change.cid || !isDeepStrictEqual(inventory.get(change.cid), change.content)) {
                blockers.push({ cid: change.original, reason: 'mapping or converted content changed' });
            }
            return false;
        });
        if (apply && !exists) throw Error('Apply db/design-ddl.sql before conversion');
        if (apply && !blockers.length) for (const { kind, original, cid, content } of pending) {
            // The footprint, construction frame, site and parcel binding are identical.
            const insert = kind === 'plan'
                ? 'INSERT INTO consensus.plan (cid, content, created_at) SELECT $2, $3::jsonb, created_at FROM consensus.plan WHERE cid=$1'
                : `INSERT INTO consensus.design (cid, city, goal, title, author, site, bounds, binding, content, origin_cid,
                      screenshot_url, screenshot_before_url, screenshot_pair_url, created_at, updated_at)
                   SELECT $2, city, goal, title, author, site, bounds, binding, $3::jsonb, origin_cid,
                      screenshot_url, screenshot_before_url, screenshot_pair_url, created_at, updated_at
                   FROM consensus.design WHERE cid=$1`;
            await client.query(insert + ' ON CONFLICT (cid) DO NOTHING', [original, cid, JSON.stringify(content)]);
            const result = await client.query('SELECT content FROM consensus.' + kind + ' WHERE cid=$1', [cid]);
            if (!isDeepStrictEqual(result.rows[0]?.content, content)) throw Error('converted row differs');
            await client.query('INSERT INTO consensus.corridor_conversion (original, converted, kind) VALUES ($1,$2,$3)', [original, cid, kind]);
        }
        await client.query(apply && !blockers.length ? 'COMMIT' : 'ROLLBACK');
        return { designs: designs.length, plans: namedPlans.length, changes: pending.filter(c => c.kind === 'design').length,
            dependentPlans: pending.filter(c => c.kind === 'plan').length, applied: apply && !blockers.length, blockers };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== '--apply')) throw Error('Usage: migrate-corridors.mjs [--apply]');
    const client = db.createClient();
    try {
        await client.connect();
        const report = await migrate(client, args.includes('--apply'));
        console.log(JSON.stringify(report));
        if (report.blockers.length) process.exitCode = 1;
    } finally { await client.end(); }
}
