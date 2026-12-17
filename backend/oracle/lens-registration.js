// Lens member self-registration for the attester directory: a member signs a canonical message
// with its own key, and the directory lists it once the signature, its SAS credential and schemas on
// chain, and its own /lens/status all agree. Nobody approves a member; they only have to be real.
// A member is one identity with an address per chain family: `key`, its Solana address, signs the
// registration, and an EVM address it also publishes signs its own statement (EIP-191). A member with
// only an EVM key registers with that checksummed address as `key` (no base58 key starts with 0x, so
// the two id spaces cannot meet) and signs the same message with it (EIP-191); it has no SAS
// credential, and agreements can name it only on EVM.

import { createPrivateKey, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { PublicKey } from '@solana/web3.js';
import { getBase58Decoder } from '@solana/kit';
import { ethers } from 'ethers';
import { verifyWalletSignature } from '../lens/identity/devnet-registry.js';
import { LENS_MEMBER_KINDS } from '../lens/member.js';
import { createPublicSourceFetch, validatePublicSourceUrl } from '../parcels/public-source-fetch.js';
import { deriveLensSchemaPdas, SAS_PROGRAM_ID } from './lens-schemas.js';

const { isEvmAddress } = createRequire(import.meta.url)('../../frontend/js/lens-core.js');

export const LENS_REGISTRATION_TITLE = 'Urban Game Theory lens member registration v2';
export const LENS_EVM_ADDRESS_TITLE = 'Urban Game Theory lens member EVM address v1';
export const REGISTRATION_MAX_SKEW_SECONDS = 600;
const FIELDS = ['key', 'credentialName', 'kind', 'name', 'description', 'serviceUrl', 'evmAddress', 'signedAt'];
const CREDENTIAL_DISCRIMINATOR = 0;
const SCHEMA_DISCRIMINATOR = 1;
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export class RegistrationError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const refuse = (status, code, message) => { throw new RegistrationError(status, code, message); };

function text(value, name, { max, required = true }) {
    if (value === undefined || value === null || value === '') {
        if (required) refuse(400, 'bad_request', `${name} is required`);
        return '';
    }
    if (typeof value !== 'string') refuse(400, 'bad_request', `${name} must be a string`);
    if (/[\r\n]/.test(value)) refuse(400, 'bad_request', `${name} must be one line`);
    if (value.length > max) refuse(400, 'bad_request', `${name} is longer than ${max} characters`);
    return value;
}

// https only, so a listed member can be called from any browser; allowHttp is for local tests.
export function normalizeServiceUrl(value, { allowHttp = false } = {}) {
    let url;
    try {
        url = new URL(text(value, 'serviceUrl', { max: 200 }));
    } catch (error) {
        if (error instanceof RegistrationError) throw error;
        refuse(400, 'bad_request', 'serviceUrl must be an absolute URL');
    }
    if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) refuse(400, 'bad_request', 'serviceUrl must be https');
    if (url.username || url.password || url.search || url.hash) refuse(400, 'bad_request', 'serviceUrl must not carry credentials, a query or a fragment');
    if (!allowHttp) {
        const host = url.hostname.toLowerCase();
        if (host === 'localhost' || host.endsWith('.localhost')) {
            refuse(400, 'bad_request', 'serviceUrl must be a public https URL');
        }
        try {
            validatePublicSourceUrl(url.toString());
        } catch {
            refuse(400, 'bad_request', 'serviceUrl must be a public https URL on port 443');
        }
    }
    return url.toString().replace(/\/+$/, '');
}

// Whether a registration is an EVM-only member's: its key is an EVM address.
export const isEvmOnlyRegistration = registration => isEvmAddress(registration?.key);

export function normalizeRegistration(input = {}, options = {}) {
    let key;
    if (isEvmAddress(input.key)) {
        // An EVM-only member: its checksummed address is its key, and its only address.
        key = ethers.getAddress(input.key);
        if (key !== input.key) refuse(400, 'bad_request', 'an EVM key must be checksummed (EIP-55)');
        if (input.evmAddress && input.evmAddress !== key) refuse(400, 'bad_request', 'an EVM-only member\'s evmAddress is its key');
        input = { ...input, evmAddress: key };
    } else {
        try {
            key = new PublicKey(input.key).toBase58();
        } catch {
            refuse(400, 'bad_request', 'key must be a base58 public key or a checksummed EVM address');
        }
        if (key !== input.key) refuse(400, 'bad_request', 'key must be a base58 public key or a checksummed EVM address');
    }
    const kind = text(input.kind, 'kind', { max: 32 });
    if (!LENS_MEMBER_KINDS.includes(kind)) refuse(400, 'bad_request', `kind must be one of ${LENS_MEMBER_KINDS.join(', ')}`);
    if (!Number.isSafeInteger(input.signedAt) || input.signedAt <= 0) refuse(400, 'bad_request', 'signedAt must be Unix seconds');
    const evmAddress = input.evmAddress === undefined || input.evmAddress === null || input.evmAddress === '' ? '' : input.evmAddress;
    if (evmAddress && !isEvmAddress(evmAddress)) refuse(400, 'bad_request', 'evmAddress must be an EVM address');
    let credentialName = '';
    if (!isEvmAddress(key)) credentialName = text(input.credentialName, 'credentialName', { max: 32 });
    else if (input.credentialName) refuse(400, 'bad_request', 'an EVM-only member has no SAS credential; leave credentialName empty');
    return {
        key,
        // A SAS credential exists only on Solana: an EVM-only member names none.
        credentialName,
        kind,
        name: text(input.name, 'name', { max: 64 }),
        description: text(input.description, 'description', { max: 280, required: false }),
        serviceUrl: normalizeServiceUrl(input.serviceUrl, options),
        // Checksummed, so the signed text and the stored address are one spelling.
        evmAddress: evmAddress ? ethers.getAddress(evmAddress) : '',
        signedAt: input.signedAt
    };
}

