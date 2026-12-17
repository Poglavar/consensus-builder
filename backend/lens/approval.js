// Lens-member side of abstract agreement approval: compares an agreement's pinned parcel-rights
// snapshot (and any authority its rules require) with this member's own registry, then signs two
// separate facts with the member key the agreement's lens names (its Solana key, Ed25519, or its EVM
// address, EIP-191; a lens holds only its chain's addresses): "these rights are correct" and "this wallet, which proved
// control, may act for party X" (an owner, a leaseholder or an authority). The registry is read per
// request from a source: by default the member's devnet owner registry (consensus.lens_devnet_owner,
// through its identity adapter and database pool: each recorded wallet owns its parcel in equal shares
// and acts for itself), or a static lens-rights-registry/v1 file (--rights) with abstract parties,
// exact shares, areas, leases, public bodies and authorities.
// Members state facts; they never accept agreements. Statement formats: frontend/js/proposals/approval-proof.js.

import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { PublicKey } from '@solana/web3.js';
import { ethers } from 'ethers';
import { LensError, lensLog } from './errors.js';
import { verifyWalletSignature } from './identity/devnet-registry.js';

const require = createRequire(import.meta.url);
const approval = require('../../frontend/js/proposals/approval.js');
const proof = require('../../frontend/js/proposals/approval-proof.js');
const LensCore = require('../../frontend/js/lens-core.js');
const { isEvmAddress, sameKey } = LensCore;

export const REGISTRY_SCHEMA = 'lens-rights-registry/v1';
export const DEFAULT_VALIDITY_SECONDS = 7 * 24 * 3600;
export const CHALLENGE_TTL_SECONDS = 300;
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

const iso = seconds => new Date(seconds * 1000).toISOString();
const sha256 = value => `sha256:${createHash('sha256').update(approval.stableStringify(value), 'utf8').digest('hex')}`;

function isPubkey(value) {
    try {
        return typeof value === 'string' && new PublicKey(value).toBase58() === value;
    } catch {
        return false;
    }
}

// The member's registry: complete owner (and lease) lists with exact shares and areas per parcel,
// which holders are public bodies, which authorities are competent for which parcels, and which
// wallets may act for which abstract party (owner, leaseholder or authority). No names: parties are
// opaque, stable IDs.
export function normalizeRegistry(raw) {
    if (!raw || raw.schema !== REGISTRY_SCHEMA) throw new Error(`Expected a ${REGISTRY_SCHEMA} registry.`);
    if (!Array.isArray(raw.parcels) || !Array.isArray(raw.signers)) throw new Error('A rights registry needs parcels and signers arrays.');
    const rights = approval.normalizeRights({
        schema: approval.RIGHTS_SCHEMA_V2,
        source: { provider: 'lens-registry' },
        parcels: raw.parcels.map(parcel => ({
            parcelId: parcel?.parcelId, complete: true, areaM2: parcel?.areaM2 ?? null, owners: parcel?.owners,
            ...(parcel?.leases != null ? { leases: parcel.leases } : {})
        })),
        ...(raw.publicBodies != null ? { publicBodies: raw.publicBodies } : {})
    });
    const holders = new Set(rights.parcels.flatMap(parcel => [...parcel.owners, ...(parcel.leases || []).flatMap(lease => lease.holders)]
        .map(holder => holder.ownerId)));
    const parcelIds = new Set(rights.parcels.map(parcel => parcel.parcelId));
    const authorities = new Map();
    (raw.authorities || []).forEach((row, index) => {
        const id = row?.authorityId;
        if (typeof id !== 'string' || !id.trim() || holders.has(id) || authorities.has(id)) {
            throw new Error(`Authority ${index + 1} needs a unique id that is not a rights holder.`);
        }
        if (!Array.isArray(row.parcelIds) || !row.parcelIds.length || row.parcelIds.some(parcelId => !parcelIds.has(String(parcelId)))) {
            throw new Error(`Authority ${id} needs the registered parcels it is competent for.`);
        }
        authorities.set(id, new Set(row.parcelIds.map(String)));
    });
    const signers = new Map();
    raw.signers.forEach((row, index) => {
        if (!holders.has(row?.ownerId) && !authorities.has(row?.ownerId)) throw new Error(`Signer ${index + 1} names a party with no registered right or authority.`);
        if (!isPubkey(row.wallet)) throw new Error(`Signer ${index + 1} needs a base58 wallet public key.`);
        if (!signers.has(row.wallet)) signers.set(row.wallet, new Set());
        signers.get(row.wallet).add(row.ownerId);
    });
    return {
        parcels: new Map(rights.parcels.map(parcel => [parcel.parcelId, parcel])), publicBodies: new Set(rights.publicBodies || []),
        authorities, signers, owners: holders.size
    };
}

