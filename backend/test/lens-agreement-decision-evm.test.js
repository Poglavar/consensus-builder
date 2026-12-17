// AgreementDecision-v1 on an EVM chain from the reference lens member (docs/blockchain-flows.md step 5.3):
// the EAS issuer (lens/evm-issuer.js) finding its attestation in the receipt, the member filing it beside
// its Solana attestations (lens/member.js, lens/store.js), and POST /lens/agreements/:cid/decision for an
// agreement sponsored by an EVM wallet (lens/server.js decideOnEvm) over a fake chain, then against the
// real EAS and Agreement contracts on a local anvil chain (skipped without anvil and the forge build,
// helpers/evm-anvil.js): the member's one attestation confirms the agreement and executes it.
import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { cidOfObject } from '../cid.js';
import { createEvmAgreementChain, evmAgreementKeyOf } from '../agreements/onchain-evm.js';
import { attestedUidOf, createEvmIssuer, createFakeEvmIssuer, EAS_ISSUER_ABI } from '../lens/evm-issuer.js';
import { createLensMember } from '../lens/member.js';
import { createDevnetRegistryIdentity } from '../lens/identity/devnet-registry.js';
import { createFakeIssuer } from '../lens/issuers.js';
import { createMemoryStore, createPgStore } from '../lens/store.js';
import { createLensPricing } from '../lens/pricing.js';
import { createLensMemberApp, OPERATOR_TOKEN_HEADER } from '../lens/server.js';
import { validateDecision } from '../oracle/lens-schemas.js';
import { serializeAgreementRow } from '../routes/agreements.js';
import { agreementRow } from './helpers/content-fixtures.js';
import { anvilSkipReason, startAgreementChain } from './helpers/evm-anvil.js';
import { MEMBER, NOW, PLAN_CID, agreement, agreementContent, approvalConfig, at, attesterFor, decision, evidenceFor, memberKeypair, wallets } from './helpers/approval-decisions.js';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');

const TOKEN = 'operator-secret';
const LENS_NOW = NOW + 30;
const clock = { nowSeconds: () => LENS_NOW };
const memberWallet = new ethers.Wallet(`0x${'5a'.repeat(32)}`);
const EVM_MEMBER = memberWallet.address;
const SPONSOR = ethers.getAddress(`0x${'a1'.repeat(20)}`);
const CONTRACT = ethers.getAddress(`0x${'e5'.repeat(20)}`);
const EAS = ethers.getAddress(`0x${'ea'.repeat(20)}`);
const SCHEMA = `0x${'5c'.repeat(32)}`;
const ZERO_HASH = `0x${'0'.repeat(64)}`;

// The owner deal with this member's EVM address as its lens, sponsored by an EVM wallet.
const content = (overrides = {}) => agreementContent({ sponsor: SPONSOR.toLowerCase(), deadline: at(7 * 86400),
    rule: { electorate: 'owners', binding: true, approvalConfig, lens: [EVM_MEMBER] }, ...overrides });
const CID = cidOfObject(content());
const KEY = evmAgreementKeyOf(CID, SPONSOR);
const onchain = (overrides = {}) => ({ chain: 'evm', chainId: '84532', contract: CONTRACT, account: KEY, sponsor: SPONSOR, lenses: [EVM_MEMBER],
    lensThreshold: 1, lensConfirmed: [], status: 'active', decision: 'pending', ...overrides });
const indexed = (body = content(), overrides = {}) => serializeAgreementRow(agreementRow(body, { onchain: onchain(), ...overrides }));
// Every owner approves, with rights facts the member signed with its EVM key.
async function unanimous(body = content(), cid = cidOfObject(body)) {
    const item = agreement({ agreementCid: cid, lens: body.rule.lens });
    const attester = attesterFor(memberKeypair, { evmWallet: memberWallet });
    const sign = async (who, ownerId, offset) => decision(who, ownerId, { item, offset, evidence: await evidenceFor(who, ownerId, item, attester) });
    return [await sign(wallets.a, 'owner-a', 1), await sign(wallets.b, 'owner-b', 2), await sign(wallets.c, 'owner-c', 3), await sign(wallets.d, 'owner-d', 4)];
}
// The Agreement record as the contract returns it, decoded.
const recordOf = (overrides = {}) => Evm.decodeRecord({
    sponsor: SPONSOR, payout: SPONSOR, deadline: NOW + 7 * 86400, createdAt: NOW, requiredWei: 0n, escrowWei: 0n, status: 0, decision: 0,
    openGround: false, lensThreshold: 1, lensConfirmed: 0, decisionAttestedAt: 0, decisionObservedAt: 0, decisionAttestation: ZERO_HASH,
    executedAt: 0, fundingToken: ethers.ZeroAddress, requiredFunding: 0n, contributed: 0n, fundingMet: false, fundingMetAt: 0,
    planCidHash: ZERO_HASH, cid: CID, lenses: [EVM_MEMBER], ...overrides
}, KEY);
const fakeChain = (account = recordOf(), { contract = CONTRACT, time = LENS_NOW } = {}) => ({
    chainId: '84532', name: 'Base Sepolia', contract,
    readAccount: vi.fn(async key => ({ address: key, slot: 77, account, problem: account ? null : 'missing' })),
    blockTime: vi.fn(async () => time)
});