// The exact UTF-8 text the member's key signs: a title line, then one `field: value` line each.
export function registrationMessage(registration) {
    return [LENS_REGISTRATION_TITLE, ...FIELDS.map(field => `${field}: ${registration[field] ?? ''}`)].join('\n');
}

// The exact text the member's EVM key signs (EIP-191 personal_sign) to publish that address: it names
// the member's Solana key and the registration's signed time, so it proves this address for this
// member in this registration and nothing else.
export function evmAddressStatement({ key, evmAddress, signedAt }) {
    return [LENS_EVM_ADDRESS_TITLE, `member: ${key}`, `evmAddress: ${evmAddress}`, `signedAt: ${signedAt}`].join('\n');
}

// The member side: sign a registration with a web3.js Keypair (base58 signature) and, when the member
// holds an EVM key, its EVM address statement with that ethers wallet (`evmSignature`). Without a
// keypair, an EVM-only member signs the registration itself with the wallet (EIP-191, 0x hex).
export async function signRegistration(fields, keypair, { evmWallet = null } = {}) {
    if (!keypair) {
        if (!evmWallet) throw new Error('signRegistration: a Solana keypair or an EVM wallet is required');
        const registration = normalizeRegistration({ ...fields, credentialName: '', key: ethers.getAddress(evmWallet.address), evmAddress: '' }, { allowHttp: true });
        return { ...registration, signature: await evmWallet.signMessage(registrationMessage(registration)) };
    }
    const registration = normalizeRegistration({ ...fields, key: keypair.publicKey.toBase58(), evmAddress: evmWallet ? evmWallet.address : '' }, { allowHttp: true });
    const privateKey = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(keypair.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' });
    const signature = getBase58Decoder().decode(sign(null, Buffer.from(registrationMessage(registration), 'utf8'), privateKey));
    if (!evmWallet) return { ...registration, signature };
    return { ...registration, signature, evmSignature: await evmWallet.signMessage(evmAddressStatement(registration)) };
}

// The signer of an EIP-191 message, checksummed, or null; never throws.
function evmMessageSigner(message, signature) {
    if (typeof signature !== 'string' || !signature) return null;
    try {
        return ethers.verifyMessage(message, signature);
    } catch {
        return null;
    }
}

function credentialAuthority(data) {
    if (!data || data.length < 33 || data[0] !== CREDENTIAL_DISCRIMINATOR) return null;
    return new PublicKey(data.subarray(1, 33)).toBase58();
}

function schemaCredential(data) {
    if (!data || data.length < 33 || data[0] !== SCHEMA_DISCRIMINATOR) return null;
    return new PublicKey(data.subarray(1, 33)).toBase58();
}

// An owner-consent member must be able to issue ownership; every other kind issues agreement decisions.
export function requiredSchemaKinds(kind) {
    return kind === 'owner-consent' ? ['ownership'] : ['decision'];
}

/**
 * Verify a signed registration. `readAccounts(addresses)` returns [{ owner, data } | null] in order;
 * `fetchStatus(serviceUrl)` returns the member's GET /lens/status JSON.
 */
export async function verifyRegistration(input, { nowSeconds, readAccounts, fetchStatus, allowHttp = false }) {
    const registration = normalizeRegistration(input, { allowHttp });
    if (Math.abs(nowSeconds - registration.signedAt) > REGISTRATION_MAX_SKEW_SECONDS) {
        refuse(400, 'stale_registration', `signedAt must be within ${REGISTRATION_MAX_SKEW_SECONDS} s of now; sign a fresh registration`);
    }
    const evmOnly = isEvmOnlyRegistration(registration);
    const signed = evmOnly
        ? evmMessageSigner(registrationMessage(registration), input.signature) === registration.key
        : verifyWalletSignature({ owner: registration.key, message: registrationMessage(registration), signature: input.signature });
    if (!signed) refuse(401, 'bad_signature', 'signature does not verify for this key and registration');
    if (evmOnly) {
        await probeStatus(registration, { credential: null, fetchStatus });
        return { ...registration, credential: null };
    }
    if (registration.evmAddress && evmMessageSigner(evmAddressStatement(registration), input.evmSignature) !== registration.evmAddress) {
        refuse(401, 'bad_evm_signature', 'evmSignature is not the EVM address\'s EIP-191 signature of its statement (member, evmAddress, signedAt)');
    }

    const { credential, schemas } = deriveLensSchemaPdas({ authority: registration.key, credentialName: registration.credentialName });
    const needed = requiredSchemaKinds(registration.kind);
    const accounts = await readAccounts([credential, ...needed.map(kind => schemas[kind])]);
    const [credentialAccount, ...schemaAccounts] = accounts;
    if (credentialAccount?.owner !== SAS_PROGRAM_ID || credentialAuthority(credentialAccount.data) !== registration.key) {
        refuse(422, 'credential_missing', `SAS credential ${credential} ("${registration.credentialName}") under ${registration.key} does not exist on chain; run scripts/register-lens-schemas.mjs --live first`);
    }
    needed.forEach((kind, index) => {
        const account = schemaAccounts[index];
        if (account?.owner !== SAS_PROGRAM_ID || schemaCredential(account.data) !== credential) {
            refuse(422, 'schema_missing', `the ${kind} schema ${schemas[kind]} is not registered under credential ${credential}`);
        }
    });

    await probeStatus(registration, { credential, fetchStatus });
    return { ...registration, credential };
}

// The member's own /lens/status must name the same key, credential, kind and EVM address, and be live.
async function probeStatus(registration, { credential, fetchStatus }) {
    let status;
    try {
        status = await fetchStatus(registration.serviceUrl);
    } catch (error) {
        refuse(422, 'service_unreachable', `GET ${registration.serviceUrl}/lens/status failed: ${error.message}`);
    }
    const mismatch = [
        ['key', status?.key, registration.key],
        ['credential', status?.credential ?? null, credential],
        ['kind', status?.kind, registration.kind],
        // An EVM address is the same address in any letter case.
        ['evmAddress', String(status?.evmAddress || '').toLowerCase(), String(registration.evmAddress || '').toLowerCase()]
    ].find(([, actual, expected]) => actual !== expected);
    if (mismatch) refuse(422, 'service_mismatch', `${registration.serviceUrl}/lens/status reports ${mismatch[0]} ${mismatch[1] || 'nothing'}, expected ${mismatch[2] || 'nothing'}`);
    if (status.dryRun || status.ephemeralKey) refuse(422, 'service_mismatch', `${registration.serviceUrl} is a dry-run member; only live members are listed`);
}

async function readBoundedText(response, maxBytes) {
    const declared = response.headers?.get?.('content-length');
    if (declared !== null && declared !== undefined && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        throw new Error('status response too large');
    }
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let bytes = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                const buf = Buffer.from(value);
                bytes += buf.length;
                if (bytes > maxBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error('status response too large');
                }
                chunks.push(buf);
            }
        } finally {
            reader.releaseLock();
        }
        return Buffer.concat(chunks).toString('utf8');
    }
    const body = await response.text();
    if (Buffer.byteLength(body, 'utf8') > maxBytes) throw new Error('status response too large');
    return body;
}