// A registry source: load(parcelIds) → the normalized registry (normalizeRegistry) covering at least
// those parcels, and status() → what /lens/status reports about it.

/** A static lens-rights-registry/v1 (--rights): the same registry for every request. */
export function fileRegistry(raw) {
    const registry = normalizeRegistry(raw);
    return {
        kind: 'file',
        async load() {
            return registry;
        },
        async status() {
            return { source: 'file', parcels: registry.parcels.size, owners: registry.owners, authorities: registry.authorities.size, signers: registry.signers.size };
        }
    };
}

/**
 * The member's devnet owner registry as a rights registry, read on every request through the identity
 * adapter's batch read (identity/devnet-registry.js ownerSets: consensus.lens_devnet_owner over the
 * member's pool, or its --owners rows): every parcel with recorded wallets is complete, has no area,
 * and is owned by those wallets in equal shares (1/<rows>); each wallet acts for itself. It names no
 * leases, public bodies or authorities. A parcel without rows is not in the registry.
 */
export function devnetOwnerRegistry(identity) {
    if (typeof identity?.ownerSets !== 'function') throw new Error('devnetOwnerRegistry: an identity adapter with ownerSets is required');
    return {
        kind: 'devnet-owners',
        async load(parcelIds) {
            const sets = await identity.ownerSets(parcelIds);
            const parcels = [];
            const wallets = new Set();
            for (const [parcelId, rows] of sets) {
                if (!rows.length) continue;
                parcels.push({ parcelId, areaM2: null, owners: rows.map(row => ({ ownerId: row.owner, share: `1/${rows.length}` })) });
                rows.forEach(row => wallets.add(row.owner));
            }
            return normalizeRegistry({ schema: REGISTRY_SCHEMA, parcels, signers: [...wallets].map(wallet => ({ ownerId: wallet, wallet })) });
        },
        async status() {
            return { source: 'devnet-owners', identity: identity.kind };
        }
    };
}

/**
 * @param {{ keypair?: import('@solana/web3.js').Keypair|null, evmWallet?: import('ethers').Wallet|null,
 *   registry: ReturnType<typeof fileRegistry> | ReturnType<typeof devnetOwnerRegistry>,
 *   clock: { nowSeconds(): number }, validitySeconds?: number, ttlSeconds?: number }} options
 * The member's keys: its Solana keypair, its EVM wallet, or both (one identity, an address per chain).
 * It signs each agreement's facts with the key whose address that agreement's lens names.
 */