function evmMember({ evmIssuer = createFakeEvmIssuer({ clock, address: EVM_MEMBER }), store = createMemoryStore(), solana = true } = {}) {
    return createLensMember({
        ...(solana ? { authority: MEMBER, issuer: createFakeIssuer({ authority: MEMBER, clock }) } : { evmOnly: true }),
        store, identity: createDevnetRegistryIdentity({ rows: [], clock, authority: MEMBER }), clock, dryRun: solana,
        evmAddress: EVM_MEMBER, evmIssuer
    });
}
function memberApp({ rows = [indexed()], receipts = [], chain = fakeChain(), member = evmMember() } = {}) {
    const index = { rows, receipts };
    const agreements = { load: vi.fn(async cid => index.rows.find(row => row.cid === cid) ?? null), decisions: vi.fn(async () => index.receipts) };
    const evmAgreementChain = vi.fn(chainId => {
        if (chainId !== '84532') throw Object.assign(new Error(`chain ${chainId} lists no Agreement contract`), { code: 'unsupported-chain' });
        return chain;
    });
    const app = createLensMemberApp({ member, pricing: createLensPricing({ dryRun: true }), operatorToken: TOKEN, agreements, evmAgreementChain, clock });
    return { app, member, index, agreements, evmAgreementChain };
}
const ask = (app, cid = CID) => request(app).post(`/lens/agreements/${cid}/decision`).set(OPERATOR_TOKEN_HEADER, TOKEN);

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe('the EAS issuer and the member\'s EVM decisions', () => {
    const easInterface = new ethers.Interface(EAS_ISSUER_ABI);
    const attested = (uid, { attester = EVM_MEMBER, schema = SCHEMA, address = EAS } = {}) => ({ address, ...easInterface.encodeEventLog('Attested', [SPONSOR, attester, uid, schema]) });

    it('takes the uid of the one Attested event EAS logged for the member on the schema', () => {
        const uid = `0x${'11'.repeat(32)}`;
        const receipt = logs => ({ hash: '0xabc', logs });
        expect(attestedUidOf(receipt([attested(uid, { address: CONTRACT }), attested(uid)]), { eas: EAS, attester: EVM_MEMBER, schema: SCHEMA })).toBe(uid);
        for (const logs of [[], [attested(uid, { attester: SPONSOR })], [attested(uid, { schema: ZERO_HASH })], [attested(uid, { address: CONTRACT })]]) {
            expect(() => attestedUidOf(receipt(logs), { eas: EAS, attester: EVM_MEMBER, schema: SCHEMA })).toThrow(/logged no Attested event/);
        }
        expect(() => attestedUidOf(receipt([attested(uid), attested(`0x${'22'.repeat(32)}`)]), { eas: EAS, attester: EVM_MEMBER, schema: SCHEMA })).toThrow(/2 Attested events/);
    });

    it('states the decision of an EVM sponsor in its checksummed spelling only', () => {
        const fields = { agreementCid: CID, sponsor: SPONSOR, decision: 'satisfied', evidenceRef: 'sha256:00', sourceObservedAt: NOW };
        expect(validateDecision(fields, { nowSeconds: LENS_NOW, chain: 'evm' })).toBe(fields);
        expect(() => validateDecision({ ...fields, sponsor: SPONSOR.toLowerCase() }, { nowSeconds: LENS_NOW, chain: 'evm' })).toThrow(/checksummed/);
        expect(() => validateDecision(fields, { nowSeconds: LENS_NOW })).toThrow(/base58/);
    });

    it('files an EVM decision under the address that signed it, and lists and counts both keys\' records', async () => {
        const member = evmMember();
        const fields = { agreementCid: CID, sponsor: SPONSOR, decision: 'satisfied', evidenceRef: 'sha256:00', sourceObservedAt: NOW };
        const record = await member.attestEvmDecision({ chainId: '84532', fields });
        expect(record).toMatchObject({ kind: 'decision', authority: EVM_MEMBER, credential: 'eip155:84532:dry-run', payload: fields, expiry: 0, reused: false });
        await member.attestDecision({ ...fields, sponsor: MEMBER, agreementCid: cidOfObject({ other: 1 }) });
        expect((await member.listAttestations({ kind: 'decision' })).map(row => row.authority).sort()).toEqual([EVM_MEMBER, MEMBER].sort());
        expect((await member.status()).counts).toMatchObject({ decision: 2, agreements: 2 });
        expect(await member.findDecision({ agreementCid: CID, sponsor: SPONSOR.toLowerCase() })).toMatchObject({ address: record.address });
        await expect(evmMember({ evmIssuer: null }).attestEvmDecision({ chainId: '84532', fields })).rejects.toMatchObject({ status: 503, code: 'evm_not_configured' });
        expect(() => evmMember({ evmIssuer: createFakeEvmIssuer({ clock, address: SPONSOR }) })).toThrow(/evmIssuer must attest as/);
    });

    it('asks Postgres for the records of either key', async () => {
        const pool = { query: vi.fn(async () => ({ rows: [{}] })) };
        await createPgStore(pool).list({ authority: [MEMBER, EVM_MEMBER], kind: 'decision' });
        await createPgStore(pool).counts({ authority: MEMBER });
        expect(pool.query.mock.calls[0][0]).toMatch(/authority = ANY\(\$1\)/);
        expect(pool.query.mock.calls[0][1][0]).toEqual([MEMBER, EVM_MEMBER]);
        expect(pool.query.mock.calls[1][1]).toEqual([[MEMBER]]);
    });
});

