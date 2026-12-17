// Pure lens-model logic shared by the Solana lens picker, proposal Details, the agreement panel and the
// member console: base58 keys, directory normalisation, per-parcel coverage, challenge/response
// handling and the member's answer to an agreement decision. No DOM, no network; exposed as
// window.LensCore and via CommonJS.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.LensCore = api;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null), function () {
    const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const ALPHABET_INDEX = new Map([...ALPHABET].map((char, index) => [char, index]));
    const COVERAGE_KEYS = ['ownership', 'parcels', 'executed'];

    function base58Encode(bytes) {
        const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []);
        if (!input.length) return '';
        const digits = [0];
        for (const byte of input) {
            let carry = byte;
            for (let i = 0; i < digits.length; i++) {
                carry += digits[i] << 8;
                digits[i] = carry % 58;
                carry = (carry / 58) | 0;
            }
            while (carry > 0) {
                digits.push(carry % 58);
                carry = (carry / 58) | 0;
            }
        }
        let out = '';
        for (let i = 0; i < input.length && input[i] === 0; i++) out += '1';
        if (input.every(byte => byte === 0)) return out;
        for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]];
        return out;
    }

    // Returns null for anything that is not base58, never throws.
    function base58Decode(text) {
        if (typeof text !== 'string' || !text) return null;
        const bytes = [0];
        for (const char of text) {
            const value = ALPHABET_INDEX.get(char);
            if (value === undefined) return null;
            let carry = value;
            for (let i = 0; i < bytes.length; i++) {
                carry += bytes[i] * 58;
                bytes[i] = carry & 0xff;
                carry >>= 8;
            }
            while (carry > 0) {
                bytes.push(carry & 0xff);
                carry >>= 8;
            }
        }
        let leadingZeros = 0;
        while (leadingZeros < text.length && text[leadingZeros] === '1') leadingZeros++;
        const body = bytes.reverse();
        while (body.length && body[0] === 0) body.shift();
        return Uint8Array.from([...new Array(leadingZeros).fill(0), ...body]);
    }

    // A Solana public key: canonical base58 of exactly 32 bytes (on-curve or not; PDAs are keys too).
    function isBase58Pubkey(value) {
        if (typeof value !== 'string') return false;
        const text = value.trim();
        if (text.length < 32 || text.length > 44) return false;
        const bytes = base58Decode(text);
        return !!bytes && bytes.length === 32 && base58Encode(bytes) === text;
    }

    // An EVM address: 0x and 40 hex digits, in any letter case (the checksum is not judged here).
    function isEvmAddress(value) {
        return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value.trim());
    }

    // 'solana', 'evm' or null: the chain family an address belongs to. An agreement lives on its
    // sponsor's chain, and its sponsor and lens members are addresses of that one family.
    function keyFamily(value) {
        return isBase58Pubkey(value) ? 'solana' : isEvmAddress(value) ? 'evm' : null;
    }

    // A wallet an agreement may name: a Solana key or an EVM address.
    function isChainKey(value) {
        return keyFamily(value) !== null;
    }

    // Two addresses name one wallet: EVM addresses in any letter case, Solana keys exactly.
    function sameKey(a, b) {
        if (typeof a !== 'string' || typeof b !== 'string') return false;
        return isEvmAddress(a) && isEvmAddress(b) ? a.trim().toLowerCase() === b.trim().toLowerCase() : a.trim() === b.trim();
    }

    function shortKey(key) {
        const text = String(key || '');
        return text.length > 12 ? `${text.slice(0, 4)}…${text.slice(-4)}` : text;
    }

    function count(value) {
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
    }

    function cleanText(value) {
        return typeof value === 'string' && value.trim() ? value.trim() : null;
    }

    // Only absolute http(s) URLs; a trailing slash is dropped so paths can be appended.
    function normalizeServiceUrl(value) {
        const text = cleanText(value);
        if (!text) return null;
        let url;
        try {
            url = new URL(text);
        } catch (_) {
            return null;
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        return url.toString().replace(/\/+$/, '');
    }

    function normalizeMember(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const key = cleanText(raw.key);
        // The member's id: its Solana key, or the EVM address of a member that has only that.
        if (!key || !isChainKey(key)) return null;
        const coverage = raw.coverage && typeof raw.coverage === 'object' ? raw.coverage : {};
        const evm = isEvmAddress(key) ? key : cleanText(raw.addresses && typeof raw.addresses === 'object' ? raw.addresses.evm : null);
        return {
            key,
            // One identity, an address per chain family: its Solana key, and an EVM address only when the
            // member published (and proved) one. A member is available only where it has an address.
            addresses: { solana: isBase58Pubkey(key) ? key : null, evm: isEvmAddress(evm) ? evm : null },
            kind: cleanText(raw.kind),
            name: cleanText(raw.name),
            description: cleanText(raw.description),
            coverage: Object.fromEntries(COVERAGE_KEYS.map(name => [name, count(coverage[name])])),
            serviceUrl: normalizeServiceUrl(raw.serviceUrl ?? raw.service_url)
        };
    }

    // GET /lenses/members body -> members with valid keys, first occurrence of each key kept.
    function normalizeDirectory(body) {
        const list = body && Array.isArray(body.members) ? body.members : [];
        const seen = new Set();
        const members = [];
        for (const raw of list) {
            const member = normalizeMember(raw);
            if (!member || seen.has(member.key)) continue;
            seen.add(member.key);
            members.push(member);
        }
        return members;
    }

    // The member's address on a chain family ('solana' | 'evm'), or null when it has none there.
    function memberAddress(member, family) {
        const address = member && member.addresses ? member.addresses[family] : null;
        return address && keyFamily(address) === family ? address : null;
    }

    // The directory member that published `address` on any chain (or whose key it is), or null.
    function findMember(members, address) {
        return (members || []).find(member => member && (sameKey(member.key, address)
            || (member.addresses && Object.values(member.addresses).some(value => sameKey(value, address))))) || null;
    }

    function memberLabel(key, members) {
        const member = findMember(members, key);
        return (member && member.name) || shortKey(key);
    }

    // results: [{ memberKey, parcelUid, attestations: [...] | null }] where null means the member's
    // service could not be asked (no URL, error). Only unexpired ownership attestations the member
    // itself signed for that parcel count; nothing is inferred for a member that was not asked.
    function computeParcelCoverage(parcelIds, results, nowSeconds) {
        const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
        const byParcel = {};
        const byMember = {};
        (parcelIds || []).forEach(parcelUid => { byParcel[parcelUid] = { covered: [], unknown: [] }; });
        let available = false;
        for (const result of results || []) {
            if (!result || !byParcel[result.parcelUid]) continue;
            const stats = byMember[result.memberKey] || (byMember[result.memberKey] = { covered: 0, checked: 0, unknown: 0 });
            const slot = byParcel[result.parcelUid];
            if (!Array.isArray(result.attestations)) {
                stats.unknown += 1;
                if (!slot.unknown.includes(result.memberKey)) slot.unknown.push(result.memberKey);
                continue;
            }
            available = true;
            stats.checked += 1;
            const covers = result.attestations.some(att => att
                && (att.kind === undefined || att.kind === 'ownership')
                && att.parcelUid === result.parcelUid
                && (!att.authority || att.authority === result.memberKey)
                && !(typeof att.expiry === 'number' && att.expiry > 0 && att.expiry < now));
            if (covers && !slot.covered.includes(result.memberKey)) {
                slot.covered.push(result.memberKey);
                stats.covered += 1;
            }
        }
        return { byParcel, byMember, available };
    }

    function isParcelCoveredBy(coverage, parcelUid, keys) {
        const slot = coverage && coverage.byParcel ? coverage.byParcel[parcelUid] : null;
        if (!slot) return false;
        const wanted = new Set(keys || []);
        return slot.covered.some(key => wanted.has(key));
    }

    function filterParcelsByLens(parcelIds, coverage, keys, onlyCovered) {
        const ids = Array.isArray(parcelIds) ? parcelIds.slice() : [];
        if (!onlyCovered || !coverage || !coverage.available) return ids;
        return ids.filter(id => isParcelCoveredBy(coverage, id, keys));
    }

    // Best first: selected-parcel coverage when it was measured, then directory counts, then name.
    function sortMembersByCoverage(members, coverage) {
        const measured = coverage && coverage.byMember ? coverage.byMember : {};
        const score = member => (measured[member.key] && measured[member.key].checked ? measured[member.key].covered : -1);
        return (members || []).slice().sort((a, b) => (score(b) - score(a))
            || (b.coverage.ownership - a.coverage.ownership)
            || (b.coverage.parcels - a.coverage.parcels)
            || String(a.name || a.key).localeCompare(String(b.name || b.key)));
    }

    // Splits pasted text on whitespace/commas/semicolons into keys of `family` and rejected tokens.
    function parsePastedKeys(text, family = 'solana') {
        const tokens = String(text || '').split(/[\s,;]+/).map(token => token.trim()).filter(Boolean);
        const keys = [];
        const invalid = [];
        for (const token of tokens) {
            if (keyFamily(token) === family) {
                if (!keys.some(key => sameKey(key, token))) keys.push(token);
            } else {
                invalid.push(token);
            }
        }
        return { keys, invalid };
    }

    // The keys a mint on `family` ('solana' | 'evm') will send, from stored lens entries ({address,name}
    // or strings). Addresses of the other family and anything else are reported, never silently replaced.
    function validateLens(entries, family = 'solana') {
        const keys = [];
        const invalid = [];
        for (const entry of Array.isArray(entries) ? entries : []) {
            const address = typeof entry === 'string' ? entry : (entry && entry.address);
            const text = typeof address === 'string' ? address.trim() : '';
            if (!text) continue;
            if (keyFamily(text) === family) {
                if (!keys.some(key => sameKey(key, text))) keys.push(text);
            } else {
                invalid.push(text);
            }
        }
        if (!keys.length) return { ok: false, error: 'empty', keys, invalid };
        return { ok: true, error: null, keys, invalid };
    }

    // Before a wallet signs anything, the service's message must be the challenge it claims to be:
    // naming this wallet, this parcel, the returned nonce, the member key when known, and unexpired.
    function checkChallenge(response, { parcelUid, owner, memberKey = null, nowMs = Date.now() } = {}) {
        if (!response || typeof response !== 'object') return { ok: false, reason: 'malformed' };
        const { challenge, message, expiresAt } = response;
        if (typeof challenge !== 'string' || !challenge || typeof message !== 'string' || !message) {
            return { ok: false, reason: 'malformed' };
        }
        const lines = message.split('\n');
        if (!lines.some(line => line.includes(`Wallet ${owner} `))) return { ok: false, reason: 'wrong_wallet' };
        if (!lines.some(line => line.includes(`parcel ${parcelUid}.`))) return { ok: false, reason: 'wrong_parcel' };
        if (!lines.includes(`Challenge: ${challenge}`)) return { ok: false, reason: 'wrong_challenge' };
        if (memberKey && !lines[0].includes(memberKey)) return { ok: false, reason: 'wrong_member' };
        const expiry = Date.parse(expiresAt);
        if (!Number.isFinite(expiry)) return { ok: false, reason: 'malformed' };
        if (expiry <= nowMs) return { ok: false, reason: 'expired' };
        return { ok: true, reason: null, challenge, message, expiresAt };
    }

    function encodeMessage(message) {
        return new TextEncoder().encode(String(message));
    }

    // Wallets return a Uint8Array or { signature: Uint8Array }; the service takes base58.
    function signatureToBase58(result) {
        const raw = result && result.signature !== undefined ? result.signature : result;
        const bytes = raw instanceof Uint8Array ? raw : (Array.isArray(raw) ? Uint8Array.from(raw) : null);
        if (!bytes || bytes.length !== 64) throw new Error('wallet did not return a 64-byte signature');
        return base58Encode(bytes);
    }

    // HTTP outcome of a member-service call -> one of ok | payment_required | not_configured |
    // refused | error, with the service's own message.
    function classifyServiceResponse(status, body) {
        const message = body && typeof body === 'object'
            ? (cleanText(body.message) || cleanText(body.error))
            : null;
        const code = body && typeof body === 'object' ? cleanText(body.error) : null;
        if (status >= 200 && status < 300) return { kind: 'ok', status, code: null, message: null };
        if (status === 402) return { kind: 'payment_required', status, code, message };
        if (status === 503) return { kind: 'not_configured', status, code, message };
        if (status >= 400 && status < 500) return { kind: 'refused', status, code, message };
        return { kind: 'error', status, code, message };
    }

    // GET /lens/status pricing.ownership -> "0.01 USDC" style label, or null when unpriced/unknown.
    function describeOwnershipPrice(status) {
        const pricing = status && status.pricing && status.pricing.ownership;
        if (!pricing || pricing.enabled !== true) return null;
        const usdc = Number(pricing.priceUsdc);
        if (Number.isFinite(usdc) && usdc > 0) {
            // A price is shown exactly (USDC has six decimals), through the shared formatter where the
            // page loads it; lens.html and the unit tests run without js/format.js.
            const amount = typeof CbFormat !== 'undefined'
                ? CbFormat.formatMoney(usdc, 'USDC', { maxFractionDigits: 6, minFractionDigits: 2 })
                : `${usdc} USDC`;
            return `${amount}${pricing.network ? ` (${pricing.network})` : ''}`;
        }
        return cleanText(pricing.price);
    }

    function normalizeAttestations(body) {
        const list = body && Array.isArray(body.attestations) ? body.attestations : [];
        return list.filter(att => att && typeof att.address === 'string').map(att => ({
            address: att.address,
            kind: cleanText(att.kind),
            authority: cleanText(att.authority),
            parcelUid: cleanText(att.parcelUid),
            owner: cleanText(att.owner),
            accountHash: cleanText(att.accountHash),
            expiry: att.expiry != null && Number.isFinite(Number(att.expiry)) ? Number(att.expiry) : null,
            issuedAt: cleanText(att.issuedAt),
            payload: att.payload && typeof att.payload === 'object' ? att.payload : null,
            transactionSignature: cleanText(att.transactionSignature),
            credential: cleanText(att.credential),
            schema: cleanText(att.schema)
        }));
    }

    // Keep a shared/older feed safe to display: only records actually signed by the
    // selected authority are member records.  Address filtering is intentionally exact.
    function filterMemberAttestations(list, { memberKey = null, address = null } = {}) {
        return (Array.isArray(list) ? list : []).filter(att => att
            && (!memberKey || att.authority === memberKey)
            && (!address || att.address === address));
    }

    // The approval engine's tally a member returns with an agreement decision, issued or refused
    // (backend/lens/agreement-decision.js) -> what the console shows, or null without one. A count the
    // answer does not carry stays null, never 0.
    function describeDecisionTally(tally) {
        if (!tally || typeof tally !== 'object') return null;
        const whole = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
        const amount = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
        return {
            passed: tally.passed === true,
            ready: tally.ready === true,
            reason: cleanText(tally.reason),
            acceptedOwners: whole(tally.acceptedOwners),
            totalOwners: whole(tally.totalOwners),
            acceptedAreaM2: amount(tally.acceptedAreaM2),
            totalAreaM2: amount(tally.totalAreaM2)
        };
    }

    // A 200/201 answer of POST /lens/agreements/:cid/decision -> the AgreementDecision it reports, or
    // why it is not the decision of the agreement that was asked about.
    function readDecisionAnswer(body, agreementCid) {
        if (!body || typeof body !== 'object' || !cleanText(body.address)) return { ok: false, reason: 'malformed' };
        const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
        if (body.kind !== 'decision' || payload.agreementCid !== agreementCid) return { ok: false, reason: 'wrong_agreement' };
        return {
            ok: true,
            reason: null,
            address: cleanText(body.address),
            reused: body.reused === true,
            decision: cleanText(payload.decision),
            counted: Number.isSafeInteger(body.counted) && body.counted >= 0 ? body.counted : null,
            tally: describeDecisionTally(body.tally)
        };
    }

    return {
        COVERAGE_KEYS,
        base58Encode,
        base58Decode,
        isBase58Pubkey,
        isEvmAddress,
        keyFamily,
        isChainKey,
        sameKey,
        shortKey,
        normalizeServiceUrl,
        normalizeMember,
        memberAddress,
        findMember,
        normalizeDirectory,
        memberLabel,
        computeParcelCoverage,
        isParcelCoveredBy,
        filterParcelsByLens,
        sortMembersByCoverage,
        parsePastedKeys,
        validateLens,
        checkChallenge,
        encodeMessage,
        signatureToBase58,
        classifyServiceResponse,
        describeOwnershipPrice,
        normalizeAttestations,
        filterMemberAttestations,
        describeDecisionTally,
        readDecisionAnswer
    };
});