export function createApprovalAttester({ keypair = null, evmWallet = null, registry, clock, validitySeconds = DEFAULT_VALIDITY_SECONDS, ttlSeconds = CHALLENGE_TTL_SECONDS }) {
    if (keypair && (!keypair.secretKey || keypair.secretKey.length !== 64)) throw new Error('createApprovalAttester: the Solana keypair is malformed');
    if (evmWallet && (typeof evmWallet.signingKey?.sign !== 'function' || !isEvmAddress(evmWallet.address))) throw new Error('createApprovalAttester: evmWallet must be an ethers wallet');
    if (!keypair && !evmWallet) throw new Error('createApprovalAttester: a Solana keypair or an EVM wallet is required');
    const evmAddress = evmWallet ? ethers.getAddress(evmWallet.address) : null;
    if (typeof registry?.load !== 'function' || typeof registry?.status !== 'function') {
        throw new Error('createApprovalAttester: a registry source (fileRegistry or devnetOwnerRegistry) is required');
    }
    const registrySource = registry;
    if (!clock) throw new Error('createApprovalAttester: clock is required');
    if (!(validitySeconds > 0)) throw new Error('createApprovalAttester: validitySeconds must be positive');
    const solanaKey = keypair ? keypair.publicKey.toBase58() : null;
    // The member's id: its Solana key, or its EVM address when it has no Solana key (lens-directory.js).
    const member = solanaKey ?? evmAddress;
    const privateKey = keypair ? createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(keypair.secretKey.subarray(0, 32))]), format: 'der', type: 'pkcs8'
    }) : null;
    const isOwnAddress = value => (solanaKey && sameKey(value, solanaKey)) || (evmAddress && sameKey(value, evmAddress));
    const challenges = new Map();

    // The agreement's own approval context, recomputed here, and the member's verdict on its rights
    // against the registry as it reads now. Only in-scope parcels (the agreement's input parcels and
    // the parcels of neighbours who waive a right) count; others in the snapshot do not. Returns the
    // registry it compared with.
    async function checkContext(body) {
        const input = { cadastreParcelIds: body?.cadastreParcelIds, ...(body?.waiverParcelIds != null ? { waiverParcelIds: body.waiverParcelIds } : {}),
            approvalConfig: body?.approvalConfig, lens: body?.lens };
        let content, contextHash, state;
        try {
            content = approval.contextContent(input);
            contextHash = approval.contextHash(input);
            state = approval.inspect(input);
        } catch (error) {
            throw new LensError(400, 'bad_request', error.message);
        }
        // An agreement names this member by its address on the agreement's chain: its Solana key, or its
        // EVM address (lens/member.js attests its decision with that key). The facts are signed by that
        // key and name that address, so they count only where the lens names it; a lens mixing chains is
        // no agreement's lens.
        const families = new Set(content.lens.map(entry => (isEvmAddress(entry) ? 'evm' : 'solana')));
        if (families.size > 1) throw new LensError(409, 'mixed_lens', 'the agreement\'s lens mixes Solana keys and EVM addresses; a lens names only its agreement\'s chain');
        const named = content.lens.find(entry => isOwnAddress(entry));
        if (!named) {
            throw new LensError(409, 'not_in_lens', 'this lens member is not in the agreement\'s lens, so its attestations would not count');
        }
        const signer = named;
        if (!state.ready) throw new LensError(422, 'rights_incomplete', `the approval context cannot be attested: ${state.reason}`);
        // A waiving neighbour's parcel is checked like an input: its owners are parties here.
        const registry = await registrySource.load([...content.cadastreParcelIds, ...(content.waiverParcelIds || [])]);
        for (const parcel of [...state.parcels, ...state.waiverParcels]) {
            const known = registry.parcels.get(parcel.parcelId);
            if (!known) throw new LensError(404, 'unknown_parcel', `parcel ${parcel.parcelId} is not in this member's registry`);
            if (approval.stableStringify(known.owners) !== approval.stableStringify(parcel.owners)) {
                throw new LensError(409, 'rights_mismatch', `parcel ${parcel.parcelId}: the owners or shares differ from this member's registry`);
            }
            if (approval.stableStringify(known.leases || []) !== approval.stableStringify(parcel.leases || [])) {
                throw new LensError(409, 'leases_mismatch', `parcel ${parcel.parcelId}: the leases, their holders or areas differ from this member's registry`);
            }
            if (known.areaM2 !== parcel.areaM2) {
                throw new LensError(409, 'area_mismatch', `parcel ${parcel.parcelId}: the declared area differs from this member's registry`);
            }
        }
        // Who counts as a public body decides who the "private" tests count, so it is attested too.
        const publicIds = new Set(state.publicIds);
        const misclassified = [...state.ownerIds, ...state.leaseholderIds].find(id => registry.publicBodies.has(id) !== publicIds.has(id));
        if (misclassified) throw new LensError(409, 'public_body_mismatch', `${misclassified}: whether this holder is a public body differs from this member's registry`);
        for (const id of state.authorityIds) {
            const scope = registry.authorities.get(id);
            if (!scope) throw new LensError(404, 'unknown_authority', `authority ${id} is not in this member's registry`);
            const outside = state.parcels.find(parcel => !scope.has(parcel.parcelId));
            if (outside) throw new LensError(409, 'authority_out_of_scope', `authority ${id} is not competent for parcel ${outside.parcelId} in this member's registry`);
        }
        return { content, contextHash, state, registry, signer };
    }

    // Signs a fact as `fields.member`: Ed25519 by the Solana key, or EIP-191 (personal_sign, 0x hex) by
    // the EVM key, whichever address it is.
    function signFact(fields) {
        const statement = proof.statementOf(fields);
        const message = proof.attestationMessage(statement);
        if (isEvmAddress(statement.member)) {
            return { ...statement, signature: evmWallet.signingKey.sign(ethers.hashMessage(message)).serialized };
        }
        const signature = sign(null, Buffer.from(message, 'utf8'), privateKey);
        return { ...statement, signature: LensCore.base58Encode(new Uint8Array(signature)) };
    }

    function validity() {
        const now = clock.nowSeconds();
        return { issuedAt: iso(now), expiresAt: iso(now + validitySeconds) };
    }

    function rightsFact(context) {
        const member = context.signer;
        return signFact({
            schema: proof.RIGHTS_SCHEMA, member, contextHash: context.contextHash,
            parcelIds: context.content.cadastreParcelIds,
            evidenceRef: sha256({ kind: 'lens-rights', member, contextHash: context.contextHash, parcels: context.state.parcels,
                ...(context.state.waiverParcels.length ? { waiverParcels: context.state.waiverParcels } : {}) }),
            ...validity()
        });
    }

    function prune(now) {
        for (const [nonce, entry] of challenges) if (entry.expiresAt < now) challenges.delete(nonce);
    }

    return {
        member,
        addresses: { solana: solanaKey, evm: evmAddress },

        async status() {
            return { enabled: true, ...(await registrySource.status()), validitySeconds };
        },

        // Anyone may ask whether a snapshot is right; the answer names no wallet.
        async attestRights(body) {
            const context = await checkContext(body);
            const fact = rightsFact(context);
            lensLog(`attested rights for approval context ${context.contextHash} (${context.state.parcels.length} parcel(s))`);
            return fact;
        },

        // `as`: the address the agreement's lens names this member by (its Solana key or its EVM address);
        // the challenge names it, and the facts are later signed as it. Its Solana key, else its EVM address, by default.
        issueChallenge({ wallet, contextHash, member: as = null }) {
            if (!isPubkey(wallet)) throw new LensError(400, 'bad_request', 'wallet must be a base58 public key');
            if (as !== null && as !== undefined && !isOwnAddress(as)) throw new LensError(400, 'not_this_member', `${as} is not an address of this lens member`);
            if (typeof contextHash !== 'string' || !contextHash.trim() || contextHash.length > 256) {
                throw new LensError(400, 'bad_request', 'contextHash is required');
            }
            const now = clock.nowSeconds();
            prune(now);
            if (challenges.size >= 4096) challenges.delete(challenges.keys().next().value);
            const challenge = randomBytes(24).toString('base64url');
            const expiresAt = now + ttlSeconds;
            const named = as || member;
            const message = proof.approvalChallengeMessage({ member: named, wallet, contextHash, challenge, expiresAt: iso(expiresAt) });
            challenges.set(challenge, { wallet, contextHash, member: named, message, expiresAt });
            return { challenge, message, expiresAt: iso(expiresAt) };
        },

        // The wallet proved control by signing the challenge; it learns only the owners it may act for.
        async attestAuthority({ wallet, challenge, signature, ...body }) {
            const now = clock.nowSeconds();
            prune(now);
            const entry = typeof challenge === 'string' ? challenges.get(challenge) : null;
            if (!entry) throw new LensError(401, 'challenge_unknown', 'challenge is unknown or expired; request a new one');
            if (entry.wallet !== wallet) throw new LensError(401, 'challenge_mismatch', 'challenge was issued for another wallet');
            if (!verifyWalletSignature({ owner: wallet, message: entry.message, signature })) {
                throw new LensError(401, 'bad_signature', 'signature does not verify for this wallet and challenge');
            }
            // Taken before the registry read, so two concurrent requests cannot both spend it; put back
            // when this one is refused, so the wallet may try again until it expires.
            challenges.delete(challenge);
            let context;
            let ownerIds;
            try {
                context = await checkContext(body);
                if (context.contextHash !== entry.contextHash) {
                    throw new LensError(409, 'context_mismatch', 'the challenge was issued for another approval context');
                }
                if (!sameKey(entry.member, context.signer)) {
                    throw new LensError(409, 'member_mismatch', `the challenge names ${entry.member}, but the agreement's lens names this member as ${context.signer}`);
                }
                // Any party of this context: an owner, a leaseholder or an authority the rules require.
                ownerIds = context.state.partyIds.filter(ownerId => context.registry.signers.get(wallet)?.has(ownerId));
                if (!ownerIds.length) {
                    throw new LensError(403, 'not_authorized', 'this wallet may not act for any party in this approval context');
                }
            } catch (error) {
                challenges.set(challenge, entry);
                throw error;
            }
            const rights = rightsFact(context);
            const member = context.signer;
            const authority = ownerIds.map(ownerId => signFact({
                schema: proof.AUTHORITY_SCHEMA, member, contextHash: context.contextHash, ownerId, actorId: wallet,
                evidenceRef: sha256({ kind: 'lens-authority', member, contextHash: context.contextHash, ownerId, wallet }),
                ...validity()
            }));
            lensLog(`attested ${ownerIds.length} owner authority(ies) for wallet ${wallet} in approval context ${context.contextHash}`);
            return { rights, authority };
        }
    };
}
