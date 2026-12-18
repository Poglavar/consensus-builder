// The published objects agents and scripts build (plan-design-agreement.md, M2 "Identity: one CID
// scheme"): a design/v1 object from a local design record and an agreement/v1 object from its parts, on
// the browser's own modules (frontend/js/design-record.js, agreement-record.js, cid.js), so an object
// built here has exactly the CID the app computes for it. Pure: no network, no clock (every time is
// passed in), no randomness.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const designRecord = require('../../frontend/js/design-record.js');
const agreementRecord = require('../../frontend/js/agreement-record.js');
const cidApi = require('../../frontend/js/cid.js');
const approval = require('../../frontend/js/proposals/approval.js');
const planRecord = require('../../frontend/js/plan-record.js');
const agreementPersons = require('../../frontend/js/agreement-persons.js');

export const DESIGN_SCHEMA = designRecord.SCHEMA;
export const AGREEMENT_SCHEMA = agreementRecord.PUBLISHED_SCHEMA;
export const OUTPUT_ROLES = agreementRecord.ROLES;
// Agreement parties are abstract, one per input parcel (`parcel-owner:<parcelId>`); people are
// derived from the rule’s rights snapshot with personPositions, never stored as allocation terms.
export const partyKey = agreementRecord.partyKey;
export const personPositions = agreementPersons.personPositions;
export const defaultAllocations = agreementRecord.defaultAllocations;
export const settle = agreementRecord.settle;
export const DEFAULT_SETTLEMENT = agreementRecord.DEFAULT_SETTLEMENT;
// An agreement that moves no money still states the money of its place (London GBP, Zagreb EUR;
// consumer-supplied money settings), so any line added later is in that currency.
export function noMoney(currency) {
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw fail('invalid-agreement', `an agreement's money needs its city's currency, got ${JSON.stringify(currency)}`);
    return { currency, lines: [] };
}
// The rights provider of a snapshot read from the lens member's devnet owner registry
// (consensus.lens_devnet_owner, lens-owner-registry.js).
export const REGISTRY_RIGHTS_PROVIDER = 'lens-devnet-owners';
// An id the local record needs and the published object never carries.
const LOCAL_ID = 'ag-published';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

export const cidOfObject = object => cidApi.cidOfObject(object);
export const isCid = value => cidApi.isCid(value);
export const outputHash = geometry => agreementRecord.outputHash(geometry);