describe('POST /lens/agreements/:cid/decision for an agreement sponsored by an EVM wallet', () => {
    it('confirms it on its chain once every owner approved, judged on the record read now at the chain\'s time', async () => {
        const receipts = await unanimous();
        const issued = [];
        const fake = createFakeEvmIssuer({ clock, address: EVM_MEMBER });
        const evmIssuer = { ...fake, attestDecision: async request => { issued.push(request); return fake.attestDecision(request); } };
        const { app, evmAgreementChain } = memberApp({ receipts, member: evmMember({ evmIssuer, solana: false }) });
        const res = await ask(app);
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ kind: 'decision', authority: EVM_MEMBER, reused: false, counted: 4, tally: { passed: true },
            payload: { agreementCid: CID, sponsor: SPONSOR, decision: 'satisfied', sourceObservedAt: NOW + 4 } });
        expect(issued).toEqual([{ chainId: '84532', fields: res.body.payload }]);
        expect(evmAgreementChain).toHaveBeenCalledWith('84532');
        // Asked again, the member answers what it issued and sends nothing.
        const again = await ask(app);
        expect([again.status, again.body.reused, again.body.address]).toEqual([200, true, res.body.address]);
        expect(issued).toHaveLength(1);
    });

    it('refuses before attesting: unminted, no EVM key, another chain or contract, a record that is not the agreement, a member that confirmed, the rule unmet', async () => {
        const receipts = await unanimous();
        const cases = [
            [{ rows: [indexed(content(), { onchain: null })], receipts }, 409, 'agreement_not_minted'],
            [{ receipts, member: createLensMember({ authority: MEMBER, issuer: createFakeIssuer({ authority: MEMBER, clock }), store: createMemoryStore(),
                identity: createDevnetRegistryIdentity({ rows: [], clock, authority: MEMBER }), clock, dryRun: true }) }, 503, 'evm_not_configured'],
            [{ rows: [indexed(content(), { onchain: onchain({ chainId: '8453' }) })], receipts }, 409, 'unsupported_chain'],
            [{ receipts, chain: fakeChain(recordOf(), { contract: ethers.getAddress(`0x${'e6'.repeat(20)}`) }) }, 409, 'agreement_contract_retired'],
            [{ receipts, chain: fakeChain(null) }, 422, 'invalid_agreement_account'],
            [{ receipts, chain: fakeChain(recordOf({ sponsor: ethers.getAddress(`0x${'a2'.repeat(20)}`) })) }, 422, 'invalid_agreement_account'],
            [{ receipts, chain: fakeChain(recordOf({ lensThreshold: 2, lenses: [SPONSOR, EVM_MEMBER], lensConfirmed: 2 })) }, 409, 'member_confirmed'],
            // The chain records the decision already, though the index has yet to see it.
            [{ receipts, chain: fakeChain(recordOf({ decision: 1 })) }, 409, 'decision_recorded'],
            // The chain's clock is past the deadline, whatever the member's says.
            [{ receipts, chain: fakeChain(recordOf(), { time: NOW + 8 * 86400 }) }, 409, 'deadline_passed'],
            [{ receipts: receipts.slice(0, 3) }, 409, 'rule_not_met']
        ];
        for (const [options, status, code] of cases) {
            const res = await ask(memberApp(options).app);
            expect([res.status, res.body.error], code).toEqual([status, code]);
        }
    });

    it('issues no automatic decision for a crowdfunding agreement: the contract confirms its target', async () => {
        const funding = { ...content(), inputs: { parcels: [], openGroundM2: 0 }, outputs: [], allocations: [], money: { currency: 'EUR', lines: [] }, valuation: null, consultation: null,
            rule: { electorate: 'investors', binding: true, approvalConfig: null, settlement: null, lens: [EVM_MEMBER] },
            funding: { targetUsdcAtomic: '1000000', contract: { name: 'investors.txt', mediaType: 'text/plain', data: 'VGVybXM=' } } };
        const fundingCid = cidOfObject(funding);
        const { app, agreements } = memberApp({ rows: [indexed(funding, { cid: fundingCid })] });
        const res = await ask(app, fundingCid);
        expect([res.status, res.body.error]).toEqual([409, 'funding_checked_on_chain']);
        expect(res.body.message).toMatch(/contribution that reaches it/);
        expect(agreements.decisions).not.toHaveBeenCalled();
    });
});