// Server side probe: GET <serviceUrl>/lens/status, no redirects, 5 s, JSON only, small bodies.
// Production probes route through createPublicSourceFetch to block private IPs, DNS rebinding,
// redirects, and oversized streaming responses before buffering.
export async function fetchLensStatus(serviceUrl, {
    fetchImpl = null,
    lookupImpl,
    requestImpl,
    timeoutMs = 5000,
    maxBytes = 64 * 1024,
    allowHttp = false
} = {}) {
    const normalized = normalizeServiceUrl(serviceUrl, { allowHttp });
    const target = `${normalized}/lens/status`;
    const response = !allowHttp && !fetchImpl
        ? await createPublicSourceFetch({ lookupImpl, requestImpl, maxBytes, timeoutMs, maxRedirects: 0 })(target, {
            redirect: 'error',
            headers: { accept: 'application/json' }
        })
        : await (fetchImpl || fetch)(target, {
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
            headers: { accept: 'application/json' }
        });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await readBoundedText(response, maxBytes);
    return JSON.parse(body);
}

export function connectionAccountReader(connection) {
    return async addresses => {
        const infos = await connection.getMultipleAccountsInfo(addresses.map(address => new PublicKey(address)));
        return infos.map(info => info ? { owner: info.owner.toBase58(), data: Buffer.from(info.data) } : null);
    };
}

// The member side: sign a registration for this running member and POST it to a directory's
// headless path. Returns the listed member; throws with the directory's refusal otherwise.
export async function announceLensMember({ directoryUrl, publicUrl, keypair, evmWallet = null, status, name, description = '', nowSeconds, fetchImpl = fetch }) {
    const signed = await signRegistration({
        credentialName: status.credentialName,
        kind: status.kind,
        name,
        description,
        serviceUrl: publicUrl,
        signedAt: nowSeconds
    }, keypair, { evmWallet });
    const response = await fetchImpl(`${directoryUrl.replace(/\/+$/, '')}/agent/lenses/members`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(signed)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`directory refused (${response.status} ${body.error ?? ''}): ${body.message ?? 'no message'}`);
    return body.member;
}