export function mapViewFromGeometry(values, city = null, message = 'A map view needs real geometry.') {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    const collect = value => {
        if (Array.isArray(value)) {
            if (value.length >= 2 && finite(value[0]) && finite(value[1])) {
                west = Math.min(west, value[0]); east = Math.max(east, value[0]);
                south = Math.min(south, value[1]); north = Math.max(north, value[1]);
            } else value.forEach(collect);
        } else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    (values || []).forEach(collect);
    if (west === Infinity) throw fail('invalid-plan', message);
    const latitude = Number(((south + north) / 2).toFixed(6));
    const longitude = Number(((west + east) / 2).toFixed(6));
    return { at: `${latitude},${longitude},17`, mode: '2d', city: city || null };
}

/** Build the verified plan snapshot carried by a local agreement draft. */
export function planForDesigns(title, designs, view) {
    const rows = designs || [];
    const designCids = rows.map(row => row.cid || cidApi.cidOfObject(row.content));
    // A design without an authored site (a freeform building) stands on its own drawing.
    if (!view) view = mapViewFromGeometry(rows.map(row => row.content?.site ?? row.content?.geometry), rows[0]?.content?.city, 'A plan needs a map view derived from its designs.');
    const plan = planRecord.create(String(title || 'Agreement plan').slice(0, 160).trim(), designCids, view);
    return { cid: cidApi.cidOfObject(plan), content: plan };
}

/**
 * The design/v1 object of a local design record and its CID. The record has the local design shape
 * (goal, title, description, author, city, site, toleranceM, geometry, origin, createdAt and one of
 * roadProposal | buildingProposal | structureProposal | parcelLayout); DesignRecord.published keeps
 * only what a design is. Throws (code 'invalid-design') for an object the index would refuse.
 * @returns {{ content: object, cid: string }}
 */
export function designObject(localDesign) {
    const content = designRecord.published(localDesign);
    const checked = designRecord.validate(content);
    if (!checked.valid) {
        throw fail('invalid-design', `invalid ${DESIGN_SCHEMA}: ${checked.errors.map(error => error.message).join('; ')}`, { errors: checked.errors });
    }
    return { content, cid: cidApi.cidOfObject(content) };
}

/**
 * parcel-rights/v1 of input parcels as the lens member's devnet owner registry records them: each parcel
 * complete, its owners with equal shares (1/owner_count; the registry keeps no shares) and no area (it
 * keeps none either). The lens member compares the agreement's snapshot with the same rows before it
 * attests rights or a wallet's authority (backend/lens/approval.js), so it must be exactly this.
 * @param parcels [{ parcelId, owners: [{ owner (base58 wallet), ownerCount }] }] (lens-owner-registry.js readParcelOwners)
 */
export function registryRights(parcels) {
    return approval.normalizeRights({
        schema: approval.RIGHTS_SCHEMA,
        source: { provider: REGISTRY_RIGHTS_PROVIDER },
        parcels: (parcels || []).map(parcel => {
            const owners = Array.isArray(parcel?.owners) ? parcel.owners : [];
            if (!owners.length) throw fail('invalid-agreement', `parcel ${parcel?.parcelId} has no owner in the devnet owner registry`);
            if (owners.some(row => row.ownerCount !== owners.length)) {
                throw fail('invalid-agreement', `the devnet owner registry lists ${owners.length} owner(s) of parcel ${parcel.parcelId} but counts ${owners.map(row => row.ownerCount).join('/')}`);
            }
            return {
                parcelId: String(parcel.parcelId), complete: true, areaM2: null,
                owners: owners.map(row => ({ ownerId: row.owner, share: `1/${owners.length}` }))
            };
        })
    });
}

/**
 * The decision rule of a binding owners' agreement: every owner of its input parcels approves
 * (unanimous), each through a receipt a lens member verifies; `lensThreshold` of the listed members
 * (1-8 keys, any key including the sponsor's; absent means any one) must each attest an
 * AgreementDecision before the agreement program lets it execute.
 */
export function ownersRule({ lenses, lensThreshold = null, rights }) {
    const keys = (Array.isArray(lenses) ? lenses : []).map(key => String(key || '').trim()).filter(Boolean);
    if (!keys.length) throw fail('invalid-agreement', 'a binding owners\' agreement names the lens members that decide it');
    const rule = {
        electorate: 'owners',
        binding: true,
        approvalConfig: approval.normalizeConfig({ schema: approval.CONFIG_SCHEMA, rights, policy: { type: 'unanimous' } }),
        lens: keys,
        ...(lensThreshold == null ? {} : { lensThreshold })
    };
    const issue = agreementRecord.lensRuleError(rule);
    if (issue) throw fail('invalid-agreement', issue);
    return rule;
}

/** The decision rule of a community vote, a poll in the index (never minted): nobody's decision binds the owners; no owner approval rule. */
export function communityRule(lens = []) {
    const keys = [...new Set((Array.isArray(lens) ? lens : [lens]).map(key => String(key || '').trim()).filter(Boolean))];
    return { electorate: 'community', binding: false, approvalConfig: null, lens: keys };
}

/** An ISO deadline `days` after `nowMs`, on a whole second (the agreement program stores unix seconds). */
export function deadlineAfterDays(nowMs, days) {
    if (!finite(nowMs)) throw new Error('deadlineAfterDays needs the current time in ms');
    if (!finite(days) || days <= 0) throw new Error('deadline days must be a positive number');
    return new Date(Math.floor((nowMs + days * 86_400_000) / 1000) * 1000).toISOString();
}

/**
 * The parcels the designs' server bindings take (binding.parcels[].parcelId), sorted and unique.
 * @param bindings design rows' `binding` objects (or the binding of POST /designs/binding)
 */
export function boundParcelIds(bindings) {
    const ids = new Set();
    for (const binding of bindings || []) {
        for (const hit of binding?.parcels || []) {
            if (hit?.parcelId !== undefined && hit?.parcelId !== null && String(hit.parcelId).trim()) ids.add(String(hit.parcelId).trim());
        }
    }
    return [...ids].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/**
 * Outputs of designs that form no pieces (a building on its parcel, a rule): every input parcel
 * stands as it is, role 'parcel', its hash taken over the parcel geometry as the parcel source serves it.
 * @param parcels [{ parcelId, geometry (GeoJSON Polygon | MultiPolygon or a Feature), areaM2 }]
 */
export function parcelOutputs(parcels) {
    return (parcels || []).map(parcel => {
        if (!parcel?.geometry) throw fail('invalid-agreement', `parcel ${parcel?.parcelId} has no geometry to commit its output to`);
        if (!finite(parcel.areaM2) || parcel.areaM2 < 0) throw fail('invalid-agreement', `parcel ${parcel.parcelId} needs its area`);
        const geometry = parcel.geometry.type === 'Feature' ? parcel.geometry.geometry : parcel.geometry;
        return {
            hash: agreementRecord.outputHash(geometry),
            areaM2: parcel.areaM2,
            fromParcelIds: [String(parcel.parcelId)],
            role: 'parcel',
            producedBy: null,
            geometry
        };
    });
}

/**
 * The agreement/v1 object and its CID, built through AgreementRecord.published so it is byte for byte
 * what the app publishes for the same agreement. Refuses (code 'invalid-agreement') what the
 * agreement dialog would refuse, and outputs produced by a design the agreement does not link.
 * @param {object} parts
 *   plan      { cid, content: plan/v1 } the exact existing named plan selected for this agreement
 *   designs   [{ cid, goal, title }] local projection used to validate output producers
 *   parcels   [{ parcelId, parcelSourceId?, areaM2 (number | null) }] the input parcels, each its owners' abstract party
 *   outputs   [{ hash, areaM2, fromParcelIds, role, producedBy (a linked design CID | null), geometry? }]
 *   rule      { electorate, binding, approvalConfig, lens, lensThreshold?, settlement } (ownersRule() for a binding owners' agreement, communityRule() for a poll)
 *   title, author, sponsor (the wallet that mints and funds it: a base58 Solana key or an EVM address; or null), city, createdAt (ISO | null),
 *   deadline (ISO | null), openGroundM2 (default 0), allocations (default: a piece on one input parcel goes to that parcel's party), money (settlement-derived),
 *   valuation ({ inputs: [{ parcelId, unitValueCents }], outputs: [{ output, unitValueCents }] } for settlement by value, else null)
 *   affected  [{ parcelId, effect, rights, note?, readings, loss?, considerationCents? }] neighbours who give a right and
 *             no land (owners' agreements); their cash lines and a compensation's consideration are derived
 * @returns {{ content: object, cid: string }}
 */
export function agreementObject({
    title = null, author = null, sponsor = null, city = null, createdAt = null,
    designs, plan, parcels, openGroundM2 = 0, outputs, allocations, money, valuation = null, affected = null, rule, deadline = null, consultation = null, funding = null, requireSponsor = true
} = {}) {
    if (!Array.isArray(designs) || !designs.length) throw fail('invalid-agreement', 'an agreement links at least one design');
    const designCids = new Set();
    for (const design of designs) {
        if (!cidApi.isCid(design?.cid)) throw fail('invalid-agreement', `every design is linked by its CID, got ${JSON.stringify(design?.cid)}`);
        designCids.add(design.cid);
    }
    for (const output of outputs || []) {
        if (output?.producedBy != null && !designCids.has(output.producedBy)) {
            throw fail('invalid-agreement', `output ${output.hash} is produced by ${output.producedBy}, a design the agreement does not link`);
        }
    }
    const record = {
        schema: agreementRecord.SCHEMA,
        id: LOCAL_ID,
        title,
        city,
        createdAt,
        updatedAt: null,
        author,
        sponsor,
        plan: agreementRecord.planReference(plan),
        // The local record names a design by a local id; here the CID is that id.
        designs: designs.map(design => ({ proposalId: design.cid, title: design.title ?? null, goal: design.goal ?? null, cid: design.cid })),
        inputs: {
            parcels: (parcels || []).map(parcel => ({
                parcelId: parcel.parcelId,
                areaM2: finite(parcel.areaM2) ? parcel.areaM2 : null,
                parcelAreaM2: finite(parcel.parcelAreaM2) ? parcel.parcelAreaM2 : null,
                // Named holders are refused by the record (AgreementRecord.normalize), never dropped.
                ...(Object.hasOwn(parcel, 'holders') ? { holders: parcel.holders } : {}),
                ...(parcel.parcelSourceId ? { parcelSourceId: parcel.parcelSourceId } : {})
            })),
            openGroundM2
        },
        outputs: (outputs || []).map(output => ({
            hash: output.hash,
            pieceId: output.hash,
            areaM2: output.areaM2,
            fromParcelIds: output.fromParcelIds,
            producedBy: output.producedBy ?? null,
            role: output.role,
            geometry: output.geometry ?? null
        })),
        allocations: allocations ?? (rule?.electorate === 'owners' ? agreementRecord.defaultAllocations({ parcels: parcels || [] }, outputs || []) : []),
        money,
        valuation,
        affected,
        rule,
        consultation,
        deadline,
        ...(funding ? { funding } : {})
    };
    let checked;
    try {
        const settled = agreementRecord.settle(record);
        Object.assign(record, settled);
        checked = agreementRecord.validate(record);
    } catch (error) {
        throw fail('invalid-agreement', error.message);
    }
    if (!checked.valid) {
        throw fail('invalid-agreement', `invalid ${AGREEMENT_SCHEMA}: ${checked.errors.map(error => `${error.section}: ${error.message}`).join('; ')}`, { errors: checked.errors });
    }
    const content = agreementRecord.published(record, cid => cid, { requireSponsor });
    return { content, cid: cidApi.cidOfObject(content), plan: record.plan };
}
