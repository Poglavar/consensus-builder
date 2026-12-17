// The agreement as a browser record (plan-design-agreement.md, M1 (b)): its canonical form, the
// content hash of an output piece, validation by dialog section, the per-party ledger (land, and
// land value when the agreement settles by value), the settlement issues every path refuses the
// same way (settlement terms, land values, the named scheme's distribution rules, the derived cash),
// and the subject and default rights snapshot the approval engine counts; and its published
// agreement/v1 object with that object's CID (M2). Parties are abstract: each input parcel is one
// party, its owner(s); real people live only in the rule's rights snapshot (agreement-persons.js).
// An affected parcel (a neighbour who gives a right and no land) is a party of the same kind: it
// is paid its consideration, and when it waives the right its owners must approve. A community
// vote carries compensated neighbours only, as terms of the vote rather than cash lines.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.AgreementRecord = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';
    const SCHEMA = 'agreement/v1';
    // The published object (M2) names the same schema; it is what the local record publishes as.
    const PUBLISHED_SCHEMA = 'agreement/v1';
    const OUTPUT_HASH_PREFIX = 'piece1-sha256:';
    const ROLES = ['plot', 'remainder', 'corridor', 'part', 'parcel'];
    const ELECTORATES = ['owners', 'community', 'investors'];
    const MAX_CONTRACT_BYTES = 256 * 1024;
    const MAX_U64 = (1n << 64n) - 1n;
    const BASIS_POINTS = 10000;
    // How differences between what a party puts in and gets back are settled: 'area' (a rate per m²
    // of land, after an allowed contribution), 'value' (land values per m², value shares) or 'none'.
    const METHODS = ['area', 'value', 'none'];
    const DEFAULT_SETTLEMENT = Object.freeze({ method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 });
    // Affected parcels: neighbours who give a right and no land (docs/vocabulary.md "Affected parcel").
    // A waiver is the neighbour giving the right, so their owners must approve; compensation is owed
    // without their consent. The rights a neighbour gives, a closed list ('other' needs a note).
    const AFFECTED_EFFECTS = ['waiver', 'compensation'];
    const AFFECTED_RIGHTS = ['daylight', 'sunlight', 'outlook', 'garden', 'privacy', 'other'];
    const MAX_COMPENSATION_METHOD = 500;
    // The Effects on neighbours readings a snapshot may name (planning/neighbour-effects.js KINDS) and
    // their grades (beyond a guide, below its level within its allowance, minor, a crossed first check).
    const READING_KINDS = ['garden', 'sunlight', 'sky', 'noSky', 'angle', 'splay', 'distance', 'boundary'];
    const READING_GRADES = ['fail', 'below', 'minor', 'screen'];
    // Compensation is a multiple of market-value loss, in basis points of it (1× when the rule sets
    // none), paired with the method for establishing that loss. Individual neighbours may omit a fixed
    // payment (governed by the multiple and method) or state a fixed amount directly (no multiplier).
    // A preset names a published figure; `verified: false` until its citation has been checked.
    // Strong Suburbs (checked against the text 2026-11-27): neighbours on other streets are eligible
    // where building rises over 30° from their plot's boundary (para. 54); the implementer's first
    // offer is 150% of the loss of market value (para. 55, p. 54); a RICS-nominated surveyor's second
    // assessment binds both (para. 56); its £2000 fee falls on the neighbour when it is at most the
    // offer, else on the implementer (para. 57). The figure did not change, so the version stays.
    const NEIGHBOUR_PRESETS = Object.freeze([Object.freeze({
        id: 'gb-strong-suburbs', version: '2026-11-27', multipleBasisPoints: 15000, verified: true,
        method: 'Proposer’s offer, or binding assessment of market-value loss by a RICS-nominated surveyor if disputed (paras 55–57).',
        source: Object.freeze({ name: 'Policy Exchange, Strong Suburbs (2021), paras 54–57 (p. 54): a first offer of 150% of the loss of market value to neighbours on other streets built over beyond 30° from their boundary; a RICS-nominated surveyor\'s second assessment binds both, its £2000 fee paid by the neighbour when it is at most the offer, else by the implementer',
            url: 'https://policyexchange.org.uk/wp-content/uploads/2022/10/Strong-Suburbs.pdf' })
    })]);
    const neighbourPreset = (id, version) => NEIGHBOUR_PRESETS.find(preset => preset.id === id && preset.version === version) || null;
    // The votes whose own source states the compensation of neighbours they build over, by ballot
    // rule or by the code the plan claims: Strong Suburbs' street vote and street code (paras 54–57),
    // and Create Mews' block vote and block code, whose para 34 (p. 60) entitles "neighbours not on
    // the block ... to compensation as per the provisions in Strong Suburbs, detailed proposal
    // clauses 54 et seq.", so the same 150%.
    const SOURCE_COMPENSATION = Object.freeze({ preset: 'gb-strong-suburbs',
        rules: ['gb-street-vote-strong-suburbs', 'gb-block-vote-create-mews'], codes: ['gb-strong-suburbs-street-code', 'gb-create-mews-block-code'] });
    /**
     * The compensation rule a community vote starts with when none is given: its source's preset when
     * its ballot rule or a code its plan claims states one, else null (1×). The author may change it.
     * @param voting the vote's consultation.voting, or null; planContent the plan/v1 content, or null
     * @returns {{ multipleBasisPoints, method, preset: { id, version } } | null}
     */
    function defaultNeighbourCompensation({ voting = null, planContent = null } = {}) {
        const stated = SOURCE_COMPENSATION.rules.includes(voting?.rule?.id)
            || (Array.isArray(planContent?.codes) && planContent.codes.some(code => SOURCE_COMPENSATION.codes.includes(code?.id)));
        const preset = stated ? NEIGHBOUR_PRESETS.filter(row => row.id === SOURCE_COMPENSATION.preset).at(-1) : null;
        return preset ? { multipleBasisPoints: preset.multipleBasisPoints, method: preset.method, preset: { id: preset.id, version: preset.version } } : null;
    }
    const regimes = () => root.ProposalApprovalRegimes
        || (typeof require === 'function' ? require('./proposals/approval-regimes.js') : null);

    // Every input parcel is one abstract party, "Owner(s) of parcel X". An agreement never names real
    // people: allocations and cash go to these parties, and a rights snapshot only derives what each
    // person holds of them (agreement-persons.js).
    const PARTY_PREFIX = 'parcel-owner:';
    const partyKey = parcelId => PARTY_PREFIX + String(parcelId);
    const parcelOfParty = key => (typeof key === 'string' && key.startsWith(PARTY_PREFIX) ? key.slice(PARTY_PREFIX.length) : null);
    const partyName = parcelId => `Owner(s) of parcel ${parcelId}`;
    // Money is counted in the agreement's city's currency (city-money.js: London GBP, Zagreb EUR).
    const cityMoney = () => root.CityMoney || (typeof require === 'function' ? require('./city-money.js') : null);
    const sha256 = () => root.__consentSha256
        || (typeof require === 'function' ? require('../vendor/noble-hashes-1.8.0/sha256.js') : null);
    const approval = () => root.ProposalApproval
        || (typeof require === 'function' ? require('./proposals/approval.js') : null);
    const deal = () => root.ReparcellizationDeal
        || (typeof require === 'function' ? require('./reparcellization-deal.js') : null);
    const planRecord = () => root.PlanRecord
        || (typeof require === 'function' ? require('./plan-record.js') : null);
    const cid = () => {
        const api = root.Cid || (typeof require === 'function' ? require('./cid.js') : null);
        if (!api) throw new Error('Cid (js/cid.js) is not loaded.');
        return api;
    };

    const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const clone = value => JSON.parse(JSON.stringify(value));
    const textOf = value => typeof value === 'string' && value.trim() ? value.trim() : null;
    // A party key as an allocation or money line names it; '' is kept for validate to report.
    const keyOf = value => typeof value === 'string' || finite(value) ? String(value).trim() : '';

    function fail(message, section = null) {
        const error = new Error(message);
        error.code = 'invalid-agreement';
        if (section) error.section = section;
        throw error;
    }

    // An id as the record keeps it: a trimmed string (cadastral ids may arrive as numbers).
    function idOf(value, what) {
        const id = keyOf(value);
        if (!id) fail(`${what} needs an id.`);
        return id;
    }

    // JSON with object keys sorted at every depth, so equal content always gives equal text.
    // Undefined keys are left out; a number that is not finite is refused rather than written as null.
    function stableStringify(value) {
        if (value === null || value === undefined) return 'null';
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Agreement numbers must be finite.');
        if (typeof value !== 'object') return JSON.stringify(value);
        if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
        return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
            .map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
    }

    // A piece's geometry as its hash sees it: type and coordinates, each rounded to 7 decimals
    // (about a centimetre). A Feature wrapper, bbox or properties never reach the hash.
    function canonicalGeometry(value) {
        const shape = value && value.type === 'Feature' ? value.geometry : value;
        if (!shape || (shape.type !== 'Polygon' && shape.type !== 'MultiPolygon')) {
            throw new Error('An agreement output needs Polygon or MultiPolygon geometry.');
        }
        const number = n => {
            if (!finite(n)) throw new Error('An agreement output has a coordinate that is not a finite number.');
            return Number(n.toFixed(7));
        };
        const position = point => {
            if (!Array.isArray(point) || point.length < 2) throw new Error('An agreement output has an invalid position.');
            return point.map(number);
        };
        const ring = points => {
            if (!Array.isArray(points) || points.length < 4) throw new Error('An agreement output has a ring of fewer than four positions.');
            return points.map(position);
        };
        const polygon = rings => {
            if (!Array.isArray(rings) || !rings.length) throw new Error('An agreement output has an empty polygon.');
            return rings.map(ring);
        };
        if (shape.type === 'Polygon') return { type: 'Polygon', coordinates: polygon(shape.coordinates) };
        if (!Array.isArray(shape.coordinates) || !shape.coordinates.length) throw new Error('An agreement output has an empty polygon.');
        return { type: 'MultiPolygon', coordinates: shape.coordinates.map(polygon) };
    }

    // The content hash an allocation names an output piece by.
    const isOutputHash = value => typeof value === 'string' && new RegExp(`^${OUTPUT_HASH_PREFIX}[0-9a-f]{64}$`).test(value);

    function outputHash(geometry) {
        return OUTPUT_HASH_PREFIX + sha256().sha256Hex(stableStringify(canonicalGeometry(geometry)));
    }

    // A local key, stable across edits; not a content hash.
    function newId() {
        const bytes = new Uint8Array(16);
        root.crypto.getRandomValues(bytes);
        return 'ag-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }

    function areaOf(value, what, nullable) {
        if (nullable && (value === undefined || value === null)) return null;
        if (!finite(value) || value < 0) fail(`${what} needs a finite area of at least 0${nullable ? ' or null' : ''}.`);
        return value;
    }

    function timestampOf(value, what) {
        if (value === undefined || value === null) return null;
        const ms = typeof value === 'string' ? Date.parse(value) : NaN;
        if (!Number.isFinite(ms)) fail(`${what} must be an ISO date.`);
        return new Date(ms).toISOString();
    }

    function designsOf(list) {
        if (!Array.isArray(list)) fail('The agreement needs its list of designs.');
        const seen = new Set();
        return list.map(design => {
            if (!isObject(design)) fail('A design entry is invalid.');
            const proposalId = idOf(design.proposalId, 'A design');
            if (seen.has(proposalId)) fail(`Design ${proposalId} is listed twice.`);
            seen.add(proposalId);
            return { proposalId, title: textOf(design.title), goal: textOf(design.goal), cid: textOf(design.cid) };
        });
    }

    function inputsOf(raw) {
        if (!isObject(raw) || !Array.isArray(raw.parcels)) fail('The agreement needs its input parcels.');
        const seen = new Set();
        const parcels = raw.parcels.map(parcel => {
            if (!isObject(parcel)) fail('An input parcel is invalid.');
            const parcelId = idOf(parcel.parcelId, 'An input parcel');
            if (seen.has(parcelId)) fail(`Input parcel ${parcelId} is listed twice.`);
            seen.add(parcelId);
            if (Object.hasOwn(parcel, 'holders')) {
                fail(`Input parcel ${parcelId} names holders. Agreement parties are abstract: the parcel is represented by ${partyKey(parcelId)}; put its owners in the rule's ownership rights.`);
            }
            // areaM2 is the land the designs take on the parcel; parcelAreaM2 the whole parcel, which a
            // scheme's percentages are measured against (schemeCheck, ledger entitlementM2). Without
            // it, the input counts as the whole parcel.
            return {
                parcelId,
                ...(parcel.parcelSourceId == null ? {} : { parcelSourceId: idOf(parcel.parcelSourceId, 'The parcel source') }),
                areaM2: areaOf(parcel.areaM2, `Input parcel ${parcelId}`, true),
                parcelAreaM2: areaOf(parcel.parcelAreaM2, `The whole of input parcel ${parcelId}`, true)
            };
        });
        return { parcels, openGroundM2: raw.openGroundM2 == null ? 0 : areaOf(raw.openGroundM2, 'The open ground') };
    }

    // The stored geometry is the canonical one, and the hash must be its hash: allocations name
    // outputs by hash, so two outputs with one geometry, or a hash that lies, make the record ambiguous.
    function outputsOf(list) {
        if (!Array.isArray(list)) fail('The agreement needs its outputs.');
        const seen = new Set();
        return list.map(output => {
            if (!isObject(output)) fail('An output is invalid.');
            const pieceId = idOf(output.pieceId, 'An output');
            // An agreement imported from its published object (M2) carries its outputs by hash
            // alone until the ground here re-derives them; such an output keeps geometry null.
            let geometry = null;
            let hash;
            if (output.geometry === null || output.geometry === undefined) {
                if (!isOutputHash(output.hash)) fail(`Output ${pieceId} has neither geometry nor a hash.`);
                hash = output.hash;
            } else {
                try { geometry = canonicalGeometry(output.geometry); } catch (error) { fail(`Output ${pieceId}: ${error.message}`); }
                hash = OUTPUT_HASH_PREFIX + sha256().sha256Hex(stableStringify(geometry));
                if (output.hash !== hash) fail(`Output ${pieceId} does not match its geometry.`);
            }
            if (seen.has(hash)) fail(`Output ${pieceId} has the geometry of another output.`);
            seen.add(hash);
            if (!Array.isArray(output.fromParcelIds)) fail(`Output ${pieceId} needs the parcels it stands on.`);
            if (!ROLES.includes(output.role)) fail(`Output ${pieceId} has an unknown role.`);
            return {
                hash,
                pieceId,
                areaM2: areaOf(output.areaM2, `Output ${pieceId}`),
                fromParcelIds: output.fromParcelIds.map(id => idOf(id, `A parcel under output ${pieceId}`)),
                producedBy: output.producedBy == null || output.producedBy === '' ? null : idOf(output.producedBy, `The design of output ${pieceId}`),
                role: output.role,
                geometry
            };
        });
    }

    // Every output has one explicit input party, proposer or public recipient. validate checks its membership.
    function allocationsOf(list) {
        if (list === undefined || list === null) return [];
        if (!Array.isArray(list)) fail('Allocations must be a list.');
        const seen = new Set();
        return list.map(line => {
            if (!isObject(line) || !isObject(line.to)) fail('An allocation line is invalid.');
            const output = typeof line.output === 'string' ? line.output.trim() : '';
            if (!output) fail('An allocation line names no output.');
            if (seen.has(output)) fail('An output has two allocation lines.');
            seen.add(output);
            const kind = line.to.kind;
            if (kind === 'public' || kind === 'proposer') return { output, to: { kind } };
            if (kind === 'party') return { output, to: { kind, ownerKey: keyOf(line.to.ownerKey) } };
            if (kind === 'joint' || kind === 'holders') fail('Choose one recipient for each output parcel. Split the parcel to allocate land to different persons.');
            return fail(`Unknown allocation kind ${String(kind)}.`);
        });
    }

    // A zero line is no line. Amounts and the currency are kept as given; validate reports them.
    function moneyOf(raw) {
        if (raw === undefined || raw === null) return { currency: null, lines: [] };
        if (!isObject(raw)) fail('Money must be an object.');
        if (raw.lines != null && !Array.isArray(raw.lines)) fail('Money lines must be a list.');
        const seen = new Set();
        const lines = (raw.lines || []).map(line => {
            if (!isObject(line)) fail('A money line is invalid.');
            const ownerKey = keyOf(line.ownerKey);
            if (seen.has(ownerKey)) fail(`Party ${ownerKey} has two money lines.`);
            seen.add(ownerKey);
            return { ownerKey, amountCents: line.amountCents };
        }).filter(line => line.amountCents !== 0);
        return { currency: raw.currency == null ? null : String(raw.currency).trim().toUpperCase(), lines };
    }

    // Land values for settlement by value: one unit value (whole cents per m²) per input parcel and
    // per output piece. Kept as given; validate reports a value that is not one, or one that is
    // missing. null when the agreement states none.
    function valuationOf(raw) {
        if (raw === undefined || raw === null) return null;
        if (!isObject(raw)) fail('Valuation must be an object.');
        const rows = (list, key, what) => {
            if (list === undefined || list === null) return [];
            if (!Array.isArray(list)) fail(`Valuation ${what}s must be a list.`);
            const seen = new Set();
            return list.map(row => {
                if (!isObject(row)) fail(`A ${what} valuation row is invalid.`);
                const id = keyOf(row[key]);
                if (!id) fail(`A ${what} valuation row names no ${key}.`);
                if (seen.has(id)) fail(`${what} ${id} has two unit values.`);
                seen.add(id);
                return { [key]: id, unitValueCents: row.unitValueCents };
            });
        };
        return { inputs: rows(raw.inputs, 'parcelId', 'input parcel'), outputs: rows(raw.outputs, 'output', 'output') };
    }

    // Affected parcels: [{ parcelId, effect, rights, note, readings, considerationCents }], in the
    // given order. Only an unusable shape throws (section 'neighbours'); kinds, amounts and the rest
    // are kept as given for affectedIssues to report. For compensation, null means governed by
    // rule.neighbourCompensation (multiple + valuation method); an integer is a fixed payment without
    // the multiplier applied. An agreement without any has [].
    function affectedOf(list) {
        if (list === undefined || list === null) return [];
        if (!Array.isArray(list)) fail('Affected parcels must be a list.', 'neighbours');
        const seen = new Set();
        return list.map(entry => {
            if (!isObject(entry)) fail('An affected parcel is invalid.', 'neighbours');
            const parcelId = keyOf(entry.parcelId);
            if (!parcelId) fail('An affected parcel needs an id.', 'neighbours');
            if (seen.has(parcelId)) fail(`Affected parcel ${parcelId} is listed twice.`, 'neighbours');
            seen.add(parcelId);
            if (!Array.isArray(entry.rights)) fail(`Affected parcel ${parcelId} needs the list of rights it gives.`, 'neighbours');
            if (entry.readings != null && !Array.isArray(entry.readings)) fail(`The readings of affected parcel ${parcelId} must be a list.`, 'neighbours');
            const rights = [...new Set(entry.rights.map(right => (typeof right === 'string' ? right.trim() : right)))]
                .sort((a, b) => compare(String(a), String(b)));
            const hasAmount = entry.considerationCents !== undefined && entry.considerationCents !== null;
            return {
                parcelId,
                effect: entry.effect,
                rights,
                note: textOf(entry.note),
                readings: (entry.readings || []).map(reading => (isObject(reading)
                    ? { kind: reading.kind, before: reading.before ?? null, after: reading.after ?? null, guide: reading.guide ?? null, grade: reading.grade ?? null }
                    : fail(`A reading of affected parcel ${parcelId} is invalid.`, 'neighbours'))),
                considerationCents: hasAmount ? entry.considerationCents : (entry.effect === 'compensation' ? null : 0)
            };
        });
    }

    // The multiple of market-value loss that compensation pays, in basis points (10000 = 1×, none set).
    function lossMultipleOf(rule) {
        const value = rule?.neighbourCompensation?.multipleBasisPoints;
        return value === undefined || value === null ? BASIS_POINTS : value;
    }
    // How market-value loss is established for rule-based compensation, or null when unstated.
    function compensationMethodOf(rule) {
        const terms = rule?.neighbourCompensation;
        if (!isObject(terms)) return null;
        return textOf(terms.method);
    }
    // What an affected parcel's party is paid as a fixed sum: whole cents when stated, else null
    // (compensation determined later under rule.neighbourCompensation).
    function considerationOf(entry) {
        return entry && entry.considerationCents !== null && entry.considerationCents !== undefined ? entry.considerationCents : null;
    }

    // A unit value as the ledger counts it: whole cents of at least 0, else null (unknown).
    const unitCents = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
    // The agreement's unit values by parcel id and by output hash; null without a valuation.
    function unitValues(agreement) {
        if (!agreement.valuation) return null;
        return {
            inputs: new Map(agreement.valuation.inputs.map(row => [row.parcelId, unitCents(row.unitValueCents)])),
            outputs: new Map(agreement.valuation.outputs.map(row => [row.output, unitCents(row.unitValueCents)]))
        };
    }

    function ruleOf(raw) {
        if (!isObject(raw)) fail('The agreement needs a decision rule.');
        return {
            electorate: typeof raw.electorate === 'string' ? raw.electorate.trim() : null,
            binding: raw.binding === true,
            approvalConfig: raw.approvalConfig == null ? null : clone(raw.approvalConfig),
            lens: raw.lens == null ? [] : clone(raw.lens),
            ...(raw.lensThreshold == null ? {} : { lensThreshold: raw.lensThreshold }),
            settlement: raw.electorate === 'owners' ? { ...(raw.settlement || DEFAULT_SETTLEMENT) } : null,
            // Absent unless stated, so agreements without neighbours keep their published bytes.
            ...(raw.neighbourCompensation == null ? {} : { neighbourCompensation: clone(raw.neighbourCompensation) })
        };
    }

    // The lens is a set of 0-8 distinct member keys, frozen when the agreement is minted, and
    // `lensThreshold` of them must confirm (1..members; absent means 1). Only a crowdfunding agreement,
    // whose contribution target the program checks itself, may name no lens.
    const MAX_LENSES = 8;
    const DEFAULT_KEY = '11111111111111111111111111111111';
    // How many members must confirm: the stored threshold, 1 when absent, 0 with no members.
    function lensThresholdOf(rule) {
        const members = Array.isArray(rule?.lens) ? rule.lens.length : 0;
        return members ? (rule.lensThreshold ?? 1) : 0;
    }

    // Members are any addresses the reader trusts. Only a crowdfunding round is always minted, so only
    // its members must be wallets here (Solana keys or EVM addresses, one family: crowdfundingError
    // ties it to the sponsor's chain); minting an owners' agreement refuses other keys itself
    // (agreement-client.js requireLensSet on Solana, the EVM agreement client on EVM).
    function lensRuleError(rule, translate = originalMessage) {
        const lensCore = root.LensCore || (typeof require === 'function' ? require('./lens-core.js') : null);
        const lens = rule?.lens;
        if (!Array.isArray(lens) || lens.length > MAX_LENSES) return translate('agreement.lens.errors.list', 'The lens is a list of up to 8 addresses.');
        if (lens.some(value => typeof value !== 'string' || !value || value !== value.trim())) {
            return translate('agreement.lens.errors.entry', 'Each lens member must be an address.');
        }
        if (rule.electorate === 'investors' && lens.some(value => value === DEFAULT_KEY || !lensCore?.isChainKey(value))) {
            return translate('agreement.lens.errors.key', 'Each lens member must be a Solana key or an EVM address.');
        }
        if (rule.electorate === 'investors' && new Set(lens.map(value => lensCore.keyFamily(value))).size > 1) {
            return translate('agreement.lens.errors.chain', 'All lens members must be on the same chain as the developer wallet: all Solana keys or all EVM addresses.');
        }
        // One wallet once: an EVM address in another letter case is the same member.
        const sameKey = lensCore?.sameKey || ((a, b) => a === b);
        if (lens.some((value, index) => lens.findIndex(other => sameKey(other, value)) !== index)) {
            return translate('agreement.lens.errors.duplicate', 'Each lens member can be listed once.');
        }
        const threshold = rule.lensThreshold;
        if (!lens.length) {
            if (threshold != null && threshold !== 0) return translate('agreement.lens.errors.noLensThreshold', 'An agreement without a lens has no confirmation threshold.');
        } else if (threshold != null && !(Number.isInteger(threshold) && threshold >= 1 && threshold <= lens.length)) {
            return translate('agreement.lens.errors.threshold', 'Choose how many lens members must confirm: from 1 to the number of members.');
        }
        return null;
    }

    // A target is committed as decimal atomic units, so it round-trips through JSON without
    // converting the token balance to a floating point number.
    function parseUsdc(input) {
        const text = String(input ?? '').trim().replace(',', '.');
        if (!/^\d{1,20}(\.\d{1,6})?$/.test(text)) return null;
        const [whole, fraction = ''] = text.split('.');
        const amount = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
        return amount > 0n && amount <= MAX_U64 ? amount : null;
    }

    function formatUsdc(atomic) {
        const amount = BigInt(atomic);
        const fraction = (amount % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
        return String(amount / 1000000n) + (fraction ? '.' + fraction : '');
    }

    const originalMessage = (_key, message) => message;

    function apartmentId(value) {
        return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
    }

    const unitLinks = () => root.BuildingUnitLinks || (typeof require === 'function' && require('./building-unit-links.js'));
    const apartmentLocator = value => unitLinks().apartmentLocator(value);
    const apartmentUnitLocator = value => unitLinks().apartmentUnitLocator(value);

    function apartmentDrawingError(file) {
        if (!isObject(file) || Object.keys(file).some(key => !['name', 'mediaType', 'data'].includes(key))
            || typeof file.name !== 'string' || !file.name.trim() || file.name !== file.name.trim()
            || file.name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(file.name)
            || file.mediaType !== 'application/pdf' || !/\.pdf$/i.test(file.name)
            || typeof file.data !== 'string' || !file.data || file.data.length > 4 * Math.ceil(MAX_CONTRACT_BYTES / 3)) return 'Attach a non-empty PDF drawing of up to 256 KiB.';
        try {
            const binary = atob(file.data);
            if (binary.length > MAX_CONTRACT_BYTES || btoa(binary) !== file.data || !binary.startsWith('%PDF-')) return 'The apartment drawing must contain valid PDF bytes.';
        } catch (_) { return 'The apartment drawing must contain the original PDF bytes in base64.'; }
        return null;
    }

    function apartmentsError(apartments, target) {
        if (apartments == null) return null;
        if (!isObject(apartments) || Object.keys(apartments).some(key => !['projectId', 'units'].includes(key))
            || !apartmentId(apartments.projectId) || !Array.isArray(apartments.units)
            || apartments.units.length < 1 || apartments.units.length > 8) return 'Apartment inventory needs a projectId and 1–8 units.';
        const ids = new Set(), locators = new Set(); let deposits = 0n;
        for (const unit of apartments.units) {
            if (!isObject(unit) || Object.keys(unit).some(key => !['unitId','label','xrayBuilding','unit','at','priceUsdcAtomic','depositUsdcAtomic','drawing','access'].includes(key))) return 'Each apartment unit has unsupported fields.';
            if (!apartmentId(unit.unitId) || ids.has(unit.unitId) || typeof unit.label !== 'string' || unit.label !== unit.label.trim() || !unit.label || unit.label.length > 160
                || !apartmentLocator(unit.xrayBuilding) || !apartmentUnitLocator(unit.unit) || !unitLinks().apartmentLocation(unit.at)
                || (unit.access != null && !['auto', 'point', 'corridor'].includes(unit.access))) return 'Each apartment needs a unique unit ID, label and valid X-ray location.';
            const positiveAtomic = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
            if (!positiveAtomic(unit.priceUsdcAtomic) || !positiveAtomic(unit.depositUsdcAtomic)) return 'Enter a positive apartment price and deposit in devnet USDC.';
            const price = BigInt(unit.priceUsdcAtomic), deposit = BigInt(unit.depositUsdcAtomic);
            if (price > MAX_U64 || deposit > MAX_U64 || deposit > price) return 'Each apartment deposit must not exceed its price.';
            const locator = `${unit.xrayBuilding}\u0000${unit.unit}`;
            if (locators.has(locator)) return 'Apartment units must have unique physical locators.';
            ids.add(unit.unitId); locators.add(locator); deposits += deposit;
            const drawingError = apartmentDrawingError(unit.drawing); if (drawingError) return drawingError;
        }
        if (target != null && deposits < BigInt(target)) return 'Apartment deposits must cover the funding target.';
        return null;
    }

    function fundingError(funding, translate = originalMessage) {
        const fileError = message => translate('agreement.funding.fileInvalid', message);
        if (!isObject(funding) || Object.keys(funding).some(key => !['targetUsdcAtomic', 'contract', 'apartments'].includes(key))
            || typeof funding.targetUsdcAtomic !== 'string' || !/^[1-9]\d{0,19}$/.test(funding.targetUsdcAtomic)
            || BigInt(funding.targetUsdcAtomic) > MAX_U64) return translate('agreement.funding.invalidTarget', 'Enter a positive funding target in test USDC.');
        const file = funding.contract;
        if (!isObject(file) || Object.keys(file).some(key => !['name', 'mediaType', 'data'].includes(key))
            || typeof file.name !== 'string' || !file.name.trim() || file.name !== file.name.trim()
            || file.name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(file.name)) return translate('agreement.funding.missingContract', 'Attach the investor contract with its file name.');
        if (!((file.mediaType === 'application/pdf' && /\.pdf$/i.test(file.name))
            || (file.mediaType === 'text/plain' && /\.txt$/i.test(file.name)))) return fileError('The investor contract must be a PDF or UTF-8 text file.');
        if (typeof file.data !== 'string' || !file.data || file.data.length > 4 * Math.ceil(MAX_CONTRACT_BYTES / 3)) {
            return fileError('Attach a non-empty investor contract of up to 256 KiB.');
        }
        try {
            const binary = atob(file.data);
            if (binary.length > MAX_CONTRACT_BYTES || btoa(binary) !== file.data) return fileError('Invalid investor contract encoding.');
            if (file.mediaType === 'application/pdf') {
                if (!binary.startsWith('%PDF-')) return fileError('The attached file has no PDF header.');
            } else {
                const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
                const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
                if (!text.trim() || text.includes('\0')) return fileError('Attach a non-empty UTF-8 text contract.');
            }
        } catch (_) { return fileError('The contract must contain the original file bytes in base64.'); }
        return apartmentsError(funding.apartments, funding.targetUsdcAtomic);
    }

    // Stable inventory identity and terms commitment used by apartment purchase flows.
    function apartmentUnitKey(projectId, unitId) {
        if (!apartmentId(projectId) || !apartmentId(unitId)) throw new Error('Apartment projectId and unitId must be lowercase ASCII slugs.');
        return sha256().sha256Hex(stableStringify(['apartment-unit/v1', projectId, unitId]));
    }
    function apartmentTermsHash(funding, unit) {
        if (!isObject(funding) || !isObject(funding.apartments) || !isObject(unit)) throw new Error('Apartment funding terms are required.');
        const projectId = funding.apartments.projectId;
        const error = apartmentsError({ projectId, units: [unit] }, null);
        if (error) throw new Error(error);
        return sha256().sha256Hex(stableStringify({ schema: SCHEMA, projectId, targetUsdcAtomic: funding.targetUsdcAtomic, contract: funding.contract, unit }));
    }

    // An agreement is minted on its sponsor's chain, so the wallets its lens names are that chain's.
    // Checked when publishing, and by AgreementSync before any part of the agreement leaves the device.
    function sponsorChainError(content, { translate = originalMessage } = {}) {
        const lensCore = root.LensCore || (typeof require === 'function' ? require('./lens-core.js') : null);
        const sponsorFamily = lensCore.keyFamily(textOf(content.sponsor));
        const lens = Array.isArray(content.rule?.lens) ? content.rule.lens : [];
        if (!sponsorFamily || !lens.some(value => { const family = lensCore.keyFamily(value); return family && family !== sponsorFamily; })) return null;
        return sponsorFamily === 'evm'
            ? translate('agreement.lens.errors.solanaLensEvmSponsor', 'The lens names Solana keys, but the sponsor is an Ethereum wallet: an agreement on Base names EVM addresses.')
            : translate('agreement.lens.errors.evmLensSolanaSponsor', 'The lens names EVM addresses, but the sponsor is a Solana wallet: an agreement on Solana names Solana keys.');
    }

    function crowdfundingError(content, { requireSponsor = false, translate = originalMessage } = {}) {
        const rule = content.rule;
        if (rule?.electorate !== 'investors') return content.funding == null ? null : 'Only a crowdfunding agreement has investment terms.';
        const lensCore = root.LensCore || (typeof require === 'function' ? require('./lens-core.js') : null);
        const key = value => typeof value === 'string' && value === value.trim() && value !== '11111111111111111111111111111111'
            && lensCore?.isChainKey(value);
        if (rule.binding !== true || rule.approvalConfig != null || rule.settlement != null) return 'Crowdfunding uses a binding funding target.';
        const lensIssue = lensRuleError(rule, translate);
        if (lensIssue) return lensIssue;
        // A lens member qualifies each apartment buyer (pledge program, any member's qualification).
        if (content.funding?.apartments != null && !rule.lens.length) {
            return translate('agreement.lens.errors.apartmentsNeedLens', 'An apartment round needs at least one lens member to qualify buyers.');
        }
        if ((requireSponsor || content.sponsor != null) && !key(content.sponsor)) return translate('agreement.funding.wallet', 'A crowdfunding agreement needs the developer’s wallet.');
        // The round lives on the sponsor's chain, so its lens does too; apartment rounds stay on Solana.
        if (content.sponsor != null) {
            const family = lensCore.keyFamily(content.sponsor);
            if (rule.lens.some(value => lensCore.keyFamily(value) !== family)) {
                return translate('agreement.lens.errors.chain', 'All lens members must be on the same chain as the developer wallet: all Solana keys or all EVM addresses.');
            }
            if (content.funding?.apartments != null && family !== 'solana') {
                return translate('agreement.funding.apartmentsSolana', 'Apartment rounds run on Solana: connect a Solana developer wallet.');
            }
        }
        if (typeof content.deadline !== 'string' || !Number.isFinite(Date.parse(content.deadline)) || Date.parse(content.deadline) % 1000 !== 0) return translate('agreement.errors.deadlineInvalid', 'Set a funding deadline to the nearest second.');
        if (!Array.isArray(content.inputs?.parcels) || content.inputs.parcels.length || content.inputs.openGroundM2 !== 0
            || !Array.isArray(content.outputs) || content.outputs.length || !Array.isArray(content.allocations) || content.allocations.length
            || !Array.isArray(content.money?.lines) || content.money.lines.length || !cityMoney().isFiat(content.money.currency)
            || content.valuation != null || content.consultation != null
            || (content.affected != null && !(Array.isArray(content.affected) && !content.affected.length))
            || content.rule?.neighbourCompensation != null) return 'A crowdfunding agreement funds the selected plan and carries no land settlement.';
        return fundingError(content.funding, translate);
    }

    const didWeb = () => root.CommunityDidWeb
        || (typeof require === 'function' ? require('./community/did-web.js') : null);

    function participationUrl(value) {
        const text = textOf(value);
        if (!text) return null;
        if (text.length > 2048) throw new TypeError('Participation URL is too long.');
        const url = new URL(text);
        if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Participation URL must use HTTPS without credentials.');
        return url.href;
    }

    // Invalid typed fields remain visible for section validation; valid fields are canonicalized.
    function consultationOf(raw, electorate) {
        if (electorate !== 'community') {
            if (raw != null) fail('Only a community agreement can have agreement participation metadata.');
            return null;
        }
        if (raw != null && !isObject(raw)) fail('Participation metadata must be an object.');
        if (raw && Object.keys(raw).some(key => !['organiser', 'participationUrl', 'voting'].includes(key))) fail('Participation metadata has unknown fields.');
        if (raw && ['organiser', 'participationUrl'].some(key => raw[key] != null && typeof raw[key] !== 'string')) fail('Participation fields must be text or null.');
        const result = { organiser: textOf(raw && raw.organiser), participationUrl: textOf(raw && raw.participationUrl) };
        if (raw?.voting != null) {
            const voting = root.CommunityVoting || (typeof require === 'function' ? require('./community/voting.js') : null);
            result.voting = voting.configuration(raw.voting);
        }
        if (result.organiser) { try { result.organiser = didWeb().normalizeDid(result.organiser); } catch (_) { /* validate reports it */ } }
        if (result.participationUrl) { try { result.participationUrl = participationUrl(result.participationUrl); } catch (_) { /* validate reports it */ } }
        return result;
    }

    // A readable deadline becomes ISO; an unreadable one is kept as typed for validate to report.
    function deadlineOf(value) {
        if (value === undefined || value === null || value === '') return null;
        const ms = typeof value === 'string' ? Date.parse(value) : NaN;
        return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
    }

    // The canonical record. Throws (code 'invalid-agreement') only when its shape is unusable:
    // wrong schema, missing ids, wrong types, duplicates that make a reference ambiguous, an output
    // hash that is not its geometry's. Everything the dialog can get wrong is left to validate.
    // Where the agreement went when it was proposed (M2): its CID, when, the index it was sent to and
    // the wallet that sponsors it (the published object's `sponsor`, null when proposed without one;
    // M3 mints at PDA(sponsor, cid), so only that wallet can mint it). Absent until then; a published
    // agreement is immutable, its CID is what decisions sign. `content`, when this device holds it, is
    // the exact published object, so a mint can pin it without our server (agreement-sync.js).
    function publishedOf(raw) {
        if (raw === undefined || raw === null) return null;
        if (!isObject(raw)) fail('published must be an object.');
        if (!cid().isCid(raw.cid)) fail('published.cid must be a CID.');
        const apiBase = textOf(raw.apiBase);
        if (!apiBase) fail('published.apiBase is required.');
        if (raw.content !== undefined && (!isObject(raw.content) || cid().cidOfObject(raw.content) !== raw.cid)) {
            fail('published.content does not match published.cid.');
        }
        return { cid: raw.cid, publishedAt: timestampOf(raw.publishedAt, 'published.publishedAt'), apiBase, sponsor: textOf(raw.sponsor),
            ...(raw.content === undefined ? {} : { content: raw.content }) };
    }

    // Where the agreement is minted (M3): the chain account the index mirrors, kept as given
    // ({ chain: 'solana', cluster, account, signature? } or { chain: 'evm', chainId, contract, account,
    // signature? }, agreement-sync.js recordOnchain). Absent
    // until minted; the chain is the truth, so the panel reads the account itself for its state.
    function onchainOf(raw) {
        if (raw === undefined || raw === null) return null;
        if (!isObject(raw)) fail('onchain must be an object.');
        return clone(raw);
    }

    // The plan owns membership. Local design references are an editing/replay projection;
    // publication commits only this verified immutable plan's CID.
    function planReference(value) {
        if (!isObject(value) || !cid().isCid(value.cid)) fail('Choose a plan for this agreement.');
        const error = planRecord().validate(value.content);
        if (error) fail(error);
        if (cid().cidOfObject(value.content) !== value.cid) fail('The plan does not match its content identifier.');
        return { cid: value.cid, content: clone(value.content) };
    }

    function matchesPlan(plan, designCids) {
        const members = plan?.content?.designCids;
        const unique = new Set(designCids);
        return Array.isArray(members) && unique.size === designCids.length
            && members.length === unique.size && members.every(value => unique.has(value));
    }

    function normalize(raw) {
        if (!isObject(raw) || raw.schema !== SCHEMA) fail(`Expected ${SCHEMA}.`);
        const rule = ruleOf(raw.rule);
        return {
            schema: SCHEMA,
            id: idOf(raw.id, 'The agreement'),
            title: textOf(raw.title),
            author: textOf(raw.author),
            sponsor: textOf(raw.sponsor),
            city: textOf(raw.city),
            createdAt: timestampOf(raw.createdAt, 'createdAt'),
            updatedAt: timestampOf(raw.updatedAt, 'updatedAt'),
            plan: raw.plan == null ? null : planReference(raw.plan),
            designs: designsOf(raw.designs),
            inputs: inputsOf(raw.inputs),
            outputs: outputsOf(raw.outputs),
            allocations: allocationsOf(raw.allocations),
            money: moneyOf(raw.money),
            valuation: valuationOf(raw.valuation),
            affected: affectedOf(raw.affected),
            rule,
            ...(raw.funding == null ? {} : { funding: clone(raw.funding) }),
            consultation: consultationOf(raw.consultation, rule.electorate),
            deadline: deadlineOf(raw.deadline),
            published: publishedOf(raw.published),
            onchain: onchainOf(raw.onchain)
        };
    }

    // The affected parcels whose owners waive a right: their approval is required (an owners'
    // agreement only; validate refuses them anywhere else).
    const waiverParcelIds = agreement => ((agreement && Array.isArray(agreement.affected)) ? agreement.affected : [])
        .filter(entry => entry && entry.effect === 'waiver').map(entry => String(entry.parcelId));

    // What the approval engine (proposals/approval.js inspect/tally) counts for this agreement: the
    // input parcels' owners by the rule's tests, and each waiving neighbour's owners besides.
    function approvalSubject(agreement) {
        const waivers = agreement?.rule?.electorate === 'owners' ? waiverParcelIds(agreement) : [];
        return {
            cadastreParcelIds: ((agreement && agreement.inputs && agreement.inputs.parcels) || []).map(parcel => String(parcel.parcelId)),
            ...(waivers.length ? { waiverParcelIds: waivers } : {}),
            approvalConfig: (agreement && agreement.rule && agreement.rule.approvalConfig) || null,
            lens: (agreement && agreement.rule && agreement.rule.lens) || []
        };
    }

    // The default rights snapshot as parcel-rights/v1: each input parcel's owners from the local owner
    // records (`ownerOf(parcelId)` → [{ ownerKey, share }], AgreementGround.localHolders), shares in
    // basis points with the last holder taking the remainder. A parcel nobody is recorded for keeps
    // its abstract party as its one owner and is incomplete. Affected parcels (`affected`, the
    // record's list) follow the inputs the same way, with no area: they give no land.
    function rightsFromInputs(inputs, ownerOf = () => [], affected = []) {
        const inputIds = new Set(((inputs && inputs.parcels) || []).map(parcel => String(parcel.parcelId)));
        const neighbourIds = new Set((Array.isArray(affected) ? affected : []).map(entry => keyOf(entry?.parcelId)).filter(id => id && !inputIds.has(id)));
        const neighbours = [...neighbourIds].map(parcelId => ({ parcelId, areaM2: null }));
        const parcels = [...((inputs && inputs.parcels) || []), ...neighbours].map(parcel => {
            const recorded = ownerOf(String(parcel.parcelId));
            const named = Array.isArray(recorded) && recorded.length > 0;
            const holders = named ? recorded : [{ ownerKey: partyKey(parcel.parcelId), share: 1 }];
            let given = 0;
            const owners = holders.map((holder, index) => {
                const points = index === holders.length - 1 ? BASIS_POINTS - given : Math.round(holder.share * BASIS_POINTS);
                given += points;
                return { ownerId: String(holder.ownerKey), share: `${points}/${BASIS_POINTS}` };
            });
            // Whole square metres: the rights file is read by people, and the engine's area tests
            // need no more than that; a sub-metre parcel still counts as one.
            const areaM2 = finite(parcel.areaM2) && parcel.areaM2 > 0 ? Math.max(1, Math.round(parcel.areaM2)) : null;
            return { parcelId: String(parcel.parcelId), complete: named, areaM2, owners };
        });
        return { schema: approval().RIGHTS_SCHEMA, source: { provider: 'local-owners' }, parcels };
    }

    // Only input-land parties (one per input parcel) may receive output parcels or balancing cash.
    function landParties(agreement) {
        return new Set(agreement.inputs.parcels.map(parcel => partyKey(parcel.parcelId)));
    }

    // A piece standing on one input parcel goes back to that parcel's party by default. A piece on
    // several parcels requires an explicit choice.
    function defaultAllocations(inputs, outputs) {
        const parcelIds = new Set((inputs?.parcels || []).map(parcel => String(parcel.parcelId)));
        return (outputs || []).flatMap(output => {
            const from = output.fromParcelIds?.length === 1 ? String(output.fromParcelIds[0]) : null;
            return from !== null && parcelIds.has(from) ? [{ output: output.hash, to: { kind: 'party', ownerKey: partyKey(from) } }] : [];
        });
    }

    // What each output is to the input parcels, in the record's order. An output no design produced
    // that stands on one input parcel and has that parcel's whole area is the parcel unchanged, named
    // by its id; every other output is a new parcel, numbered among the new ones.
    // → [{ hash, parcelId (unchanged) | null, unchanged, number (new) | null }]
    function outputParcels(inputs, outputs) {
        const parcels = new Map((inputs?.parcels || []).map(parcel => [String(parcel.parcelId), parcel]));
        let number = 0;
        return (outputs || []).map(output => {
            const from = output?.fromParcelIds?.length === 1 ? String(output.fromParcelIds[0]) : null;
            const parcel = from !== null ? parcels.get(from) : null;
            const whole = parcel ? (finite(parcel.parcelAreaM2) ? parcel.parcelAreaM2 : parcel.areaM2) : null;
            const unchanged = !!parcel && output.producedBy == null && finite(whole) && finite(output.areaM2)
                && Math.abs(output.areaM2 - whole) <= Math.max(0.01, whole * 1e-6);
            return unchanged ? { hash: output.hash, parcelId: from, unchanged: true, number: null }
                : { hash: output?.hash, parcelId: null, unchanged: false, number: ++number };
        });
    }

    function contributionLimit(rule) {
        const regime = rule?.approvalConfig?.regime;
        const template = regime ? regimes().get(regime.id, regime.version) : null;
        const cap = template?.allocation?.cap;
        return cap && template.allocation.basis !== 'value' ? Math.floor(cap.numerator / cap.denominator * BASIS_POINTS) : 0;
    }

    function landBalance(raw) {
        const inputs = raw.inputs.parcels;
        const known = inputs.every(parcel => finite(parcel.areaM2));
        const inputM2 = known ? inputs.reduce((sum, parcel) => sum + parcel.areaM2, raw.inputs.openGroundM2 || 0) : null;
        const outputM2 = raw.outputs.reduce((sum, output) => sum + output.areaM2, 0);
        return { inputM2, outputM2, balanced: known && Math.abs(inputM2 - outputM2) <= Math.max(0.01, inputM2 * 1e-6) };
    }

    // The rate and the contribution belong to settlement by area; by value and without cash both are 0.
    function settlementValid(rule) {
        const terms = rule.settlement;
        return !!terms && Object.keys(terms).every(key => ['method', 'rateCentsPerM2', 'contributionBasisPoints'].includes(key)) && METHODS.includes(terms.method)
            && Number.isSafeInteger(terms.rateCentsPerM2) && terms.rateCentsPerM2 >= 0
            && Number.isInteger(terms.contributionBasisPoints) && terms.contributionBasisPoints >= 0
            && terms.contributionBasisPoints <= contributionLimit(rule)
            && (terms.method === 'area' || terms.contributionBasisPoints === 0)
            && (terms.method !== 'value' || terms.rateCentsPerM2 === 0);
    }

    // The scheme a rule names (approval-regimes.js), or null for custom and unanimous rules.
    function schemeOf(rule) {
        const regime = rule?.approvalConfig?.regime;
        return regime ? regimes().get(regime.id, regime.version) : null;
    }

    // By value, the share of each owner's value gain the scheme settles in money (0 to 1).
    const valueGainOf = rule => regimes().valueGainRatio(schemeOf(rule));

    /**
     * The agreement's land distribution against a scheme's rules (approval-regimes.js checkAllocation):
     * the scheme its rule names, or `template` to try another one. null without a scheme.
     * @returns {{ template: object, check: { ok: boolean|null, rules: object[] } } | null}
     */
    function schemeCheck(raw, template) {
        const agreement = normalize(raw);
        const scheme = template === undefined ? schemeOf(agreement.rule) : template;
        if (!scheme) return null;
        const rows = ledger(agreement);
        // A scheme measures what each owner gives up against their whole parcels: the rest of a parcel
        // the agreement leaves out counts as land the owner keeps, and belongs to the pool.
        const owners = rows.parties.filter(party => !party.areaUnknown && party.contributedM2 > 0)
            .map(party => ({ ownerKey: party.ownerKey, contributedAreaM2: party.parcelM2, assignedAreaM2: party.assignedM2 + party.restM2 }));
        const inputM2 = landBalance(agreement).inputM2;
        const facts = {
            basis: agreement.rule.settlement?.method === 'value' ? 'value' : 'area',
            poolAreaM2: inputM2 === null ? null : rows.parties.reduce((sum, party) => sum + (party.restM2 || 0), inputM2), owners,
            partyCount: approval().participantTally(approvalSubject(agreement), [], scheme)?.total ?? null, proposerAreaM2: rows.proposerM2
        };
        return { template: scheme, check: regimes().checkAllocation(scheme, facts) };
    }

    // Cash is derived from each party's entitlement, in whole cents. The sponsor is the balancing
    // counterparty when public land is compensated; no editable per-person cash overrides exist.
    // By area: (the entitlement: land put in less the contribution − land received) × the rate.
    // By value: each party is entitled to the share of the distributed land's value that matches the
    // value it put in; it receives the entitlement minus the value it got, and pays the scheme's
    // share of its value gain (the entitlement minus the value it put in). Lines need every value.
    // Each affected parcel's party is paid its fixed consideration by the sponsor in an owners'
    // agreement, whatever the land settlement; compensation determined by method has no cash line.
    // A community vote moves no cash: its compensation terms stay on the vote record.
    function settle(raw) {
        const agreement = normalize(raw);
        const terms = agreement.rule.settlement;
        agreement.money.lines = [];
        if (agreement.rule.electorate !== 'owners') return agreement;
        const lines = landLines(agreement, terms);
        agreement.affected.forEach(entry => {
            if (isCents(entry.considerationCents) && entry.considerationCents > 0) {
                lines.push({ ownerKey: partyKey(entry.parcelId), amountCents: entry.considerationCents });
            }
        });
        agreement.money.lines = lines;
        return agreement;
    }
    // The land settlement's cash lines of an owners' agreement whose stored lines are cleared.
    function landLines(agreement, terms) {
        if (!['area', 'value'].includes(terms?.method)) return [];
        const rows = ledger(agreement);
        if (terms.method === 'area') {
            return rows.parties.filter(row => row.entitlementM2 !== null).map(row => ({
                ownerKey: row.ownerKey,
                amountCents: Math.round((row.entitlementM2 - row.assignedM2) * terms.rateCentsPerM2)
            })).filter(line => line.amountCents !== 0);
        }
        if (!rows.valued || !(rows.contributedValueCents > 0)) return [];
        const gain = valueGainOf(agreement.rule);
        return rows.parties.map(row => ({
            ownerKey: row.ownerKey,
            amountCents: Math.round((row.entitlementValueCents - row.assignedValueCents) - gain * (row.entitlementValueCents - row.contributedValueCents))
        })).filter(line => line.amountCents !== 0);
    }

    const percentText = ratio => `${Math.round(ratio * 1000) / 10}%`;
    const schemeName = template => template.text?.name || template.id;

    // A failing distribution rule of a scheme as a validation issue: which section of the dialog
    // fixes it, and what it says in the validator's own words.
    function schemeIssue(template, rule, ownerNames = new Map()) {
        const name = schemeName(template);
        const basis = value => (value === 'value' ? 'land value' : 'surface area');
        const extra = { rule, scheme: template.id, version: template.version };
        if (rule.kind === 'basis') return { code: 'scheme-basis', section: 'rule', message: `${name} distributes by ${basis(rule.required)}; this agreement settles by ${basis(rule.actual)}.`, ...extra };
        if (rule.kind === 'parties') return { code: 'scheme-parties', section: 'land', message: `The land has ${rule.actual} distinct owners; ${name} needs at least ${rule.required}.`, ...extra };
        if (rule.kind === 'proposer') return { code: 'scheme-proposer', section: 'allocation', message: `${name} is authority-led: land returns to its owners or goes to public use, so a proposer cannot acquire ${Math.round(rule.areaM2)} m².`, ...extra };
        const limit = percentText(rule.limit.numerator / rule.limit.denominator);
        if (rule.per === 'owner') {
            const ownerName = ownerNames.get(rule.worst.ownerKey) || rule.worst.ownerKey;
            return { code: 'scheme-cap', section: 'allocation', message: `${ownerName} gives up ${percentText(rule.worst.given)} of their land; ${name} allows at most ${limit}.`, ownerKey: rule.worst.ownerKey, ownerName, ...extra };
        }
        return { code: 'scheme-cap', section: 'allocation', message: rule.given === null
            ? `The pool area is unknown, so the ${limit} cap of ${name} cannot be checked.`
            : `${percentText(rule.given)} of the land is not returned to owners; ${name} allows at most ${limit}.`, ...extra };
    }

    const isCents = value => Number.isSafeInteger(value) && value >= 0;
    const isReadingNumber = value => value === null || finite(value);
    /**
     * The terms of the affected parcels (section 'neighbours'): each is no input parcel, names a known
     * effect and at least one known right ('other' with a note), carries well-formed readings, and
     * either states a whole non-negative consideration directly (required for waivers and for binding
     * owners' agreements) or leaves compensation null to be determined by rule.neighbourCompensation
     * (multiple + valuation method). The rule's multiple is positive, its method (when given) is plain
     * text, and when it names a preset its multiple matches the preset. A community vote takes
     * compensation only (paid without consent, so the vote's rule is unchanged) and never a plot of
     * the block or the street that votes, a street's corner plot aside: its owners are voters.
     * @returns {{ code, message, section, parcelId? }[]}
     */
    function affectedIssues(raw) {
        const agreement = normalize(raw);
        const issues = [];
        const add = (code, message, parcelId) => { issues.push({ code, message, section: 'neighbours', ...(parcelId ? { parcelId } : {}) }); };
        const terms = agreement.rule.neighbourCompensation;
        const electorate = agreement.rule.electorate;
        const compensates = electorate === 'owners' || electorate === 'community';
        if (terms != null) {
            if (!compensates) add('neighbour-multiple', 'Only an owners’ agreement or a community vote compensates neighbours.');
            else if (!isObject(terms) || Object.keys(terms).some(key => !['multipleBasisPoints', 'method', 'preset'].includes(key))
                || !(Number.isSafeInteger(terms.multipleBasisPoints) && terms.multipleBasisPoints > 0)) {
                add('neighbour-multiple', 'The multiple of a neighbour’s market-value loss must be a positive number of basis points (10000 is 1×).');
            } else {
                if (terms.method !== undefined && terms.method !== null
                    && (typeof terms.method !== 'string' || !terms.method.trim() || terms.method.trim().length > MAX_COMPENSATION_METHOD)) {
                    add('neighbour-method', `Describe the method for establishing market-value loss in plain text (up to ${MAX_COMPENSATION_METHOD} characters).`);
                }
                if (terms.preset != null) {
                    const preset = isObject(terms.preset) ? neighbourPreset(terms.preset.id, terms.preset.version) : null;
                    if (!preset) add('neighbour-multiple', 'The neighbour compensation names an unknown preset.');
                    else if (preset.multipleBasisPoints !== terms.multipleBasisPoints) add('neighbour-multiple', `${preset.id} (${preset.version}) sets a multiple of ${preset.multipleBasisPoints / BASIS_POINTS}×.`);
                }
            }
        }
        if (!agreement.affected.length) return issues;
        if (!compensates) {
            add('affected-electorate', 'Only an owners’ agreement or a community vote can carry affected neighbours.');
            return issues;
        }
        const inputIds = new Set(agreement.inputs.parcels.map(parcel => parcel.parcelId));
        const method = compensationMethodOf(agreement.rule);
        const vote = electorate === 'community';
        const bindingOwners = electorate === 'owners' && agreement.rule.binding === true;
        const voting = vote ? agreement.consultation?.voting : null;
        const blockIds = new Set(voting?.block?.parcelIds || []);
        // The voted street's plots vote (paras 51–52); its corner plots are also on another street
        // and may be compensated like a house not on the street (para 80.3).
        const corners = new Set((voting?.street?.corners || []).map(row => row.parcelId));
        const streetIds = new Set((voting?.street?.parcelIds || []).filter(id => !corners.has(id)));
        let needsMethod = false;
        agreement.affected.forEach(entry => {
            const id = entry.parcelId;
            if (inputIds.has(id)) add('affected-input', `Parcel ${id} is an input parcel: its owners are already parties and cannot also be an affected neighbour.`, id);
            if (blockIds.has(id)) add('affected-voter', `Parcel ${id} is in the block that votes: its owners are voters, not compensated neighbours.`, id);
            if (streetIds.has(id)) add('affected-voter', `Parcel ${id} is on the street that votes and not on a corner: its owners are voters, not compensated neighbours.`, id);
            if (vote && entry.effect === 'waiver') add('affected-vote-waiver', `A community vote cannot take a waiver from affected parcel ${id}: it compensates neighbours, which needs no consent.`, id);
            else if (!AFFECTED_EFFECTS.includes(entry.effect)) add('affected-effect', `Affected parcel ${id} must be a waiver or compensation.`, id);
            if (!entry.rights.length || entry.rights.some(right => !AFFECTED_RIGHTS.includes(right))) {
                add('affected-rights', `Affected parcel ${id} must give at least one right from: ${AFFECTED_RIGHTS.join(', ')}.`, id);
            } else if (entry.rights.includes('other') && !entry.note) add('affected-note', `Affected parcel ${id} gives another right: say which in its note.`, id);
            if (entry.readings.some(reading => !READING_KINDS.includes(reading.kind) || !READING_GRADES.includes(reading.grade)
                || ![reading.before, reading.after, reading.guide].every(isReadingNumber))) {
                add('affected-reading', `A reading of affected parcel ${id} names an unknown kind or grade, or a value that is not a number.`, id);
            }
            if (entry.effect === 'waiver') {
                if (!isCents(entry.considerationCents)) add('affected-amount', `The consideration of affected parcel ${id} must be whole cents of at least 0.`, id);
            } else if (entry.effect === 'compensation') {
                if (entry.considerationCents === null) {
                    if (bindingOwners) add('affected-amount-required', `A binding owners’ agreement needs a fixed compensation amount for affected parcel ${id}.`, id);
                    else if (!method) needsMethod = true;
                } else if (!isCents(entry.considerationCents)) {
                    add('affected-amount', `The compensation of affected parcel ${id} must be whole cents of at least 0, or empty to use the valuation method.`, id);
                }
            }
        });
        if (needsMethod) add('neighbour-method-required', 'State the method for establishing market-value loss in Rules, or enter a fixed compensation amount for each neighbour.');
        return issues;
    }

    /**
     * The compensation issues of an owners' agreement: its settlement terms, the land values that
     * settlement by value needs, the distribution rules of the scheme its rule names, and the cash
     * lines against the ones derived from all of that. The record, the HTTP index and MCP all judge
     * an agreement with this one list. Empty for a community agreement.
     * @returns {{ code, message, section, ... }[]}
     */
    function settlementIssues(raw) {
        const agreement = normalize(raw);
        const issues = [];
        const add = (section, code, message, extra) => { issues.push({ code, message, section, ...extra }); };
        if (agreement.rule.electorate !== 'owners') return issues;
        issues.push(...affectedIssues(agreement));
        if (!settlementValid(agreement.rule)) {
            add('rule', 'settlement-invalid', 'Set a valid compensation rate and a land contribution within the selected scheme’s limit.');
            return issues;
        }
        const { valuation } = agreement;
        let valuesReady = true;
        const before = issues.length;
        if (agreement.rule.settlement.method === 'value') {
            const values = unitValues(agreement);
            const rows = valuation ? [...valuation.inputs, ...valuation.outputs] : [];
            if (rows.some(row => unitCents(row.unitValueCents) === null)) add('money', 'valuation-invalid', 'A value per m² must be a whole number of cents of at least 0.');
            const missing = [...agreement.inputs.parcels.filter(parcel => !values?.inputs.has(parcel.parcelId)).map(parcel => parcel.parcelId),
                ...agreement.outputs.filter(output => !values?.outputs.has(output.hash)).map(output => output.pieceId)];
            if (missing.length) add('money', 'valuation-missing', `Settlement by value needs a value per m² for every input parcel and every output parcel; missing: ${missing.join(', ')}.`, { missing });
            if (valuation && (valuation.inputs.some(row => !agreement.inputs.parcels.some(parcel => parcel.parcelId === row.parcelId))
                || valuation.outputs.some(row => !agreement.outputs.some(output => output.hash === row.output)))) {
                add('money', 'valuation-unknown', 'A value per m² names a parcel or piece that is not in this agreement.');
            }
            valuesReady = issues.length === before;
            if (valuesReady && !(ledger(agreement).contributedValueCents > 0)) { add('money', 'valuation-zero', 'The input land needs a value above zero to settle by value.'); valuesReady = false; }
        } else if (valuation) {
            add('money', 'valuation-unused', 'Land values apply to settlement by value only; remove them or choose that compensation.');
        }
        const scheme = schemeCheck(agreement);
        if (scheme) {
            const ownerNames = new Map(agreement.inputs.parcels.map(parcel => [partyKey(parcel.parcelId), partyName(parcel.parcelId)]));
            scheme.check.rules.filter(rule => rule.ok === false).forEach(rule => issues.push(schemeIssue(scheme.template, rule, ownerNames)));
        }
        if (valuesReady) {
            const expected = settle(agreement).money.lines;
            const sorted = list => [...list].sort((a, b) => compare(a.ownerKey, b.ownerKey));
            if (expected.some(line => !Number.isSafeInteger(line.amountCents))
                || stableStringify(sorted(expected)) !== stableStringify(sorted(agreement.money.lines))) {
                add('money', 'money-unbalanced', 'Payments must match the compensation calculated from the rules and allocations.');
            }
        }
        return issues;
    }

    /**
     * Checks an agreement section by section. Throws like normalize for a malformed record.
     * @param options { designOf?(proposalId) → record | null, isApplied?(record) → boolean }: with
     *   both, every design must be present and applied (design-not-applied); without, that is skipped.
     * @returns {{ valid, errors: { code, message, section, proposalId?, output?, ownerKey? }[],
     *   warnings: { code, message, section, reason? }[] }}
     */
    function validate(raw, { designOf, isApplied, translate } = {}) {
        const agreement = normalize(raw);
        const errors = [];
        const warnings = [];
        const add = (list, section, code, message, extra) => { list.push({ code, message, section, ...extra }); };

        if (!agreement.designs.length) add(errors, 'designs', 'no-designs', 'Choose at least one design.');
        if (!agreement.plan) add(errors, 'designs', 'plan-required', 'Create a plan first, then select it for this agreement.');
        else if (!matchesPlan(agreement.plan, agreement.designs.map(design => design.cid))) {
            add(errors, 'designs', 'plan-membership', 'The designs differ from the selected plan. Save a plan revision first.');
        }
        const crowdfunding = agreement.rule.electorate === 'investors';
        if (!crowdfunding && typeof designOf === 'function' && typeof isApplied === 'function') {
            agreement.designs.forEach(design => {
                const found = designOf(design.proposalId);
                if (!found || !isApplied(found)) {
                    add(errors, 'designs', 'design-not-applied', `Design ${design.title || design.proposalId} is not applied on the map.`, { proposalId: design.proposalId });
                }
            });
        }

        const { parcels, openGroundM2 } = agreement.inputs;
        if (!crowdfunding && !parcels.length && !(openGroundM2 > 0)) add(errors, 'land', 'no-inputs', 'The designs take no land: apply them to the ground first.');
        if (openGroundM2 > 0) add(warnings, 'land', 'open-ground', `${Math.round(openGroundM2)} m² of the land is open ground, which no owner brings in.`);
        const balance = landBalance(agreement);
        if (!balance.balanced) add(errors, 'land', 'land-unbalanced', balance.inputM2 === null
            ? 'Measure all input parcels before saving the agreement.' : 'The input and output land areas do not balance.');

        const parties = landParties(agreement);
        const hashes = new Set(agreement.outputs.map(output => output.hash));
        if (agreement.rule.electorate === 'owners') {
            const allocated = new Set(agreement.allocations.map(line => line.output));
            agreement.outputs.filter(output => !allocated.has(output.hash)).forEach(output =>
                add(errors, 'allocation', 'allocation-required', 'Choose one recipient for every output parcel.', { output: output.hash }));
        }
        agreement.allocations.forEach(({ output, to }) => {
            if (!hashes.has(output)) {
                add(errors, 'allocation', 'allocation-unknown-output', 'An allocation names a piece that is not among the outputs.', { output });
            } else if (to.kind === 'party') {
                if (!parties.has(to.ownerKey)) add(errors, 'allocation', 'allocation-unknown-party', `${to.ownerKey || 'The recipient'} holds no land in this agreement.`, { output, ownerKey: to.ownerKey });
            }
        });

        const { currency, lines } = agreement.money;
        if (!cityMoney().isFiat(currency)) add(errors, 'money', 'money-currency', 'Money is counted in the currency of the agreement\'s city (an ISO 4217 code).');
        // Cash goes to input parties and to affected neighbours, who give a right and no land.
        const payees = new Set([...parties, ...agreement.affected.map(entry => partyKey(entry.parcelId))]);
        lines.forEach(line => {
            if (!payees.has(line.ownerKey)) add(errors, 'money', 'money-party-unknown', `${line.ownerKey || 'A cash line'} is neither an input parcel's party nor an affected neighbour in this agreement.`, { ownerKey: line.ownerKey });
            if (!Number.isSafeInteger(line.amountCents)) add(errors, 'money', 'money-amount-invalid', `The cash of ${line.ownerKey || 'a party'} is not a whole number of cents.`, { ownerKey: line.ownerKey });
        });

        const { electorate, binding, approvalConfig } = agreement.rule;
        const fundingIssue = crowdfundingError(raw, { translate });
        if (fundingIssue) add(errors, 'funding', 'funding-invalid', fundingIssue);
        const lensIssue = agreement.rule.electorate === 'investors' ? null : lensRuleError(agreement.rule, translate || originalMessage);
        if (lensIssue) add(errors, 'rule', 'rule-lens-invalid', lensIssue);
        if (!ELECTORATES.includes(electorate)) {
            add(errors, 'rule', 'rule-invalid', 'Choose who decides: the owners or the community.');
        } else if (electorate === 'community') {
            if (Array.isArray(raw.allocations) && raw.allocations.length) add(errors, 'allocation', 'community-allocations', 'A nonbinding agreement cannot allocate land.');
            if (raw.money && Array.isArray(raw.money.lines) && raw.money.lines.length) add(errors, 'money', 'community-money', 'A nonbinding agreement cannot include cash payments.');
            if (binding) add(errors, 'rule', 'rule-community-binding', 'A community vote cannot bind the owners.');
            if (approvalConfig !== null) add(errors, 'rule', 'rule-invalid', 'A community vote has no owner approval rule.');
            affectedIssues(agreement).forEach(issue => errors.push(issue));
        } else if (electorate === 'owners') {
            settlementIssues(agreement).forEach(issue => errors.push(issue));
            let state = null;
            try { state = approval().inspect(approvalSubject(agreement)); } catch (error) {
                if (!error || error.code !== 'invalid-proposal-approval') throw error;
                add(errors, 'rule', 'rule-invalid', error.message);
            }
            if (state && !state.ready) add(warnings, 'rule', 'rule-not-ready', `The owners' decision cannot be counted yet (${state.reason}).`, { reason: state.reason });
            // Owners decide through signed decisions that a lens member verifies (approval-providers):
            // without a lens nobody can be verified, so the agreement can never be decided.
            if (!Array.isArray(agreement.rule.lens) || !agreement.rule.lens.length) add(warnings, 'rule', 'rule-lens-missing', 'No lens member is named, so no owner decision can be verified.');
        }

        if (agreement.consultation) {
            const consultation = agreement.consultation;
            if (consultation.organiser) {
                try { didWeb().normalizeDid(consultation.organiser); } catch (_) {
                    add(errors, 'consultation', 'consultation-organiser', 'Enter an organiser website or a valid did:web identifier.');
                }
            }
            if (consultation.participationUrl) {
                try { participationUrl(consultation.participationUrl); } catch (_) {
                    add(errors, 'consultation', 'consultation-participation-url', 'Enter an HTTPS participation URL without credentials.');
                }
            }
            // A ballot rule that covers only eligible buildings (Living Tradition's mansards): the
            // recorded check must cover exactly the houses the plan raises, and find each eligible.
            const voting = consultation.voting;
            const rules = root.CommunityBallotRules || (typeof require === 'function' ? require('./community/ballot-rules.js') : null);
            // What the record still lacks for its rule: twenty households, the long residents, the block (Create Mews).
            const votingApi = root.CommunityVoting || (typeof require === 'function' ? require('./community/voting.js') : null);
            for (const issue of voting ? [...votingApi.ruleIssues(voting), ...votingApi.streetIssues(voting)] : []) {
                const message = {
                    'households-too-few': `This ballot rule needs at least ${issue.min} households; the voter list has ${issue.households}.`,
                    'long-residents-missing': `This ballot rule counts the residents registered at their address for at least ${issue.years} years: give their years at the address in the voter list.`,
                    'block-missing': 'This ballot rule is held on a block: name the block whose residents vote.',
                    'street-plots-missing': 'The voted street does not list the plots along it: untick it, or pick it again with Street here.',
                }[issue.code];
                add(errors, 'consultation', `voting-${issue.code}`, message, issue.code === 'households-too-few' ? { min: issue.min, households: issue.households } : issue.code === 'long-residents-missing' ? { years: issue.years } : undefined);
            }
            const required = voting?.rule ? rules.get(voting.rule.id, voting.rule.version)?.requires?.eligibility : null;
            if (required) {
                const E = root.BuildingEligibility || (typeof require === 'function' ? require('./planning/eligibility.js') : null);
                const set = E.get(required.id, required.version);
                const designs = typeof designOf === 'function' ? agreement.designs.map(design => designOf(design.proposalId)).filter(Boolean) : null;
                const houses = designs ? E.coveredHouses(set, designs) : (voting.eligibility?.houses || []);
                for (const issue of E.evidenceIssues(set, voting.eligibility || null, houses)) {
                    const blocked = (issue.houses || []).map(house => house.id || '?').join(', ');
                    const message = {
                        'eligibility-no-houses': 'The plan raises no existing building with a mansard, so this street vote has nothing to cover.',
                        'eligibility-missing': 'Check the covered houses\' eligibility before creating this street vote.',
                        'eligibility-stale': 'The plan covers other houses than the last eligibility check: check again.',
                        'eligibility-failed': `Not every covered house is known to be eligible: ${blocked}.`,
                    }[issue.code];
                    add(errors, 'consultation', `voting-${issue.code}`, message, issue.houses ? { houses: issue.houses.map(house => house.id) } : undefined);
                }
            }
            // A ballot rule held only on a plan that complies with a street code (Strong Suburbs para 2):
            // the plan claims the code, and the recorded check read this plan and street and found no
            // building that breaks the code or that it excludes. Unknown rules do not hold the vote back.
            const requiredCode = voting?.rule ? rules.get(voting.rule.id, voting.rule.version)?.requires?.streetCode : null;
            if (requiredCode && agreement.plan) {
                const E = root.BuildingEligibility || (typeof require === 'function' ? require('./planning/eligibility.js') : null);
                const set = E.get(requiredCode.id, requiredCode.version);
                for (const issue of E.codeIssues(set, voting.streetCode || null, { plan: agreement.plan, street: voting.street || null, block: voting.block || null })) {
                    const blocked = (issue.buildings || []).map(building => `${building.factId || `design ${building.design + 1}, building ${building.index + 1}`} `
                        + `(${building.verdict}: ${[...building.excluded, ...building.failing].map(id => `${set.tests.find(test => test.id === id).cite} ${id}`).join(', ')})`).join('; ');
                    const message = {
                        'street-code-unclaimed': `This ballot rule holds the vote only on a plan that claims the street code ${set.id}@${set.version}: add it to the plan's codes.`,
                        'street-code-missing': 'Check the plan against the street code before creating this street vote.',
                        'street-code-stale': 'The plan or the street changed since the last street code check: check again.',
                        'street-code-failed': `These buildings break the street code or are excluded by it: ${blocked}.`,
                    }[issue.code];
                    add(errors, 'consultation', `voting-${issue.code}`, message, { set: { id: set.id, version: set.version }, ...(issue.buildings ? { buildings: issue.buildings } : {}) });
                }
            }
        }

        const { deadline } = agreement;
        if (deadline !== null && !(typeof deadline === 'string' && Number.isFinite(Date.parse(deadline)))) {
            add(errors, 'details', 'deadline-invalid', 'The deadline is not a date.');
        }
        return { valid: !errors.length, errors, warnings };
    }

    /**
     * Per input party (one per input parcel): its parcel's land in the agreement (contributedM2), the
     * whole parcel (parcelM2) and the rest of it the agreement leaves to the owner (restM2), whole
     * output parcels assigned to it, entitlement and change, and cash (+ receives, − pays). Public and proposer land and the balancing sponsor
     * are separate. Cash that is not whole cents throws (code 'invalid-agreement').
     * With a valuation, also the land value each party put in and got (contributedValueCents,
     * assignedValueCents), its value entitlement (its share of the value of the land distributed to
     * parties and the proposer, by the value it put in) and the totals; `valued` says whether every
     * value needed for that is known, and the value fields are null where it is not.
     */
    function ledger(raw) {
        const agreement = normalize(raw);
        const values = unitValues(agreement);
        const parties = new Map();
        const party = (ownerKey, displayName) => {
            let entry = parties.get(ownerKey);
            if (!entry) {
                entry = { ownerKey, parcelId: parcelOfParty(ownerKey), displayName: '', contributedM2: 0, parcelM2: 0, assignedM2: 0, changeM2: 0, cashCents: 0, areaUnknown: false,
                    contributedValueCents: 0, assignedValueCents: 0, valueUnknown: !values };
                parties.set(ownerKey, entry);
            }
            if (!entry.displayName && displayName) entry.displayName = displayName;
            return entry;
        };
        agreement.inputs.parcels.forEach(parcel => {
            const entry = party(partyKey(parcel.parcelId), partyName(parcel.parcelId));
            if (parcel.areaM2 === null) entry.areaUnknown = true;
            else {
                entry.contributedM2 += parcel.areaM2;
                entry.parcelM2 += parcel.parcelAreaM2 === null ? parcel.areaM2 : Math.max(parcel.parcelAreaM2, parcel.areaM2);
            }
            const unit = values ? values.inputs.get(parcel.parcelId) : null;
            if (parcel.areaM2 === null || unit === null || unit === undefined) entry.valueUnknown = true;
            else entry.contributedValueCents += parcel.areaM2 * unit;
        });
        agreement.allocations.forEach(({ to }) => {
            if (to.kind === 'party') party(to.ownerKey);
        });
        const allocated = new Map(agreement.allocations.map(line => [line.output, line.to]));
        let publicM2 = 0, proposerM2 = 0, publicValueCents = 0, proposerValueCents = 0, outputValueUnknown = !values;
        agreement.outputs.forEach(output => {
            const to = allocated.get(output.hash);
            if (!to) return;
            const unit = values ? values.outputs.get(output.hash) : null;
            const value = unit === null || unit === undefined ? null : output.areaM2 * unit;
            if (value === null) outputValueUnknown = true;
            if (to.kind === 'public') { publicM2 += output.areaM2; publicValueCents += value || 0; }
            else if (to.kind === 'proposer') { proposerM2 += output.areaM2; proposerValueCents += value || 0; }
            else if (to.kind === 'party') {
                const entry = party(to.ownerKey);
                entry.assignedM2 += output.areaM2;
                if (value === null) entry.valueUnknown = true; else entry.assignedValueCents += value;
            }
        });
        // An affected neighbour's party puts in no land and receives only its consideration.
        const affectedKeys = new Set(agreement.affected.map(entry => partyKey(entry.parcelId)));
        agreement.money.lines.forEach(line => {
            if (!Number.isSafeInteger(line.amountCents)) fail(`The cash of ${line.ownerKey} is not a whole number of cents.`);
            const parcelId = parcelOfParty(line.ownerKey);
            party(line.ownerKey, affectedKeys.has(line.ownerKey) && parcelId !== null ? partyName(parcelId) : '').cashCents += line.amountCents;
        });
        const entries = Array.from(parties.values());
        const valued = !outputValueUnknown && entries.every(entry => !entry.valueUnknown);
        // The value the parties put in, and the value of the land that goes back to parties or to a
        // proposer (public land is outside the distribution): the entitlement shares the latter by the
        // former. Shares are taken on the exact sums and rounded once, so a party that keeps all its
        // land is entitled to exactly what it got; the sponsor line absorbs the odd cent of a split.
        const contributed = entries.reduce((sum, entry) => sum + entry.contributedValueCents, 0);
        const distributable = entries.reduce((sum, entry) => sum + entry.assignedValueCents, 0) + proposerValueCents;
        const contributedValueCents = valued ? Math.round(contributed) : null;
        const distributableValueCents = valued ? Math.round(distributable) : null;
        // The land contribution is a share of each owner's whole parcels, as a scheme measures it, taken
        // from the land the agreement covers: the rest of the parcels stays the owner's and is never
        // deducted from. With whole parcels in, the entitlement is that land less the share.
        const contribution = (agreement.rule.settlement?.contributionBasisPoints || 0) / BASIS_POINTS;
        const list = entries.map(entry => ({
            ...entry, displayName: entry.displayName || entry.ownerKey, changeM2: entry.assignedM2 - entry.contributedM2, affected: affectedKeys.has(entry.ownerKey),
            parcelM2: entry.areaUnknown ? null : entry.parcelM2,
            restM2: entry.areaUnknown ? null : Math.max(0, entry.parcelM2 - entry.contributedM2),
            entitlementM2: entry.areaUnknown ? null : entry.contributedM2 - Math.min(contribution * entry.parcelM2, entry.contributedM2),
            contributedValueCents: entry.valueUnknown ? null : Math.round(entry.contributedValueCents),
            assignedValueCents: entry.valueUnknown ? null : Math.round(entry.assignedValueCents),
            entitlementValueCents: valued && contributed > 0 ? Math.round(distributable * (entry.contributedValueCents / contributed)) : null
        })).sort((a, b) => compare(a.displayName.toLowerCase(), b.displayName.toLowerCase()) || compare(a.displayName, b.displayName) || compare(a.ownerKey, b.ownerKey));
        const money = deal().schedule({
            ledger: agreement.money.lines.map(line => ({
                ownerKey: line.ownerKey, cashCents: Math.max(0, line.amountCents), payCents: Math.max(0, -line.amountCents)
            })),
            terms: { currency: agreement.money.currency }
        });
        return { parties: list, publicM2, proposerM2, money, currency: agreement.money.currency, valued, contributedValueCents, distributableValueCents,
            publicValueCents: valued ? Math.round(publicValueCents) : null, proposerValueCents: valued ? Math.round(proposerValueCents) : null,
            valueGain: valueGainOf(agreement.rule), contribution };
    }

    /**
     * The published agreement/v1 object: one exact plan CID, the input land (each parcel standing for
     * its abstract owners' party; no people), the output pieces without geometry
     * (each hash commits to it, and a reader re-derives the pieces by applying the designs), the
     * allocations, money and rule as stored, and the details. No local id, update time, piece ids,
     * or fingerprints. Builds without judging: validate the record first.
     * The stored record retains author, sponsor and input parcel source identity; a publisher may
     * explicitly override author or sponsor on the object passed to this function.
     * @param designCidOf (proposalId) → that design's CID (DesignRecord.cidOf of its local record);
     *   asked for every design (refused unless it is a CID) and for every output's producedBy, where
     *   null means the producer is a design outside this agreement: the piece is then committed by
     *   its hash alone, and a reader whose ground lacks that design sees the agreement as stale.
     */
    function published(raw, designCidOf = null, { requireSponsor = true } = {}) {
        const fundingIssue = crowdfundingError(raw, { requireSponsor });
        if (fundingIssue) fail(fundingIssue);
        const chainIssue = sponsorChainError(raw);
        if (chainIssue) fail(chainIssue);
        const agreement = normalize(raw);
        if (agreement.rule.electorate === 'community' && ((raw.allocations && raw.allocations.length) || (raw.money && raw.money.lines && raw.money.lines.length))) {
            fail('A nonbinding agreement cannot allocate land or include cash payments.');
        }
        const stored = new Map(agreement.designs.map(design => [design.proposalId, design.cid]));
        const lookup = typeof designCidOf === 'function' ? designCidOf : proposalId => (stored.has(proposalId) ? stored.get(proposalId) : null);
        const cidOf = proposalId => {
            const value = lookup(proposalId);
            if (!cid().isCid(value)) fail(`Design ${proposalId} has no CID.`);
            return value;
        };
        const producerCidOf = proposalId => {
            const value = lookup(proposalId);
            return value === null || value === undefined ? null : cidOf(proposalId);
        };
        const plan = planReference(agreement.plan);
        if (!matchesPlan(plan, agreement.designs.map(design => cidOf(design.proposalId)))) {
            fail('The selected designs differ from the referenced plan. Save a new plan revision first.');
        }
        // normalize keeps the input parcels in their order, one for one.
        const sourceOf = index => keyOf(raw.inputs.parcels[index].parcelSourceId);
        return {
            schema: PUBLISHED_SCHEMA,
            title: agreement.title,
            author: textOf(raw.author),
            // The wallet that will mint and fund it (M3): part of the on-chain address, so only the
            // sponsor can create the agreement's account. Null when proposed without a wallet.
            sponsor: textOf(raw.sponsor),
            city: agreement.city,
            createdAt: agreement.createdAt,
            planCid: plan.cid,
            inputs: {
                parcels: agreement.inputs.parcels.map((parcel, index) => {
                    const parcelSourceId = sourceOf(index);
                    return parcelSourceId
                        ? { parcelId: parcel.parcelId, parcelSourceId, areaM2: parcel.areaM2, parcelAreaM2: parcel.parcelAreaM2 }
                        : { parcelId: parcel.parcelId, areaM2: parcel.areaM2, parcelAreaM2: parcel.parcelAreaM2 };
                }),
                openGroundM2: agreement.inputs.openGroundM2
            },
            outputs: agreement.outputs.map(output => ({
                hash: output.hash,
                areaM2: output.areaM2,
                fromParcelIds: output.fromParcelIds,
                role: output.role,
                producedBy: output.producedBy === null ? null : producerCidOf(output.producedBy)
            })),
            allocations: agreement.allocations,
            money: agreement.money,
            valuation: agreement.valuation,
            // Only when there are any, so an agreement without neighbours keeps its bytes and CID.
            ...(agreement.affected.length ? { affected: agreement.affected } : {}),
            rule: agreement.rule,
            ...(agreement.funding == null ? {} : { funding: agreement.funding }),
            consultation: agreement.consultation,
            deadline: agreement.deadline
        };
    }

    // The published object's identity: what decisions sign, mints commit to and links name.
    const publishedCid = (raw, designCidOf) => cid().cidOfObject(published(raw, designCidOf));

    return {
        SCHEMA, PUBLISHED_SCHEMA, OUTPUT_HASH_PREFIX, ROLES, newId, outputHash, normalize, validate, ledger,
        rightsFromInputs, approvalSubject, stableStringify, published, publishedCid, consultationOf, participationUrl,
        planReference, matchesPlan, PARTY_PREFIX, partyKey, parcelOfParty, partyName, landParties, defaultAllocations, outputParcels, settle, landBalance, contributionLimit, settlementValid, DEFAULT_SETTLEMENT,
        METHODS, schemeOf, schemeCheck, settlementIssues, valueGainOf,
        AFFECTED_EFFECTS, AFFECTED_RIGHTS, MAX_COMPENSATION_METHOD, READING_KINDS, READING_GRADES, NEIGHBOUR_PRESETS, neighbourPreset, defaultNeighbourCompensation,
        affectedIssues, lossMultipleOf, compensationMethodOf, considerationOf, waiverParcelIds,
        MAX_LENSES, lensThresholdOf, lensRuleError,
        MAX_CONTRACT_BYTES, parseUsdc, formatUsdc, fundingError, crowdfundingError, sponsorChainError, apartmentUnitKey, apartmentTermsHash, apartmentLocator, apartmentUnitLocator
    };
});