describe.skipIf(anvilSkipReason)('the member confirms an agreement on the Agreement contract on anvil', () => {
    let chain;
    beforeAll(async () => { chain = await startAgreementChain({ portOffset: 17 }); }, 60_000);
    afterAll(() => { chain?.stop(); });

    it('its one EAS attestation is the confirmation that executes the agreement; asked again it answers as stored', async () => {
        const sponsor = ethers.getAddress(chain.accounts[1]);
        await chain.rpc('anvil_setBalance', [EVM_MEMBER, ethers.toQuantity(ethers.parseEther('1'))]);
        const body = content({ sponsor: sponsor.toLowerCase(), deadline: new Date((Math.floor(Date.now() / 1000) + 7 * 86400) * 1000).toISOString() });
        const cid = cidOfObject(body);
        const key = evmAgreementKeyOf(cid, sponsor);
        const agreements = new ethers.Contract(chain.addresses.Agreement, Evm.AGREEMENT_ABI, await chain.provider.getSigner(sponsor));
        await (await agreements.create(cid, PLAN_CID, [EVM_MEMBER], 1, Math.floor(Date.parse(body.deadline) / 1000), false, 0n, sponsor, ethers.ZeroAddress, 0n)).wait();
        const env = { EVM_RPC_URL_31337: chain.rpcUrl };
        const addressBook = { 31337: chain.addresses };
        const member = createLensMember({ evmOnly: true, store: createMemoryStore(), identity: createDevnetRegistryIdentity({ rows: [], clock, authority: MEMBER }),
            evmAddress: EVM_MEMBER, evmIssuer: createEvmIssuer({ wallet: memberWallet, env, addressBook }) });
        const row = indexed(body, { cid, onchain: onchain({ chainId: '31337', contract: chain.addresses.Agreement, account: key, sponsor }) });
        const index = { load: async asked => (asked === cid ? row : null), decisions: async () => unanimous(body, cid) };
        const app = createLensMemberApp({ member, pricing: createLensPricing({ dryRun: true }), operatorToken: TOKEN, agreements: index,
            evmAgreementChain: chainId => createEvmAgreementChain({ chainId, env, addressBook }) });

        const res = await ask(app, cid);
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ authority: EVM_MEMBER, credential: `eip155:31337:${chain.addresses.EAS}`, schema: chain.addresses.AgreementDecisionSchema.toLowerCase(),
            payload: { agreementCid: cid, sponsor, decision: 'satisfied' } });
        const after = Evm.decodeRecord(await agreements.get(key), key);
        expect(after).toMatchObject({ statusCode: 1, decisionCode: 1, decisionAttestation: res.body.address, lensConfirmed: [EVM_MEMBER] });
        const eas = new ethers.Contract(chain.addresses.EAS, EAS_ISSUER_ABI, chain.provider);
        const stored = await eas.getAttestation(res.body.address);
        expect([stored.attester, stored.recipient, stored.revocable, Number(stored.time)]).toEqual([EVM_MEMBER, sponsor, false, Date.parse(res.body.issuedAt) / 1000]);
        const again = await ask(app, cid);
        expect([again.status, again.body.reused, again.body.address]).toEqual([200, true, res.body.address]);
    }, 60_000);
});
