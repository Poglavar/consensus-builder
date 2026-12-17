// Attester directory for the lens model: reads and writes consensus.lens_member. Informational only;
// no program reads it. A member lists itself through registerLensMember (oracle/lens-registration.js
// verifies it first). The coverage counts were derived from proposal_nft acceptance records, which M3
// removed with per-proposal consent (owner decisions are off-chain documents now); they are served as
// stored and nothing refreshes them. A member is one identity with an address per chain family:
// `key` is its id, its Solana address, or its checksummed EVM address for a member with no Solana key
// (no base58 key starts with 0x); `addresses` maps each family to the address it published there (null
// where it published none), and it is available only on the families it has an address for. An EVM
// address belongs to one member only (lens_member_evm_address_key).

import { createRequire } from 'node:module';

const { isEvmAddress: isEvmKey } = createRequire(import.meta.url)('../../frontend/js/lens-core.js');

const COVERAGE_KEYS = ['ownership', 'parcels', 'executed'];

function count(value) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function memberFromRow(row) {
    const coverage = row.coverage || {};
    return {
        key: row.key,
        addresses: { solana: isEvmKey(row.key) ? null : row.key, evm: row.evm_address ?? null },
        kind: row.kind ?? null,
        name: row.name ?? null,
        description: row.description ?? null,
        serviceUrl: row.service_url ?? null,
        registeredAt: row.registered_at ? new Date(row.registered_at).toISOString() : null,
        coverage: Object.fromEntries(COVERAGE_KEYS.map(key => [key, count(coverage[key])]))
    };
}

export async function listLensMembers(pool) {
    const { rows } = await pool.query(`
        SELECT key, evm_address, kind, name, description, service_url, registered_at, coverage
        FROM consensus.lens_member
        ORDER BY COALESCE((coverage->>'ownership')::bigint, 0) DESC, key
    `);
    return rows.map(memberFromRow);
}

// A verified self-registration: the member's own statement replaces its name, kind, description,
// service URL and EVM address (cleared when the newer registration publishes none). registered_at is the member's signed time, and only a newer one may replace it, so a
// replayed registration changes nothing. Returns null for such a replay.
export async function registerLensMember(pool, registration) {
    const { rows } = await pool.query(`
        INSERT INTO consensus.lens_member (key, kind, name, description, service_url, credential_name, registered_at, evm_address)
        VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), $8)
        ON CONFLICT (key) DO UPDATE SET
            kind = EXCLUDED.kind,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            service_url = EXCLUDED.service_url,
            credential_name = EXCLUDED.credential_name,
            registered_at = EXCLUDED.registered_at,
            evm_address = EXCLUDED.evm_address,
            updated_at = now()
        WHERE lens_member.registered_at IS NULL OR lens_member.registered_at < EXCLUDED.registered_at
        RETURNING key, evm_address, kind, name, description, service_url, registered_at, coverage
    `, [
        registration.key,
        registration.kind,
        registration.name,
        registration.description || null,
        registration.serviceUrl,
        registration.credentialName || null,
        registration.signedAt,
        registration.evmAddress || null
    ]);
    return rows[0] ? memberFromRow(rows[0]) : null;
}
