// agreement-panel.js — one agreement of this device docked on the right of the map
// (plan-design-agreement.md, "M1 (b) build contract"): whether it still matches the map, its designs,
// the land it settles, who receives each resulting piece, the ledger, the decision rule and the
// deadline, with Before / after (over its input parcels) and Edit. Removal belongs to Lists. Propose puts a current
// agreement to its parties (M2, agreement-sync.js); a proposed one shows its CID with its link, the
// index's status and the owners' decisions (proposals/approval-panel.js), and is no longer edited.
// On chain (M3, solana/agreement-bridge.js): its sponsor mints a proposed binding agreement; a minted
// one shows its account, escrow, status and the lens's decision, read from the chain on open and
// after every action, with Fund and Cancel for the sponsor, Record decision, Execute and Expire for
// anyone, and Bet when the markets offer one (window.AgreementBets). A non-binding agreement (a
// community or owner vote) is never minted and has no market: its decisions are counted off-chain.
// window.AgreementPanel; the pure helpers are exported for backend/test/agreement-panel.test.js.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') {
        // Install the panel and its read-only comparison and signing helpers on first use.
        const { browserPanel, ...helpers } = api;
        root.AgreementPanel = Object.freeze({ ...helpers, ...browserPanel(root) });
    }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const format = () => root.CbFormat || (typeof require === 'function' ? require('./format.js') : null);
    const { titleOf, ruleSummary, ruleShort, shortKey, chainStatusText, CHAIN_STATUS } = root.AgreementList || require('./agreement-list.js');
    const { ownersText, partyLabel, sponsorLine, affectedRows, estimateCompensationCents, lensSummaryHtml, numberText } = root.AgreementPresentation || require('./agreement-presentation.js');
    const groundApi = () => root.AgreementGround || (typeof require === 'function' ? require('./agreement-ground.js') : null);
    const recordApi = () => root.AgreementRecord || (typeof require === 'function' ? require('./agreement-record.js') : null);
    const personsApi = () => root.AgreementPersons || (typeof require === 'function' ? require('./agreement-persons.js') : null);
    // The bridge of a chain family, picked by the agreement's sponsor (chain/agreement-chains.js): the
    // pure helpers in node, the wallet bridge on the page. Both have the same surface.
    const bridgeFor = family => (family === 'evm'
        ? root.EvmAgreementBridge || (typeof require === 'function' ? require('./chain/evm-agreement.js') : null)
        : root.AgreementBridge || (typeof require === 'function' ? require('./solana/agreement-bridge.js') : null));
    const chainsApi = () => root.AgreementChains || (typeof require === 'function' ? require('./chain/agreement-chains.js') : null);
    const familyOf = agreement => chainsApi().familyOf(agreement) || 'solana';
    const lensCoreApi = () => root.LensCore || (typeof require === 'function' ? require('./lens-core.js') : null);
    // What a chain family's wallets are called, and the chain its agreements are minted on.
    const WALLET_NAME = Object.freeze({ solana: 'Solana', evm: 'Ethereum' });
    const CHAIN_NAME = Object.freeze({ solana: 'Solana', evm: 'Base' });
    const recordLabel = () => root.RecordLabel || (typeof require === 'function' ? require('./ui/record-label.js') : null);
    const aboutApi = () => root.RecordAbout || (typeof require === 'function' ? require('./record-about.js') : null);
    const moneyApi = () => root.PlanMoney || (typeof require === 'function' ? require('./proposals/plan-money.js') : null);

    function t(key, fallback, params = {}) {
        let value = null;
        try {
            if (root.i18n && typeof root.i18n.t === 'function') {
                value = root.i18n.t(key, params);
                if (value === key) value = null;
            }
        } catch (_) { }
        let output = value || fallback;
        Object.keys(params).forEach(name => {
            output = String(output).replace(new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}|\\{${name}\\}`, 'g'), String(params[name]));
        });
        return output;
    }

    function esc(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    const idOf = value => (value === undefined || value === null ? '' : String(value).trim());
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const NO_VALUE = '—';

    // ---- pure helpers ----------------------------------------------------------------------------

    // One literal key per reason code of AgreementGround.check, so the locale coverage test sees them.
    const REASON_TEXT = {
        'design-missing': tr => tr('agreement.panel.status.reasons.designMissing', 'a design was deleted'),
        'design-not-applied': tr => tr('agreement.panel.status.reasons.designNotApplied', 'a design is not applied'),
        'design-changed': tr => tr('agreement.panel.status.reasons.designChanged', 'a design changed'),
        'ground-changed': tr => tr('agreement.panel.status.reasons.groundChanged', 'the ground changed'),
        unknown: tr => tr('agreement.panel.status.reasons.unknown', 'the map changed')
    };

    // Why the agreement does not match the map (AgreementGround.check); a matching one has nothing to
    // say. Each reason is said once; a reason about one design names it by proposalId.
    function statusOf(check, tr = t) {
        const current = !!check && check.current === true;
        const seen = new Set();
        const reasons = [];
        if (!current) {
            (check && Array.isArray(check.reasons) ? check.reasons : []).forEach(reason => {
                const code = reason && typeof reason.code === 'string' ? reason.code : '';
                const proposalId = idOf(reason && reason.proposalId) || null;
                const text = REASON_TEXT[code];
                if (!text || seen.has(`${code}|${proposalId}`)) return;
                seen.add(`${code}|${proposalId}`);
                reasons.push({ code, proposalId, text: text(tr) });
            });
        }
        if (!current && !reasons.length) reasons.push({ code: 'unknown', proposalId: null, text: REASON_TEXT.unknown(tr) });
        return { current, reasons };
    }

    // The land in numbers: input parcels, their recorded area (null when any of it is unknown: a
    // missing area is never 0), the resulting pieces and the open ground.
    function landSummary(agreement) {
        const parcels = agreement && agreement.inputs && Array.isArray(agreement.inputs.parcels) ? agreement.inputs.parcels : [];
        const outputs = agreement && Array.isArray(agreement.outputs) ? agreement.outputs : [];
        const openGroundM2 = agreement && agreement.inputs ? agreement.inputs.openGroundM2 : null;
        const areas = parcels.map(parcel => parcel && parcel.areaM2);
        return {
            parcels: parcels.length,
            areaM2: areas.every(finite) ? areas.reduce((sum, area) => sum + area, 0) : null,
            pieces: outputs.length,
            openGroundM2: finite(openGroundM2) ? openGroundM2 : null
        };
    }

    // Every party's name: one abstract party per input parcel.
    function partyNames(agreement, tr = t) {
        return new Map(((agreement && agreement.inputs && agreement.inputs.parcels) || [])
            .map(parcel => [recordApi().partyKey(idOf(parcel.parcelId)), partyLabel(idOf(parcel.parcelId), tr)]));
    }

    // Who receives one piece, in words; an owners' agreement allocates every piece.
    function recipientText(to, names, tr) {
        const kind = to && to.kind;
        if (kind === 'public') return tr('agreement.allocation.public', 'Public');
        if (kind === 'proposer') return tr('agreement.allocation.proposer', 'Proposer');
        if (kind === 'party') return names.get(idOf(to.ownerKey)) || idOf(to.ownerKey);
        return NO_VALUE;
    }

    // An input parcel's owners for the parcel tables: their names and shares where the rule records
    // them, else Current owners (the row already names the parcel).
    function currentOwnersText(agreement, parcelId, tr = t) {
        const named = ownersText(parcelId, agreement?.rule?.approvalConfig?.rights);
        return named === partyLabel(parcelId) ? tr('agreement.land.currentOwners', 'Current owners') : named;
    }

    // Who owns an output parcel afterwards: Public, Proposer, or the owners of an input parcel, by
    // name where known, else Current owners on that same parcel and "Owners of <parcel>" elsewhere.
    // An unchanged parcel no line allocates stays with its current owners.
    function receiverText(agreement, to, parcel, tr = t) {
        if (to?.kind === 'public') return tr('agreement.allocation.public', 'Public');
        if (to?.kind === 'proposer') return tr('agreement.allocation.proposer', 'Proposer');
        const from = to?.kind === 'party' ? recordApi().parcelOfParty(idOf(to.ownerKey)) : parcel?.unchanged ? parcel.parcelId : null;
        if (!from) return to?.kind === 'party' ? idOf(to.ownerKey) : NO_VALUE;
        const owners = currentOwnersText(agreement, from, tr);
        return owners !== tr('agreement.land.currentOwners', 'Current owners') || (parcel?.unchanged && String(parcel.parcelId) === String(from))
            ? owners : tr('agreement.land.ownersOf', 'Owners of {{parcelId}}', { parcelId: from });
    }

    // One line per output parcel, in the record's order: an unchanged input parcel by its id, any
    // other as "New parcel n" (AgreementRecord.outputParcels), its area and who receives it.
    function allocationLines(agreement, tr = t) {
        const outputs = agreement && Array.isArray(agreement.outputs) ? agreement.outputs : [];
        const lines = new Map((agreement && Array.isArray(agreement.allocations) ? agreement.allocations : [])
            .filter(line => line && idOf(line.output)).map(line => [idOf(line.output), line.to || null]));
        const names = partyNames(agreement, tr);
        const parcels = recordApi().outputParcels(agreement && agreement.inputs, outputs);
        return outputs.map((output, index) => {
            const to = lines.get(idOf(output && output.hash)) || null;
            const parcel = parcels[index];
            return {
                hash: idOf(output && output.hash),
                label: parcel.unchanged ? parcel.parcelId : `${tr('agreement.land.newParcel', 'New parcel')} ${parcel.number}`,
                unchanged: parcel.unchanged,
                areaM2: finite(output && output.areaM2) ? output.areaM2 : null,
                hasGeometry: !!output?.geometry,
                area: format().formatArea(output && output.areaM2, { missing: NO_VALUE }),
                kind: to && ['public', 'proposer', 'party'].includes(to.kind) ? to.kind : null,
                to: recipientText(to, names, tr),
                owners: receiverText(agreement, to, parcel, tr)
            };
        });
    }

    // How many resulting pieces each input parcel's party (its owners) receives. Public and proposer
    // pieces go to no party. { owners, none: [{ ownerKey, name, pieces }], several: [...] } — the
    // parties left without land and the ones receiving more than one piece.
    function ownerOutcomes(agreement, tr = t) {
        const names = partyNames(agreement, tr);
        const owners = [...names.keys()];
        const counts = new Map(owners.map(key => [key, 0]));
        ((agreement && Array.isArray(agreement.allocations) ? agreement.allocations : [])).forEach(line => {
            const key = line && line.to && line.to.kind === 'party' ? idOf(line.to.ownerKey) : '';
            if (counts.has(key)) counts.set(key, counts.get(key) + 1);
        });
        const named = keys => keys.map(key => ({ ownerKey: key, name: names.get(key) || key, pieces: counts.get(key) }));
        return { owners: owners.length, none: named(owners.filter(key => counts.get(key) === 0)), several: named(owners.filter(key => counts.get(key) > 1)) };
    }

    function signedArea(m2) {
        if (!finite(m2)) return NO_VALUE;
        if (Math.abs(m2) < 0.05) return format().formatArea(0, { maxFractionDigits: 0 });
        return (m2 > 0 ? '+' : '−') + format().formatArea(Math.abs(m2));
    }

    // Amounts in the agreement's own currency (its city's money, AgreementRecord.ledger().currency).
    function moneyText(cents, currency) {
        const digits = cents % 100 === 0 ? 0 : 2;
        return format().formatMoney(cents / 100, currency, { maxFractionDigits: digits, minFractionDigits: digits });
    }

    function signedMoney(cents, currency) {
        if (!finite(cents) || cents === 0) return NO_VALUE;
        return (cents > 0 ? '+' : '−') + moneyText(Math.abs(cents), currency);
    }

    // The ledger (AgreementRecord.ledger) as table rows: what each party puts in and receives, the
    // net change and the cash (+ receives, − pays); the public's land last. A party whose input area
    // is not known has no contribution or change to show.
    function ledgerRows(ledger, tr = t) {
        const area = value => format().formatArea(value, { missing: NO_VALUE });
        // By value, the land and its value: "850 m² · 340,000 EUR".
        const valued = !!(ledger && ledger.valued);
        const withValue = (areaText, cents) => (valued && finite(cents) ? `${areaText} · ${moneyText(cents, ledger.currency)}` : areaText);
        const rows = (ledger && Array.isArray(ledger.parties) ? ledger.parties : []).map(party => ({
            ownerKey: idOf(party.ownerKey),
            recipientKind: 'party',
            name: party.parcelId ? partyLabel(party.parcelId, tr) : party.displayName || idOf(party.ownerKey),
            contributes: party.areaUnknown ? NO_VALUE : withValue(area(party.contributedM2), party.contributedValueCents),
            receives: withValue(area(party.assignedM2), party.assignedValueCents),
            change: party.areaUnknown ? NO_VALUE : signedArea(party.changeM2),
            cash: signedMoney(party.cashCents, ledger.currency)
        }));
        if (ledger && finite(ledger.proposerM2) && ledger.proposerM2 > 0) {
            rows.push({ ownerKey: null, recipientKind: 'proposer', name: tr('agreement.allocation.proposer', 'Proposer'),
                contributes: area(0), receives: withValue(area(ledger.proposerM2), ledger.proposerValueCents), change: signedArea(ledger.proposerM2),
                cash: signedMoney(ledger.money?.sponsorCents || 0, ledger.currency) });
        }
        if (ledger && finite(ledger.publicM2) && ledger.publicM2 > 0) {
            rows.push({
                ownerKey: null, recipientKind: 'public', name: tr('agreement.allocation.public', 'Public'),
                contributes: NO_VALUE, receives: withValue(area(ledger.publicM2), ledger.publicValueCents), change: signedArea(ledger.publicM2), cash: NO_VALUE
            });
        }
        return rows;
    }

    // People are never stored in an agreement. With ownership rights in its rule, what each person
    // holds of the parcel parties (AgreementPersons.personPositions) as table rows; null without rights.
    function personRows(agreement, currency, names = new Map()) {
        const rights = agreement && agreement.rule && agreement.rule.approvalConfig ? agreement.rule.approvalConfig.rights : null;
        if (!rights) return null;
        const derived = personsApi().personPositions(agreement, rights);
        const area = value => format().formatArea(value, { missing: NO_VALUE });
        return {
            rows: derived.persons.map(person => ({
                personId: person.personId, name: names.get(person.personId) || person.personId,
                contributes: area(person.contributedM2), receives: area(person.landM2), cash: signedMoney(person.cashCents, currency)
            })),
            unresolved: derived.unresolved.length
        };
    }

    function personsHtml(derived, tr = t, { title = null, collapsible = false, open = false } = {}) {
        if (!derived || !derived.rows.length) return '';
        const head = [tr('agreement.workflow.person', 'Person'), tr('agreement.panel.ledger.contributes', 'Contributes'),
            tr('agreement.panel.ledger.receives', 'Receives'), tr('agreement.panel.ledger.cash', 'Cash')];
        const body = derived.rows.map(row => `<tr data-agreement-person="${esc(row.personId)}"><th scope="row">${esc(row.name)}</th><td>${esc(row.contributes)}</td><td>${esc(row.receives)}</td><td>${esc(row.cash)}</td></tr>`).join('');
        const content = '<div class="agreement-panel-ledger-scroll"><table class="agreement-panel-ledger" data-agreement-derived-persons>'
            + `<thead><tr>${head.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
            + (derived.unresolved ? `<p class="agreement-panel-meta" data-agreement-persons-unresolved>${esc(tr('agreement.workflow.personsUnresolved', 'Without complete ownership rights, the owners of {{count}} parcel(s) stay one party.', { count: derived.unresolved }))}</p>` : '');
        const heading = title || tr('agreement.workflow.personsByRights', 'Persons by ownership rights');
        return collapsible
            ? `<details class="agreement-panel-disclosure"${open ? ' open' : ''}><summary>${esc(heading)}</summary>${content}</details>`
            : sectionHtml(heading, content);
    }

    // The designs the agreement names, as this browser holds them now: a deleted one cannot be
    // selected, an applied one carries the Applied badge.
    function designRows(agreement, { designOf, isApplied, typeLabel } = {}) {
        const designs = agreement && Array.isArray(agreement.designs) ? agreement.designs : [];
        const held = designs.map(design => {
            const proposalId = idOf(design?.proposalId);
            return { design, proposalId, record: typeof designOf === 'function' ? designOf(proposalId) : null };
        });
        const labelIdOf = ({ design, record, proposalId }) => idOf(design?.published?.cid || record?.published?.cid || design?.cid || record?.cid || proposalId);
        const labelIds = held.map(labelIdOf);
        return held.map(({ design, proposalId, record }) => {
            const labelId = idOf(design?.published?.cid || record?.published?.cid || design?.cid || record?.cid || proposalId);
            return {
                proposalId,
                labelId,
                title: recordLabel().label((design && design.title) || (record && (record.title || record.name)) || t('modal.roadWidth.proposalList.untitled', 'Untitled design'), labelId, labelIds),
                type: typeof typeLabel === 'function' ? typeLabel(record || design) || '' : '',
                missing: !record,
                applied: !!record && typeof isApplied === 'function' && !!isApplied(record)
            };
        });
    }

    // The cadastral ids whose original features the ground check reads: the stored inputs, and what
    // the designs held here take now (AgreementGround.inputParcelIds, the ids AgreementGround.derive
    // looks up).
    function groundIds(agreement, records, fabric) {
        const ids = new Set(((agreement && agreement.inputs && agreement.inputs.parcels) || []).map(parcel => idOf(parcel && parcel.parcelId)).filter(Boolean));
        groundApi().inputParcelIds(records, fabric).forEach(id => ids.add(id));
        return Array.from(ids).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }

    // ---- HTML (pure) -----------------------------------------------------------------------------

    const sectionHtml = (title, content) => `<section class="agreement-panel-section"><h3 class="agreement-panel-heading">${esc(title)}</h3>${content}</section>`;

    // Nothing while the agreement matches the map; otherwise one warning saying why and what waits on it.
    // A read-only view (opened from a link, not on this device) is not checked against the map, and says nothing.
    function statusHtml({ checking, error, status, designTitles, readOnly = false, published = false }, tr = t) {
        if (readOnly) return '';
        if (error) {
            return `<p class="agreement-panel-note agreement-panel-note--danger" role="alert">${esc(tr('agreement.panel.status.error', 'The agreement could not be checked against the map: {{reason}}', { reason: error }))}</p>`;
        }
        if (checking || !status) return `<p class="agreement-panel-hint" role="status">${esc(tr('agreement.land.loading', 'Reading the land under the designs…'))}</p>`;
        const titles = designTitles instanceof Map ? designTitles : new Map();
        const reasons = status.reasons.map(reason => (reason.proposalId && titles.get(reason.proposalId)
            ? `${reason.text} (${titles.get(reason.proposalId)})` : reason.text)).join('; ');
        if (status.current) return '';
        const text = published
            ? tr('agreement.panel.status.stale', 'Does not match the map: {{reasons}}.', { reasons })
            : tr('agreement.panel.status.staleDraft', 'Does not match the map: {{reasons}}. Propose requires a matching map.', { reasons });
        return '<div class="agreement-panel-note agreement-panel-note--warning agreement-panel-status" role="status" data-agreement-status="stale">'
            + `<p class="agreement-panel-status-text">${esc(text)}</p>`
            + '</div>';
    }

    // A reader's summary of an agreement (record-about.js): what its plan's designs propose, in their
    // own descriptions, and the codes the plan claims; for a vote also where it is held, who holds a
    // code, the check it records and how it is decided. designOf: proposalId → design record.
    function aboutHtml(agreement, designOf, tr = t) {
        const about = aboutApi();
        if (!about || !agreement) return '';
        const vote = agreement.rule?.electorate === 'community';
        return about.aboutHtml(about.aboutOf({
            designs: (agreement.designs || []).map(design => designOf(design.proposalId)).filter(Boolean),
            plan: agreement.plan || null,
            voting: vote ? agreement.consultation?.voting || null : null,
            deadline: vote ? agreement.deadline || null : null
        }), tr);
    }

    // Propose is the main action of a current agreement not yet proposed; a proposed agreement is
    // immutable, so it has no Edit (a change is a new agreement). Bet appears when the markets offer
    // one on the agreement (window.AgreementBets.available).
    // plan: { cid, title } of the agreement's plan; its button opens the plan's Designs tab.
    // terms: the agreement is agreement terms (no voting codes), so its counter-agreement is the vote on them.
    function actionsHtml({ canPropose = false, published = false, canBet = false, canCounter = false, readOnly = false, plan = null, canEffects = false, terms = false } = {}, tr = t) {
        canPropose = canPropose && !readOnly;
        return '<div class="agreement-panel-actions">'
            + (plan ? `<button type="button" class="btn" data-agreement-action="plan" title="${esc(recordLabel().label(plan.title, plan.cid))}"><i class="fas cb-icon-plan" aria-hidden="true"></i> ${esc(tr('agreement.panel.actions.seePlan', 'See plan'))}</button>` : '')
            + (plan && canEffects ? `<button type="button" class="btn" data-agreement-action="effects" data-neighbour-effects-control="${canEffects === 'code' ? 'plan-code' : ''}"${canEffects === 'pending' ? ' hidden' : ''}><i class="fas fa-sun" aria-hidden="true"></i> ${esc(tr('neighbourEffects.title', 'Effects on neighbours'))}</button>` : '')
            + (canPropose ? `<button type="button" class="btn btn-primary" data-agreement-action="propose"><i class="fas fa-paper-plane" aria-hidden="true"></i> ${esc(tr('agreement.publish.propose', 'Propose'))}</button>` : '')
            // A proposed agreement's link, with the share dialog's posting options.
            + (published ? `<button type="button" class="btn" data-agreement-action="share"><i class="fas fa-share-alt" aria-hidden="true"></i> ${esc(tr('panel.proposal.actions.share', 'Share'))}</button>` : '')
            + (canBet && !readOnly ? `<button type="button" class="btn" data-agreement-action="bet"><i class="fas fa-chart-line" aria-hidden="true"></i> ${esc(tr('agreement.panel.actions.bet', 'Bet'))}</button>` : '')
            + (published || readOnly ? '' : `<button type="button" class="btn" data-agreement-action="edit"><i class="fas fa-pen" aria-hidden="true"></i> ${esc(tr('agreement.panel.actions.edit', 'Edit'))}</button>`)
            + (canCounter ? (terms
                ? `<button type="button" class="btn btn-primary" data-agreement-action="counter"><i class="fas fa-check-to-slot" aria-hidden="true"></i> ${esc(tr('agreement.panel.actions.startVote', 'Start a vote on these terms'))}</button>`
                : `<button type="button" class="btn" data-agreement-action="counter"><i class="fas fa-reply" aria-hidden="true"></i> ${esc(tr('agreement.panel.actions.counter', 'Counter-agreement'))}</button>`) : '')
            + `<button type="button" class="btn" data-agreement-action="download"><i class="fas fa-download" aria-hidden="true"></i> ${esc(tr('common.download', 'Download'))}</button>`
            + `<button type="button" class="btn" data-agreement-action="record"><i class="fas fa-file-lines" aria-hidden="true"></i> ${esc(tr('agreement.record.open', 'Agreement record'))}</button>`
            + '</div>';
    }

    // ---- the chain (M3) --------------------------------------------------------------------------

    // An amount of a chain's native currency (lamports, wei) in its unit, SOL or ETH.
    const nativeText = (family, atomic) => {
        const bridge = bridgeFor(family);
        return format().formatMoney(bridge.toNative(atomic), bridge.native.symbol, { maxFractionDigits: 9, minFractionDigits: 0 });
    };

    // A lens attests only "satisfied": a decision is Pending until then (there are no refusals).
    const CHAIN_DECISION = {
        Pending: { tone: 'neutral', text: tr => tr('agreement.chain.decision.pending', 'Pending') },
        Satisfied: { tone: 'success', text: tr => tr('agreement.chain.decision.satisfied', 'Satisfied') }
    };
    // What a running chain action is doing (the bridge's onStatus states, then the index mirror).
    const CHAIN_PHASE = {
        pinning: tr => tr('agreement.chain.phase.pinning', 'Putting the agreement, its plan and designs on IPFS…'),
        pinningOwnKey: (tr, detail) => tr('agreement.chain.phase.pinningOwnKey', 'Pinning with your Pinata key: {{pinned}} of {{total}}…',
            { pinned: detail?.pinned ?? 0, total: detail?.total ?? '…' }),
        preparing: tr => tr('agreement.chain.phase.preparing', 'Preparing the transaction…'),
        anchoring: (tr, detail) => tr('agreement.chain.phase.anchoring', 'Minting anchors for the input parcels: {{done}} of {{total}}…',
            { done: detail?.done ?? 0, total: detail?.total ?? '…' }),
        awaiting_signature: tr => tr('agreement.chain.phase.awaitingSignature', 'Waiting for the wallet’s signature…'),
        submitted: tr => tr('agreement.chain.phase.submitted', 'Sent; waiting for confirmation…'),
        confirmed: tr => tr('agreement.chain.phase.confirmed', 'Confirmed.'),
        indexing: tr => tr('agreement.chain.phase.indexing', 'Recording the mint on the server…')
    };

    const badgeHtml = (entry, label, attribute) => `<span class="cb-badge cb-badge--${entry ? entry.tone : 'neutral'}" ${attribute}>${esc(label)}</span>`;

    function chainButton(action, icon, label, { tone = '', disabled = false } = {}) {
        return `<button type="button" class="btn${tone ? ` btn-${tone}` : ''}" data-agreement-action="${action}"${disabled ? ' disabled' : ''}>`
            + `<i class="${icon}" aria-hidden="true"></i> ${esc(label)}</button>`;
    }

    const hintsHtml = hints => hints.map(hint => `<p class="agreement-panel-hint">${esc(hint)}</p>`).join('');

    /**
     * Whether a proposed, unminted agreement can be minted from here and, when not, why. `sponsor` is
     * the wallet it was proposed with (published.sponsor), `family` its chain ('solana' | 'evm'),
     * `wallet` the connected wallet of that chain, `lenses` the members its mint would name (mintLenses). A crowdfunding round may name none:
     * the program checks its funding target. An agreement proposed without a
     * sponsor can only be proposed again (`repropose`), which needs a connected wallet.
     */
    function mintReadiness({ sponsor = null, wallet = null, lenses = [], electorate = 'owners', deadlinePassed = false, family = 'solana' } = {}, tr = t) {
        if (!sponsor) {
            return {
                canMint: false, repropose: true, canRepropose: !!wallet,
                hints: [tr('agreement.chain.hints.noSponsor', 'It was proposed without a sponsor wallet, so it cannot be minted. Propose it again with a wallet connected: that is a new agreement, with its own link and decisions.')]
            };
        }
        const hints = [];
        if (!wallet) hints.push(tr('agreement.chain.hints.connectSponsor', 'Connect the sponsor’s {{wallet}} wallet ({{sponsor}}) to mint it.', { sponsor: shortKey(sponsor), wallet: WALLET_NAME[family] }));
        else if (!lensCoreApi().sameKey(wallet, sponsor)) hints.push(tr('agreement.chain.hints.notSponsor', 'Only the sponsor’s wallet ({{sponsor}}) can mint it; the connected wallet is {{wallet}}.', { sponsor: shortKey(sponsor), wallet: shortKey(wallet) }));
        if (!(lenses || []).length && electorate !== 'investors') {
            hints.push(electorate !== 'community'
                ? tr('agreement.chain.hints.noRuleLens', 'Its decision rule names no lens member, so no lens can attest its decision.')
                : tr('agreement.chain.hints.noConfiguredLens', 'Choose a lens member in the lens settings: it attests the vote count.'));
        }
        if (deadlinePassed) hints.push(tr('agreement.chain.hints.deadlinePassed', 'Its deadline has passed.'));
        return { canMint: !hints.length, repropose: false, canRepropose: false, hints };
    }

    // Only a binding rule moves land and money at execution, so only a binding agreement is minted
    // and bet on (user decision, 2026-10-22).
    const isBinding = agreement => !!agreement && !!agreement.rule && agreement.rule.binding === true;

    // The "On chain" section of a proposed non-binding agreement: one line saying why it has none.
    function nonBindingChainHtml(published, tr = t) {
        if (!published) return '';
        return sectionHtml(tr('agreement.chain.heading', 'On chain'),
            `<p class="agreement-panel-note" data-agreement-chain="non-binding">${esc(tr('agreement.chain.nonBinding', 'A vote is not minted; its decisions are counted off-chain.'))}</p>`);
    }

    /**
     * The "On chain" section of a proposed agreement. view: { published, family ('solana' | 'evm'), ref
     * (the bridge's onchainRef, or null), wallet, lenses, electorate, deadlinePassed, chain ({ loading,
     * error, value, lensError } of the record read back), actions (the bridge's chainActions), attestation (the address of a
     * lens member's decision the account can still record, or null), busy ({ action, phase } of a
     * running action, or null) }.
     */
    function chainHtml(view, tr = t) {
        if (!view || !view.published) return '';
        const family = view.family || 'solana';
        const bridge = bridgeFor(family);
        const money = atomic => nativeText(family, atomic);
        const busy = view.busy ? `<p class="agreement-panel-hint" role="status" data-agreement-chain-busy="${esc(view.busy.action)}">${esc((CHAIN_PHASE[view.busy.phase] || CHAIN_PHASE.preparing)(tr, view.busy.detail))}</p>` : '';
        const locked = !!view.busy;
        const crowdfunding = view.electorate === 'investors';
        const title = tr('agreement.chain.heading', 'On chain');
        const executionNote = `<p class="agreement-panel-note" data-agreement-chain="binding-note">${esc(crowdfunding
            ? tr('agreement.funding.settlement', 'Execution unlocks contributions for the developer. Cancellation or expiry lets each investor reclaim their USDC.')
            : tr('agreement.chain.bindingExecutionNote', 'On-chain execution records settlement and pays the configured escrow. Legal registration and construction are separate.'))}</p>`;
        if (!view.ref) {
            const ready = mintReadiness(view, tr);
            const showMint = !view.readOnly || (crowdfunding && (!view.wallet || view.wallet === view.sponsor));
            const button = !showMint ? '' : ready.repropose
                ? chainButton('repropose', 'fas fa-paper-plane', tr('agreement.chain.actions.repropose', 'Propose again with this wallet'), { tone: 'primary', disabled: locked || !ready.canRepropose })
                : chainButton('mint', 'fas fa-cube', tr('agreement.chain.actions.mint', 'Mint'), { tone: 'primary', disabled: locked || !ready.canMint });
            return sectionHtml(title, '<div class="agreement-chain" data-agreement-chain="unminted">'
                + executionNote
                + `<p class="agreement-panel-meta">${esc(tr('agreement.chain.notMinted', 'Not minted. Minting commits this agreement to {{chain}} at its sponsor’s address; its lens then attests the decision, and executing it releases the escrow.', { chain: CHAIN_NAME[family] }))}</p>`
                + (button ? `<div class="agreement-panel-actions">${button}</div>` : '') + `${showMint ? hintsHtml(ready.hints) : ''}${busy}</div>`);
        }
        const ref = view.ref;
        const link = bridge.explorerUrl(ref);
        const network = bridge.networkName(ref);
        const head = '<div class="agreement-chain-head">'
            + (link ? `<a class="cb-link cb-link--external agreement-chain-account" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="${esc(ref.account)}">${esc(shortKey(ref.account))}</a>`
                : `<code class="agreement-chain-account" title="${esc(ref.account)}">${esc(shortKey(ref.account))}</code>`)
            + `<span class="agreement-panel-meta">${esc(network)}</span></div>`;
        const chain = view.chain || { loading: true };
        if (chain.loading) return sectionHtml(title, `<div class="agreement-chain" data-agreement-chain="loading">${head}${executionNote}<p class="agreement-panel-hint" role="status">${esc(tr('agreement.chain.reading', 'Reading the chain…'))}</p>${busy}</div>`);
        if (chain.error) {
            return sectionHtml(title, `<div class="agreement-chain" data-agreement-chain="error">${head}${executionNote}`
                + `<p class="agreement-panel-note agreement-panel-note--danger" role="alert">${esc(tr('agreement.chain.readFailed', 'The chain account could not be read: {{reason}}', { reason: chain.error }))}</p>${busy}</div>`);
        }
        const value = chain.value;
        if (!value) {
            return sectionHtml(title, `<div class="agreement-chain" data-agreement-chain="missing">${head}${executionNote}`
                + `<p class="agreement-panel-note agreement-panel-note--danger" role="alert">${esc(tr('agreement.chain.missing', 'The agreement is not recorded on {{network}}.', { network }))}</p>${busy}</div>`);
        }
        const status = CHAIN_STATUS[value.status];
        const decision = CHAIN_DECISION[value.decision];
        const amounts = bridge.amountsOf(value);
        const required = amounts.required > 0n;
        const fundingTarget = typeof value.requiredFunding === 'bigint' && value.requiredFunding > 0n;
        const lensOpen = (value.lensConfirmed || []).length < (value.lensThreshold || 0);
        const escrow = required
            ? tr('agreement.chain.escrowOf', '{{escrow}} of {{required}}', { escrow: money(amounts.escrow), required: money(amounts.required) })
            : tr('agreement.chain.escrowNoneRequired', '{{escrow}} (none required)', { escrow: money(amounts.escrow) });
        const facts = [
            [tr('agreement.chain.facts.status', 'Status'), badgeHtml(status, status ? status.text(tr) : value.status, `data-agreement-chain-status="${esc(value.status)}"`)],
            [tr('agreement.chain.facts.decision', 'Decision'), badgeHtml(decision, decision ? decision.text(tr) : value.decision, `data-agreement-chain-decision="${esc(value.decision)}"`)],
            ...(crowdfunding ? [] : [[tr('agreement.chain.facts.escrow', 'Escrow'), esc(escrow)]]),
            [tr('agreement.chain.facts.deadline', 'Deadline'), esc(value.deadline ? format().formatDateTime(value.deadline) : tr('agreement.chain.noDeadline', 'None'))],
            [tr('agreement.chain.facts.lens', 'Lens'), lensSummaryHtml({ members: value.lenses || [], threshold: value.lensThreshold,
                sponsor: value.authority, confirmed: value.lensConfirmed || [], crowdfunding }, tr)],
            ...(fundingTarget ? [[tr('agreement.chain.facts.fundingTarget', 'Funding target'), esc(value.fundingMet
                ? tr('agreement.chain.fundingTargetMet', '{{target}} USDC, confirmed on chain', { target: recordApi().formatUsdc(value.requiredFunding) })
                : tr('agreement.chain.fundingTargetOpen', '{{target}} USDC, not yet confirmed', { target: recordApi().formatUsdc(value.requiredFunding) }))]] : []),
            [tr('agreement.chain.facts.payout', 'Payout'), `<code title="${esc(value.payout)}">${esc(shortKey(value.payout))}</code>`]
        ];
        if (value.executedAt) facts.push([tr('agreement.chain.facts.executedAt', 'Executed'), esc(format().formatDateTime(value.executedAt))]);
        const factsHtml = `<dl class="agreement-panel-facts">${facts.map(([label, html]) => `<div><dt>${esc(label)}</dt><dd>${html}</dd></div>`).join('')}</dl>`;

        const actions = view.actions || {};
        const active = value.status === 'Active';
        const buttons = [];
        const hints = [];
        // A lens member whose key is the connected wallet (a city authority, a verifier) confirms here,
        // from a shared link too: it needs no local copy of the designs.
        if (active && actions.confirmAsMember) {
            buttons.push(chainButton('confirm-member', 'fas fa-signature', tr('agreement.chain.actions.confirmMember', 'Confirm as lens member'), { tone: 'primary', disabled: locked }));
            hints.push(tr('agreement.chain.hints.youAreMember', 'Your wallet is one of this agreement’s lens members. Confirming records your decision on {{chain}}; when it is the last confirmation needed, the same transaction executes the agreement.', { chain: CHAIN_NAME[family] }));
        }
        if (active && (!view.readOnly || crowdfunding)) {
            if (fundingTarget && !value.fundingMet && value.decision === 'Pending') {
                buttons.push(chainButton('confirm-funding', 'fas fa-circle-check', tr('agreement.chain.actions.confirmFunding', 'Confirm funding'), { tone: 'primary', disabled: locked || !actions.confirmFunding }));
            }
            if (view.attestation && value.decision === 'Pending' && lensOpen) {
                buttons.push(chainButton('attest', 'fas fa-stamp', tr('agreement.chain.actions.attest', 'Record decision'), { tone: 'primary', disabled: locked || !actions.attest }));
            }
            buttons.push(chainButton('execute', 'fas fa-play', tr('agreement.chain.actions.execute', 'Execute'), { tone: value.decision === 'Satisfied' ? 'primary' : '', disabled: locked || !actions.execute }));
            if (actions.authority) {
                if (!crowdfunding) buttons.push(chainButton('fund', 'fas fa-coins', tr('agreement.chain.actions.fund', 'Fund'), { disabled: locked || !actions.fund }));
                buttons.push(chainButton('cancel', 'fas fa-ban', tr('agreement.chain.actions.cancel', 'Cancel'), { tone: 'danger', disabled: locked || !actions.cancel }));
            }
            if (actions.deadlinePassed) buttons.push(chainButton('expire', 'fas fa-hourglass-end', tr('agreement.chain.actions.expire', 'Expire'), { disabled: locked || !actions.expire }));
            if (!view.wallet) hints.push(tr('agreement.chain.hints.connectWallet', 'Connect a {{wallet}} wallet to act on it.', { wallet: WALLET_NAME[family] }));
            if (value.decision === 'Pending' && lensOpen) {
                hints.push(tr('agreement.chain.hints.lensProgress', '{{done}} of {{needed}} lens confirmations recorded.', { done: (value.lensConfirmed || []).length, needed: value.lensThreshold }));
                if (chain.lensError) hints.push(chain.lensError);
                else if (!view.attestation && !actions.deadlinePassed) hints.push(tr('agreement.chain.hints.awaitingLens', 'Waiting for its lens to attest the decision.'));
                if (view.attestation) hints.push(tr('agreement.chain.hints.attested', 'A lens member has attested the decision: record it on chain.'));
            }
            if (value.decision === 'Pending' && fundingTarget && !value.fundingMet && !actions.confirmFunding && !actions.deadlinePassed) {
                hints.push(tr('agreement.chain.errors.fundingShort', 'Contributions have not reached the funding target yet.'));
            }
            if (value.decision === 'Satisfied' && !actions.funded) hints.push(tr('agreement.chain.hints.awaitingFunds', 'Execution waits until the escrow holds {{required}}.', { required: money(amounts.required) }));
            if (actions.deadlinePassed) hints.push(crowdfunding ? tr('agreement.funding.expire', 'The deadline has passed. Expire the agreement to enable refunds.')
                : tr('agreement.chain.hints.expired', 'Its deadline has passed: anyone can expire it, which returns the escrow to the sponsor.'));
        }
        // Boost (js/agreement-boost.js) draws into this slot after each render; a read-only view (a
        // shared address) can boost too, since boosting needs no local copy of the designs.
        const boost = crowdfunding ? '' : '<div data-agreement-boost-slot></div>';
        return sectionHtml(title, `<div class="agreement-chain" data-agreement-chain="minted">${head}${executionNote}${factsHtml}`
            + (buttons.length ? `<div class="agreement-panel-actions">${buttons.join('')}</div>` : '')
            + `${hintsHtml(hints)}${busy}${boost}</div>`);
    }

    // A terminal account read takes precedence over the index's cached active/deadline status.
    // An Active account cannot reopen an agreement the index already records as terminal.
    function observedRemote(remote, chain) {
        const status = idOf(chain?.value?.status).toLowerCase();
        if (['executed', 'cancelled', 'expired'].includes(status)) return { ...remote, status, loading: false, error: null };
        return remote;
    }

    // The index's lifecycle, including terminal states, never an inferred title or payment state.
    // Read from the chain, or both (chain/read-source.js), the reading names the chosen source
    // (`remote.sourceLabel`) instead of our server.
    function remoteStatusOf(remote, tr = t) {
        const via = remote && remote.sourceLabel;
        if (!remote || remote.loading) return { tone: 'neutral', label: via ? tr('readSource.checking', 'Reading from {{source}}…', { source: via }) : tr('agreement.publish.statusChecking', 'Checking the server…') };
        if (remote.error) return { tone: 'warning', label: via ? tr('readSource.unavailable', '{{source}} could not be read: {{reason}}', { source: via, reason: remote.error })
            : tr('agreement.publish.statusUnavailable', 'Server status unavailable: {{reason}}', { reason: remote.error }) };
        if (remote.status === 'expired') return { tone: 'danger', label: tr('agreement.publish.statusExpired', 'Expired') };
        if (remote.status === 'executed') return { tone: 'executed', label: CHAIN_STATUS.Executed.text(tr) };
        if (remote.status === 'cancelled') return { tone: 'withdrawn', label: CHAIN_STATUS.Cancelled.text(tr) };
        return { tone: 'success', label: tr('agreement.publish.statusActive', 'Active') };
    }

    // A proposed agreement: the index's status when it is news (expired, executed, cancelled, or
    // the server could not be read; an active one says nothing, and the panel header's Copy link
    // shares it), where it was read from, and where its parties decide: the owners' card, or the
    // community note.
    function publishedHtml({ published, remote = null, electorate = 'owners', readOnly = false, consultation = null } = {}, tr = t) {
        if (!published) return '';
        const status = remoteStatusOf(remote, tr);
        const news = remote && !remote.loading && (remote.error || ['expired', 'executed', 'cancelled'].includes(remote.status));
        // Owners decide on the published agreement itself, so a read-only view offers it too.
        const decide = electorate === 'owners'
            ? '<div class="approval-card-slot" data-approval-card-slot></div>'
            : readOnly ? ''
            : electorate !== 'community' || consultation ? '' : `<p class="agreement-panel-note" data-agreement-community-note>${esc(tr('agreement.publish.communityNote', 'Community votes are counted without a blockchain transaction.'))}</p>`;
        return (news ? '<div class="agreement-panel-published">'
            + `<span class="cb-badge cb-badge--${status.tone}" data-agreement-remote-status="${esc(remote.status || '')}">${esc(status.label)}</span>`
            + '</div>' : '')
            + readFromHtml(remote, tr)
            + decide;
    }

    // Read from the chain, or both: which source served the agreement (its IPFS gateway, when the
    // chain did) and, under both, why our server did not.
    function readFromHtml(remote, tr = t) {
        if (!remote || remote.loading || !remote.sourceLabel || !remote.readFromLabel) return '';
        const served = tr('readSource.readFrom', 'Read from: {{source}}', { source: remote.readFromLabel })
            + (remote.gateway ? ` (${tr('readSource.gateway', 'IPFS gateway {{host}}', { host: remote.gateway })})` : '');
        const other = remote.serverError ? ` · ${tr('readSource.unavailable', '{{source}} could not be read: {{reason}}', { source: remote.serverLabel, reason: remote.serverError })}` : '';
        return `<p class="agreement-panel-note" data-agreement-read-from="${esc(remote.readFrom || '')}">${esc(served + other)}</p>`;
    }

    function designsHtml(rows, tr = t) {
        const items = rows.map(row => `<li><button type="button" class="cb-option agreement-panel-object agreement-panel-design" data-agreement-design="${esc(row.proposalId)}" data-agreement-inspect="design" data-agreement-object-id="${esc(row.proposalId)}" aria-pressed="false"${row.missing ? ' disabled' : ''}>`
            + `<span class="agreement-panel-design__text"><span class="agreement-panel-design__title" title="${esc(row.labelId || row.proposalId)}">${esc(row.title)}</span>`
            + (row.type ? `<span class="agreement-panel-design__type">${esc(row.type)}</span>` : '') + '</span>'
            + (row.applied ? `<span class="cb-badge cb-badge--applied">${esc(tr('agreement.designs.onMap', 'Applied'))}</span>` : '')
            + '</button></li>').join('');
        return sectionHtml(tr('agreement.panel.designs', 'Designs in the plan'), `<ul class="agreement-panel-designs">${items}</ul>`);
    }

    // The input side: input parcels and their recorded area. Resulting land has its own tab.
    function landHtml(summary, tr = t) {
        const facts = [
            [tr('agreement.land.inputsHeading', 'Input parcels'), format().formatInteger(summary.parcels)],
            [tr('agreement.land.area', 'Area'), format().formatArea(summary.areaM2, { missing: NO_VALUE })]
        ];
        return sectionHtml(tr('agreement.sections.land', 'Land'),
            `<dl class="agreement-panel-facts">${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`);
    }

    const noChangeBadge = tr => `<span class="cb-badge cb-badge--neutral" data-agreement-no-change>${esc(tr('agreement.land.noChange', 'No change'))}</span>`;

    // Each named party is a map row for its original parcel and allocated pieces. Kept with the
    // people tables rather than repeated beside output geometry.
    function outcomesHtml(outcomes, tr = t) {
        if (!outcomes || !outcomes.owners) return '';
        const facts = [
            [tr('agreement.outcomes.owners', 'Owners of input parcels'), format().formatInteger(outcomes.owners)],
            [tr('agreement.outcomes.none', 'Owners with no piece'), format().formatInteger(outcomes.none.length)],
            [tr('agreement.outcomes.several', 'Owners with several pieces'), format().formatInteger(outcomes.several.length)]
        ];
        const who = (label, list, count) => (list.length ? `<p class="agreement-panel-meta agreement-panel-owners" data-agreement-owners="${count}">${esc(label)} `
            + list.map(owner => `<button type="button" class="cb-link" data-agreement-inspect="person" data-agreement-object-id="${esc(owner.ownerKey)}" aria-pressed="false">${esc(owner.name)}`
                + (count === 'several' ? ` (${esc(format().formatInteger(owner.pieces))})` : '') + '</button>').join(', ') + '</p>' : '');
        return sectionHtml(tr('agreement.outcomes.heading', 'Ownership outcomes'),
            `<dl class="agreement-panel-facts">${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
            + who(tr('agreement.outcomes.noneList', 'No piece:'), outcomes.none, 'none')
            + who(tr('agreement.outcomes.severalList', 'Several pieces:'), outcomes.several, 'several'));
    }

    // The Output parcels tab: one table row per output parcel, as Input parcels lists its parcels: an
    // unchanged parcel by its id with No change, a new one as New parcel n, who owns it afterwards and
    // its area; then the open ground among them.
    function outputsHtml(lines, summary = null, tr = t) {
        if (!lines.length) return '';
        const rows = lines.map(line => ({ id: line.hash, label: line.label, owners: line.owners || line.to || NO_VALUE, areaM2: line.areaM2,
            unchanged: line.unchanged, disabled: !line.hasGeometry, piece: true }));
        const openGround = summary && finite(summary.openGroundM2) && summary.openGroundM2 > 0
            ? `<p class="agreement-panel-meta">${esc(tr('agreement.land.openGround', 'Open ground: {{area}}', { area: format().formatArea(summary.openGroundM2) }))}</p>`
            : '';
        return parcelTableHtml(rows, 'output', tr) + openGround;
    }

    // Parcel tables search from this many rows; fewer are read at a glance.
    const PARCEL_SEARCH_FROM = 6;
    const PARCEL_COLUMNS = ['parcel', 'owners', 'area'];

    // Input or output parcels as a table: the parcel (inspects it on the map), its owners and its
    // area. Each column header sorts; a longer table gets a search field. The order and the search
    // are applied in the page (applyParcelTable), so a redraw keeps them.
    function parcelTableHtml(rows, kind, tr = t) {
        const labels = { parcel: tr('agreement.land.parcel', 'Parcel'), owners: tr('panel.parcel.metrics.owners', 'Owners'), area: tr('agreement.land.area', 'Area') };
        const head = PARCEL_COLUMNS.map(key => `<th scope="col" aria-sort="none"><button type="button" class="cb-link cb-link--quiet agreement-panel-sort" data-agreement-sort="${key}">`
            + `${esc(labels[key])}<span class="agreement-panel-sort__mark" aria-hidden="true"></span></button></th>`).join('');
        const body = rows.map(row => `<tr data-agreement-row-inspect data-agreement-parcel-row data-sort-parcel="${esc(row.label)}" data-sort-owners="${esc(row.owners)}"`
            + ` data-sort-area="${finite(row.areaM2) ? row.areaM2 : ''}"${row.piece ? ` data-agreement-piece="${esc(row.id)}"` : ''}>`
            + `<th scope="row"><button type="button" class="cb-link" data-agreement-inspect="${kind}" data-agreement-object-id="${esc(row.id)}" aria-pressed="false"${row.disabled ? ' disabled' : ''}>${esc(row.label)}</button>`
            + (row.unchanged ? ` ${noChangeBadge(tr)}` : '') + '</th>'
            + `<td>${esc(row.owners)}</td><td>${esc(format().formatArea(row.areaM2, { missing: NO_VALUE }))}</td></tr>`).join('');
        const search = rows.length >= PARCEL_SEARCH_FROM
            ? `<input type="search" class="agreement-panel-filter" data-agreement-filter="${kind}" aria-label="${esc(tr('agreement.land.search', 'Search parcels'))}" placeholder="${esc(tr('agreement.land.search', 'Search parcels'))}">`
            : '';
        return `<div class="agreement-panel-parcels" data-agreement-parcels="${kind}">${search}`
            + `<div class="agreement-panel-ledger-scroll"><table class="agreement-panel-ledger agreement-panel-parcel-table"${kind === 'output' ? ' data-agreement-outputs' : ' data-agreement-inputs'}>`
            + `<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
            + `<p class="agreement-panel-meta" data-agreement-filter-empty hidden>${esc(tr('agreement.land.noMatch', 'No parcel matches.'))}</p></div>`;
    }

    // Parcel rows ({ parcel, owners, area }) in a column's order: ids and names in natural order
    // (2 before 10), areas by size with unknown ones last either way; ties keep the record's order.
    function sortParcelRows(rows, key, direction = 'ascending') {
        const sign = direction === 'descending' ? -1 : 1;
        const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        return rows.map((row, index) => ({ row, index })).sort((a, b) => {
            if (key === 'area') {
                const x = finite(a.row.area) ? a.row.area : null, y = finite(b.row.area) ? b.row.area : null;
                if (x === null || y === null) return x === y ? a.index - b.index : x === null ? 1 : -1;
                return (x - y) * sign || a.index - b.index;
            }
            return text.compare(String(a.row[key] ?? ''), String(b.row[key] ?? '')) * sign || a.index - b.index;
        }).map(entry => entry.row);
    }

    // Whether a parcel row matches the search: every word in its parcel id or owners, any case.
    function parcelRowMatches(row, query) {
        const words = String(query || '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
        const text = `${row.parcel} ${row.owners}`.toLocaleLowerCase();
        return words.every(word => text.includes(word));
    }

    function ledgerHtml({ rows = [], sponsor = '', error = null } = {}, tr = t, { title = null, collapsible = false, open = false } = {}) {
        title = title || tr('agreement.panel.ledgerHeading', 'Ledger');
        if (error) return sectionHtml(title, `<p class="agreement-panel-note agreement-panel-note--danger" role="alert">${esc(error)}</p>`);
        if (!rows.length) return '';
        const head = [
            tr('agreement.money.party', 'Party'), tr('agreement.panel.ledger.contributes', 'Contributes'), tr('agreement.panel.ledger.receives', 'Receives'),
            tr('agreement.panel.ledger.change', 'Net change'), tr('agreement.panel.ledger.cash', 'Cash')
        ];
        const body = rows.map(row => `<tr data-agreement-row-inspect><th scope="row"><button type="button" class="cb-link" data-agreement-inspect="${row.recipientKind === 'party' ? 'person' : esc(row.recipientKind)}" data-agreement-object-id="${esc(row.ownerKey || row.recipientKind)}" aria-pressed="false">${esc(row.name)}</button></th><td>${esc(row.contributes)}</td><td>${esc(row.receives)}</td>`
            + `<td>${esc(row.change)}</td><td>${esc(row.cash)}</td></tr>`).join('');
        const content = '<div class="agreement-panel-ledger-scroll"><table class="agreement-panel-ledger">'
            + `<thead><tr>${head.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
            + (sponsor ? `<p class="agreement-panel-meta">${esc(sponsor)}</p>` : '');
        return collapsible
            ? `<details class="agreement-panel-disclosure"${open ? ' open' : ''}><summary>${esc(title)}</summary>${content}</details>`
            : sectionHtml(title, content);
    }

    // An owners' rule gets the scheme guide (its pinned scheme, or the catalogue to compare with).
    // Creating a counter-agreement is a general action, so it lives in Actions.
    function ruleHtml(summary, deadline, tr = t, { owners = false, scheme = false } = {}) {
        const actions = (owners ? `<button type="button" class="btn btn-sm" data-agreement-action="scheme-guide"><i class="fas fa-book-open" aria-hidden="true"></i> ${esc(scheme
                ? tr('proposalDrafts.approval.guide.open', 'How this scheme works…') : tr('agreement.panel.actions.schemes', 'Compare with a scheme…'))}</button>` : '');
        return sectionHtml(tr('agreement.sections.rule', 'Decision rule'),
            `<p class="agreement-panel-rule">${esc(summary.electorate)} · ${esc(summary.binding)}</p>`
            + (summary.detail ? `<p class="agreement-panel-meta">${esc(summary.detail)}</p>` : '')
            + (deadline ? `<p class="agreement-panel-meta">${esc(tr('agreement.panel.deadline', 'Deadline: {{date}}', { date: deadline }))}</p>` : '')
            + (actions ? `<div class="agreement-panel-actions">${actions}</div>` : ''));
    }

    // Input parcels, each marked No change when it is also an output parcel as it is.
    function inputsHtml(agreement, tr = t) {
        const kept = new Set(recordApi().outputParcels(agreement.inputs, agreement.outputs || []).filter(row => row.unchanged).map(row => row.parcelId));
        const rows = (agreement.inputs?.parcels || []).map(parcel => ({ id: parcel.parcelId, label: String(parcel.parcelId),
            owners: currentOwnersText(agreement, parcel.parcelId, tr), areaM2: parcel.areaM2, unchanged: kept.has(String(parcel.parcelId)) }));
        return rows.length ? parcelTableHtml(rows, 'input', tr) : '';
    }

    // ---- the agreement record: everything an official reviews, signs and files ------------------------

    // The identity and terms a signer commits to, as definition rows: title, the agreement's CID (which
    // fixes everything else), the plan, the sponsor wallet, the decision rule, the deadline and the lens
    // by name. `lens` is [{ key, label }]; `threshold` how many must confirm.
    function identityRows({ agreement, rule, deadline, lens = [], threshold = null }, tr = t) {
        const cid = agreement.published?.cid || null;
        const sponsor = agreement.published?.sponsor || agreement.sponsor || null;
        const needed = lens.length ? Math.min(lens.length, Math.max(1, threshold || 1)) : 0;
        return [
            [tr('agreement.record.agreement', 'Agreement'), titleOf(agreement, tr)],
            [tr('agreement.record.cid', 'Identity (CID)'), cid || tr('agreement.record.unpublished', 'Not proposed yet')],
            ...(agreement.plan ? [[tr('agreement.panel.plan', 'Agreement plan'), `${agreement.plan.content?.title || ''} · ${agreement.plan.cid}`]] : []),
            [tr('agreement.record.sponsor', 'Sponsor wallet'), sponsor || NO_VALUE],
            [tr('agreement.sections.rule', 'Decision rule'), [rule.electorate, rule.binding].filter(Boolean).join(' · ') + (rule.detail ? ` — ${rule.detail}` : '')],
            [tr('agreement.chain.facts.deadline', 'Deadline'), deadline || tr('agreement.chain.noDeadline', 'None')],
            [tr('agreement.chain.facts.lens', 'Lens'), lens.length
                ? `${tr('agreement.record.lensNeeded', '{{needed}} of {{count}} must confirm', { needed, count: lens.length })}: ${lens.map(member => (member.label && member.label !== member.key ? `${member.label} (${member.key})` : member.key)).join('; ')}`
                : tr('agreement.lens.none', 'No lens member is named.')]
        ];
    }
    const factsDl = rows => `<dl class="agreement-record__facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;

    // A plain table: the record is read and printed, so it carries no inspect buttons.
    function plainTable(head, rows, hook = '') {
        if (!rows.length) return '';
        return `<div class="agreement-panel-ledger-scroll"><table class="agreement-panel-ledger"${hook}><thead><tr>${head.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>`
            + `<tbody>${rows.map(cells => `<tr><th scope="row">${esc(cells[0])}</th>${cells.slice(1).map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    // The agreement's affected neighbours and their terms (affectedRows): the readings each rests on,
    // the payment (fixed or by valuation method), the rule's multiple and valuation method (with its
    // preset's source). In interactive panel views, rule-based compensation rows include a local-only
    // payout estimator (slider + per-plot assumed loss input, never stored in the agreement).
    const PRESET_TEXT = { 'gb-strong-suburbs': tr => tr('agreement.neighbours.multiple.strongSuburbs', 'Strong Suburbs: 150% of the loss in market value (paras 54–57)') };
    const DEFAULT_ESTIMATE_LOSS_UNITS = 5000;
    function affectedTable(agreement, tr = t, { interactive = false } = {}) {
        const currency = agreement?.money?.currency || '';
        const rows = affectedRows(agreement, currency);
        if (!rows.length) return '';
        const rule = agreement.rule || {};
        const multiple = recordApi().lossMultipleOf(rule);
        const multipleText = `${numberText(multiple / 10000, 2)}×`;
        const method = recordApi().compensationMethodOf(rule);
        const hasByMethod = rows.some(row => row.byMethod);
        const defaultEstCents = estimateCompensationCents(DEFAULT_ESTIMATE_LOSS_UNITS * 100, multiple);
        const defaultEstText = defaultEstCents !== null ? moneyText(defaultEstCents, currency) : NO_VALUE;
        const head = [tr('agreement.neighbours.party', 'Neighbour'), tr('agreement.neighbours.effectLabel', 'Case'), tr('agreement.neighbours.rights', 'Rights given'),
            tr('agreement.neighbours.readings', 'Readings when added'), tr('agreement.neighbours.paymentColumn', 'Neighbour’s payment')];
        const table = `<div class="agreement-panel-ledger-scroll"><table class="agreement-panel-ledger" data-agreement-affected-table><thead><tr>${head.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>`
            + rows.map(row => {
                const paymentCell = interactive && row.byMethod
                    ? `<div class="agreement-compensation-row"><label class="agreement-compensation-row__field"><span>${esc(tr('agreement.neighbours.estimate.rowLoss', 'Assumed loss ({{currency}})', { currency }))}</span>`
                        + `<input type="number" min="0" step="100" value="${DEFAULT_ESTIMATE_LOSS_UNITS}" data-compensation-row-loss="${esc(row.parcelId)}" aria-label="${esc(tr('agreement.neighbours.estimate.rowLossFor', 'Assumed market-value loss for {{party}} ({{currency}})', { party: row.party, currency }))}"></label>`
                        + `<output class="agreement-compensation-row__payout" data-compensation-row-payout="${esc(row.parcelId)}">${esc(tr('agreement.neighbours.estimate.rowPayout', 'Est. {{amount}} ({{multiple}})', { amount: defaultEstText, multiple: multipleText }))}</output></div>`
                    : esc(row.payment);
                return `<tr><th scope="row">${esc(row.party)}</th><td>${esc(row.effect)}</td><td>${esc(row.rights)}</td><td>${esc(row.readings.length ? row.readings.join('; ') : NO_VALUE)}</td><td>${paymentCell}</td></tr>`;
            }).join('') + '</tbody></table></div>';
        const preset = rule.neighbourCompensation?.preset ? recordApi().neighbourPreset(rule.neighbourCompensation.preset.id, rule.neighbourCompensation.preset.version) : null;
        const compensated = (agreement.affected || []).some(entry => entry && entry.effect === 'compensation');
        const multipleLine = compensated ? `<p class="agreement-panel-meta" data-agreement-affected-multiple>${esc(tr('agreement.neighbours.multipleTerm', 'Compensation is {{multiple}} the market-value loss.', { multiple: multipleText }))}`
            + (preset ? ` <a class="cb-link cb-link--external" href="${esc(preset.source.url)}" target="_blank" rel="noopener">${esc(PRESET_TEXT[preset.id] ? PRESET_TEXT[preset.id](tr) : preset.id)}</a>` : '') + '</p>' : '';
        const methodLine = compensated && method
            ? `<p class="agreement-panel-meta" data-agreement-affected-method>${esc(tr('agreement.neighbours.methodTerm', 'Valuation method: {{method}}', { method }))}</p>` : '';
        const estimator = interactive && hasByMethod
            ? `<div class="agreement-compensation-estimator" data-agreement-compensation-estimator data-multiple="${multiple}" data-currency="${esc(currency)}">`
                + `<p class="agreement-compensation-estimator__title">${esc(tr('neighbourEffects.estimateTitle', 'Estimate compensation'))}</p>`
                + `<div class="agreement-compensation-estimator__controls">`
                + `<label class="agreement-compensation-estimator__field"><span>${esc(tr('neighbourEffects.estimateLoss', 'Assumed market-value loss ({{currency}})', { currency }))}</span>`
                + `<input type="range" min="0" max="50000" step="500" value="${DEFAULT_ESTIMATE_LOSS_UNITS}" data-compensation-estimator-slider aria-valuetext="${esc(moneyText(DEFAULT_ESTIMATE_LOSS_UNITS * 100, currency))}">`
                + `<input type="number" min="0" step="100" value="${DEFAULT_ESTIMATE_LOSS_UNITS}" data-compensation-estimator-input aria-label="${esc(tr('neighbourEffects.estimateLoss', 'Assumed market-value loss ({{currency}})', { currency }))}"></label>`
                + `<output class="agreement-compensation-estimator__output" role="status" data-compensation-estimator-output>${esc(tr('agreement.neighbours.estimate.output', 'Estimated compensation ({{multiple}}): {{amount}} per plot', { multiple: multipleText, amount: defaultEstText }))}</output>`
                + '</div>'
                + `<p class="agreement-panel-meta">${esc(tr('agreement.neighbours.estimate.note', 'Estimate only — based on the loss you enter. Not part of the agreement.'))}</p></div>`
            : '';
        const vote = rule.electorate === 'community'
            ? `<p class="agreement-panel-meta" data-agreement-affected-vote>${esc(tr('agreement.neighbours.voteTerms', 'Terms of the vote: if it passes, the sponsor pays each compensated neighbour under these terms. Compensation needs no neighbour’s consent and does not change how the vote passes.'))}</p>` : '';
        return table + estimator + multipleLine + methodLine + vote;
    }
    function ledgerTable(ledger, tr, { only = null } = {}) {
        const rows = (ledger.rows || []).filter(row => !only || only(row));
        return plainTable([tr('agreement.money.party', 'Party'), tr('agreement.panel.ledger.contributes', 'Contributes'), tr('agreement.panel.ledger.receives', 'Receives'),
            tr('agreement.panel.ledger.change', 'Net change'), tr('agreement.panel.ledger.cash', 'Cash')], rows.map(row => [row.name, row.contributes, row.receives, row.change, row.cash]), ' data-agreement-record-ledger');
    }

    /**
     * What a signer sees before signing: the agreement's identity and terms and, for an owner's party,
     * its own ledger row (what it contributes, receives and is paid), or for an authority every row.
     * `ownerKeys` limits the ledger to those parties (the parcels an owner holds); null shows all.
     */
    function signingSummaryHtml({ agreement, ledger, rule, deadline, lens, threshold, ownerKeys = null }, tr = t) {
        const own = ownerKeys ? row => ownerKeys.includes(row.ownerKey) : null;
        const table = ledger.error
            ? `<p class="agreement-panel-note agreement-panel-note--danger" role="alert">${esc(ledger.error)}</p>`
            : ledgerTable(ledger, tr, { only: own });
        const neighbours = affectedTable(agreement, tr);
        return `<div class="agreement-record agreement-record--summary" data-agreement-signing-summary>${factsDl(identityRows({ agreement, rule, deadline, lens, threshold }, tr))}`
            + (table ? `<h4 class="agreement-record__subheading">${esc(ownerKeys ? tr('agreement.record.yourTerms', 'What this party contributes, receives and is paid') : tr('agreement.record.allTerms', 'What every party contributes, receives and is paid'))}</h4>${table}` : '')
            + (neighbours ? `<h4 class="agreement-record__subheading">${esc(tr('agreement.neighbours.heading', 'Affected neighbours'))}</h4>${neighbours}` : '')
            + (ledger.sponsor ? `<p class="agreement-panel-meta">${esc(ledger.sponsor)}</p>` : '')
            + `<p class="agreement-panel-meta">${esc(tr('agreement.record.cashNote', 'Cash in this table is the agreement’s settlement schedule; executing the agreement on chain releases only its escrow. Legal registration and construction are separate.'))}</p></div>`;
    }

    /**
     * The printable record of one agreement: identity and terms, land in and out, every allocation, the
     * ledger by party and by person, funding terms of a round, the on-chain state and the signed
     * decisions. `chain` is the account read back or null; `decisions` [{ party, signer, decision, decidedAt }].
     */
    function recordHtml({ agreement, ledger, persons = null, rule, deadline, lens = [], threshold = null, chain = null, minted = false, decisions = [], generatedAt = new Date().toISOString() }, tr = t) {
        const date = value => (value ? format().formatDateTime(value) : NO_VALUE);
        const land = landSummary(agreement);
        const inputs = plainTable([tr('agreement.record.parcel', 'Parcel'), tr('agreement.land.area', 'Area'), tr('proposalApproval.meterOwners', 'Owners')],
            (agreement.inputs?.parcels || []).map(parcel => [parcel.parcelId, format().formatArea(parcel.areaM2, { missing: NO_VALUE }),
                ownersText(parcel.parcelId, agreement.rule?.approvalConfig?.rights)]));
        const allocations = plainTable([tr('agreement.record.parcel', 'Parcel'), tr('agreement.land.area', 'Area'), tr('agreement.record.to', 'To')],
            allocationLines(agreement, tr).map(line => [line.label, line.area, line.to]));
        const chainRows = chain ? [
            [tr('agreement.chain.facts.status', 'Status'), chainStatusText(chain.status, tr)],
            [tr('agreement.chain.facts.decision', 'Decision'), CHAIN_DECISION[chain.decision] ? CHAIN_DECISION[chain.decision].text(tr) : chain.decision || NO_VALUE],
            [tr('agreement.record.confirmations', 'Lens confirmations'), `${(chain.lensConfirmed || []).length} / ${chain.lensThreshold ?? 0}${(chain.lensConfirmed || []).length ? ` (${chain.lensConfirmed.join(', ')})` : ''}`],
            [tr('agreement.record.account', 'Chain record'), chain.address || NO_VALUE],
            ...(chain.executedAt ? [[tr('agreement.chain.facts.executedAt', 'Executed'), date(chain.executedAt)]] : [])
        ] : null;
        const decisionRows = decisions.map(row => [row.party, row.signer, row.decision, date(row.decidedAt)]);
        const section = (title, content) => (content ? `<section class="agreement-record__section"><h3>${esc(title)}</h3>${content}</section>` : '');
        return `<article class="agreement-record" data-agreement-record>`
            + `<header class="agreement-record__head"><p class="agreement-record__kind">${esc(rule.electorate || '')}</p><h2>${esc(titleOf(agreement, tr))}</h2></header>`
            + section(tr('agreement.record.terms', 'Identity and terms'), factsDl(identityRows({ agreement, rule, deadline, lens, threshold }, tr)))
            + (agreement.rule?.electorate === 'investors' && agreement.funding ? section(tr('agreement.funding.title', 'Developer crowdfunding'), factsDl([
                [tr('agreement.chain.facts.fundingTarget', 'Funding target'), `${recordApi().formatUsdc(BigInt(agreement.funding.targetUsdcAtomic))} USDC`],
                [tr('agreement.record.contract', 'Investor contract'), agreement.funding.contract?.name || NO_VALUE],
                ...(agreement.funding.apartments ? [[tr('agreement.record.apartments', 'Apartments offered'), String(agreement.funding.apartments.length)]] : [])
            ])) : '')
            + section(tr('agreement.sections.land', 'Land'), factsDl([
                [tr('agreement.land.inputsHeading', 'Input parcels'), format().formatInteger(land.parcels)],
                [tr('agreement.land.area', 'Area'), format().formatArea(land.areaM2, { missing: NO_VALUE })],
                [tr('agreement.workflow.outputs', 'Output parcels'), format().formatInteger(land.pieces)]
            ]) + inputs)
            + section(tr('agreement.sections.allocation', 'Allocation'), allocations)
            + section(tr('agreement.neighbours.heading', 'Affected neighbours'), affectedTable(agreement, tr))
            + section(tr('agreement.panel.ledger.byParty', 'By parcel party'), ledger.error ? `<p class="agreement-panel-note agreement-panel-note--danger">${esc(ledger.error)}</p>`
                : ledgerTable(ledger, tr) + (ledger.sponsor ? `<p class="agreement-panel-meta">${esc(ledger.sponsor)}</p>` : ''))
            + (persons && persons.rows.length ? section(tr('agreement.panel.ledger.byPerson', 'By person'), plainTable([tr('agreement.workflow.person', 'Person'),
                tr('agreement.panel.ledger.contributes', 'Contributes'), tr('agreement.panel.ledger.receives', 'Receives'), tr('agreement.panel.ledger.cash', 'Cash')],
            persons.rows.map(row => [row.name, row.contributes, row.receives, row.cash]))) : '')
            + section(tr('agreement.chain.heading', 'On chain'), chainRows ? factsDl(chainRows) : `<p class="agreement-panel-meta">${esc(minted
                ? tr('agreement.record.chainUnread', 'Minted, but its chain account could not be read.') : tr('agreement.record.notMinted', 'Not minted.'))}</p>`)
            + section(tr('agreement.record.decisions', 'Signed decisions'), decisionRows.length
                ? plainTable([tr('agreement.money.party', 'Party'), tr('agreement.record.signer', 'Signed by'), tr('agreement.chain.facts.decision', 'Decision'), tr('agreement.record.date', 'Signed on')], decisionRows, ' data-agreement-record-decisions')
                : `<p class="agreement-panel-meta">${esc(tr('agreement.record.noDecisions', 'No signed decisions yet.'))}</p>`)
            + `<footer class="agreement-record__foot"><p>${esc(tr('agreement.record.footer', 'Generated {{date}}. The CID fixes every term above: anyone can recompute it from the published agreement. Executing the agreement on chain releases only its escrow; legal registration and construction are separate.', { date: date(generatedAt) }))}</p></footer>`
            + '</article>';
    }

    const FINAL_TEN_DAYS = 10 * 24 * 60 * 60;

    function fundingAmountView(targetAtomic, raisedAtomic, tr = t) {
        const target = recordApi().formatUsdc(targetAtomic);
        if (raisedAtomic == null) return { target, value: null, text: tr('agreement.funding.goal', 'Target of {{amount}} test USDC', { amount: target }) };
        const raised = recordApi().formatUsdc(raisedAtomic);
        return {
            target, value: BigInt(raisedAtomic) > BigInt(targetAtomic) ? target : raised,
            text: tr('agreement.funding.progress', '{{raised}} of {{target}} test USDC', { raised, target })
        };
    }

    function fundingCountdown(deadline, status, now = Date.now(), tr = t) {
        const remaining = Math.floor(Date.parse(deadline) / 1000) - Math.floor(now / 1000);
        if (!Number.isFinite(remaining)) return null;
        if (['executed', 'cancelled', 'expired'].includes(String(status).toLowerCase())) {
            return { value: 0, text: chainStatusText(status, tr), delay: null };
        }
        if (remaining < 0) return { value: 0, text: tr('agreement.funding.deadlineReached', 'Deadline reached'), delay: null };
        const [unit, seconds] = remaining >= 86400 ? ['day', 86400] : remaining >= 3600 ? ['hour', 3600]
            : remaining >= 60 ? ['minute', 60] : ['second', 1];
        const duration = new Intl.NumberFormat(format().localeFor(), { style: 'unit', unit, unitDisplay: 'long' });
        const nextLabel = remaining % seconds + 1;
        const nextTick = remaining > FINAL_TEN_DAYS ? nextLabel : Math.min(60, nextLabel);
        return {
            value: Math.min(FINAL_TEN_DAYS, remaining), text: duration.format(Math.floor(remaining / seconds)),
            delay: nextTick * 1000 - (now % 1000)
        };
    }

    function fundingTermsHtml(agreement, tr = t) {
        const funding = agreement.funding;
        if (agreement.rule?.electorate !== 'investors' || !funding || recordApi().fundingError(funding)) return '';
        const raised = fundingAmountView(funding.targetUsdcAtomic, agreement.onchain ? null : 0n, tr);
        const contributions = tr('agreement.funding.deposits', 'Contributions');
        const remaining = tr('agreement.funding.timeRemaining', 'Time remaining');
        const scale = tr('agreement.funding.finalTenDays', 'Final 10 days');
        const date = format().formatDateTime(agreement.deadline);
        const meters = '<div class="agreement-funding-meters">'
            + `<div class="agreement-funding-meter"><div class="agreement-funding-meter__head"><span>${esc(contributions)}</span><strong data-agreement-funding-goal>${esc(raised.text)}</strong></div>`
            + `<progress data-agreement-funding-amount-meter aria-label="${esc(contributions)}" aria-valuetext="${esc(raised.text)}" max="${esc(raised.target)}"${raised.value === null ? '' : ` value="${esc(raised.value)}"`}></progress></div>`
            + (date ? `<div class="agreement-funding-meter"><div class="agreement-funding-meter__head"><span>${esc(remaining)}</span><strong data-agreement-funding-time></strong></div>`
                + `<progress data-agreement-funding-time-meter aria-label="${esc(remaining)} · ${esc(scale)}" max="${FINAL_TEN_DAYS}"></progress>`
                + `<div class="agreement-funding-meter__detail"><span>${esc(scale)}</span><time datetime="${esc(agreement.deadline)}">${esc(tr('agreement.panel.deadline', 'Deadline: {{date}}', { date }))}</time></div></div>` : '')
            + '</div>';
        function walletRow(role, label, address) {
            if (!address) return '';
            // A Solana wallet links to the Solana explorer; an EVM wallet is shown as it is.
            if (lensCoreApi().keyFamily(address) !== 'solana') return `<div><dt>${esc(label)}</dt><dd><code dir="ltr" data-agreement-funding-wallet="${role}">${esc(address)}</code></dd></div>`;
            const url = bridgeFor('solana').explorerUrl({ account: address, cluster: agreement.onchain?.cluster });
            return `<div><dt>${esc(label)}</dt><dd><code dir="ltr"><a class="cb-link cb-link--external" data-agreement-funding-wallet="${role}"`
                + ` href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)} · ${esc(address)} · Solana Explorer">${esc(address)}</a></code></dd></div>`;
        }
        const eligibility = funding.apartments
            ? tr('agreement.funding.apartments.qualificationHint', 'The developer’s lens must qualify your wallet for this apartment before your deposit can reserve it.')
            : tr('agreement.funding.contributorEligibilityValue', 'Any wallet can contribute') + '. ' + tr('agreement.funding.noKyc', 'The protocol does not perform a KYC check.');
        const investorDisclosure = `<dl class="agreement-panel-facts agreement-funding-disclosure" data-agreement-funding-disclosure>`
            + `<div><dt>${esc(tr('agreement.chain.facts.lens', 'Lens'))}</dt><dd>${lensSummaryHtml({ members: agreement.rule.lens || [],
                threshold: recordApi().lensThresholdOf(agreement.rule), sponsor: agreement.published?.sponsor || agreement.sponsor || null, crowdfunding: true }, tr)}</dd></div>`
            + walletRow('payout', tr('agreement.funding.payoutWallet', 'Developer payout wallet'), agreement.published?.sponsor || agreement.sponsor)
            + `<div><dt>${esc(tr('agreement.funding.contributorEligibility', 'Contributor eligibility'))}</dt><dd>${esc(eligibility)}</dd></div></dl>`;
        return sectionHtml(tr('agreement.funding.title', 'Developer crowdfunding'),
            meters
            + `<button type="button" class="btn btn-sm" data-agreement-action="contract">${esc(tr('agreement.funding.download', 'Download investor contract ({{name}})', { name: funding.contract.name }))}</button>`
            + (agreement.published && !agreement.onchain ? `<p class="agreement-panel-hint">${esc(tr('agreement.funding.unminted', 'Contributions open when the developer mints this agreement.'))}</p>` : '')
            + '<div data-agreement-boost-slot></div>'
            + investorDisclosure
            + (agreement.onchain ? `<button type="button" class="btn btn-sm" data-agreement-action="refresh-funding">${esc(tr('agreement.minted.refresh', 'Refresh'))}</button>` : ''));
    }

    // Published output geometry comes from the agreement, inputs from original cadastre, and
    // designs from the exact records displayed in this panel. Missing geometry stays unavailable.
    function inspectionFeatures(agreement, kind, key, { designOf, inputOf, outlineOf }) {
        const input = id => { const feature = inputOf(id); return feature?.geometry ? [feature] : []; };
        const output = item => item?.geometry ? [{ type: 'Feature', properties: { agreementOutput: item.hash }, geometry: item.geometry }] : [];
        if (kind === 'design') { const design = designOf(key); return design ? outlineOf(design) : []; }
        if (kind === 'input') return input(key);
        if (kind === 'output') return output((agreement.outputs || []).find(item => item.hash === key));
        const party = kind === 'person' ? recordApi().parcelOfParty(key) : null;
        const inputs = party !== null ? (agreement.inputs?.parcels || [])
            .filter(parcel => idOf(parcel.parcelId) === party).flatMap(parcel => input(parcel.parcelId)) : [];
        const hashes = new Set((agreement.allocations || []).filter(line => kind === 'person'
            ? line.to?.kind === 'party' && line.to.ownerKey === key : line.to?.kind === kind).map(line => line.output));
        return [...inputs, ...(agreement.outputs || []).filter(item => hashes.has(item.hash)).flatMap(output)];
    }

    // The Money tab: what the agreement's plan would be worth, cost and earn, parcel by parcel, at the
    // prices Plan stats counts with (PlanMeasurements.pricesAt), and what its neighbours'
    // compensation comes to at the loss assumed in the compensation estimator. Estimates, never terms.
    // money: { status: 'measuring' | 'ready' | 'error', result: PlanMeasurements.planPlots, error };
    // prices: PlanMeasurements.pricesAt; lossCentsOf(parcelId): the assumed loss of a compensated plot.
    function moneyHtml({ agreement, money, prices = null, newBuildMoney = null, lossCentsOf = () => null }, tr = t) {
        const note = `<p class="agreement-panel-meta" data-agreement-money-note>${esc(tr('agreement.estimate.note', 'Estimates of what the plan’s new floor area would be worth, cost and earn at the prices below. They are not terms of the agreement. Demolition, fees, finance and contingency are not counted.'))}</p>`;
        const button = `<p class="agreement-panel-actions"><button type="button" class="btn btn-sm" data-agreement-action="money-assumptions"><i class="fas fa-sliders" aria-hidden="true"></i> ${esc(tr('agreement.estimate.assumptions', 'Change assumptions'))}</button></p>`;
        if (!money || money.status === 'measuring') return note + `<p class="agreement-panel-meta" role="status" data-agreement-money-status="measuring">${esc(tr('planCompare.measuring', 'Measuring…'))}</p>`;
        const retry = `<p class="agreement-panel-actions"><button type="button" class="btn btn-sm" data-agreement-action="money-remeasure"><i class="fas fa-rotate" aria-hidden="true"></i> ${esc(tr('planCompare.retry', 'Measure again'))}</button></p>`;
        if (money.status === 'error') return note + `<p class="agreement-panel-meta" role="status" data-agreement-money-status="error">${esc(tr('planCompare.failed', 'Not measured: {{reason}}', { reason: money.error || '' }))}</p>` + retry;
        const counted = moneyApi().plotMoney({ plots: money.result.plots, prices, newBuildMoney, constructionTaxIncluded: prices.constructionTaxIncluded });
        const amount = value => (finite(value) ? format().formatMoney(value, prices.currency, { maxFractionDigits: 0 }) : NO_VALUE);
        const perM2 = value => (finite(value) ? tr('agreement.estimate.perM2', '{{amount}} per m²', { amount: amount(value) }) : NO_VALUE);
        const area = value => (finite(value) ? format().formatArea(value) : NO_VALUE);
        const priceFacts = [[tr('economicSources.sale', 'Sale price'), perM2(prices.sale)], [tr('economicSources.construction', 'Construction cost'), perM2(prices.construction)],
            [tr('economicSources.land', 'Land'), perM2(prices.land)]];
        const total = counted.total;
        const facts = [[tr('agreement.estimate.addedFloorArea', 'Added floor area'), area(total.addedFloorAreaM2)], [tr('agreement.estimate.value', 'Sales value'), amount(total.value)],
            [tr('threeMode.parcelPanel.allInCost', 'All-in cost'), amount(total.totalCost)], [tr('threeMode.parcelPanel.profit', 'Profit'), amount(total.profit)]];
        // The neighbours' compensation, in the agreement's currency; taken off the profit only when that is the prices' currency.
        const rule = agreement.rule || {};
        const currency = agreement.money?.currency || prices.currency;
        const compensation = moneyApi().compensationCents(affectedRows(agreement, currency), { multipleBasisPoints: recordApi().lossMultipleOf(rule), lossCentsOf });
        if (compensation.paid + compensation.unknown > 0) {
            facts.push([tr('agreement.estimate.compensation', 'Neighbours’ compensation'), compensation.unknown ? NO_VALUE : moneyText(compensation.cents, currency)]);
            if (!compensation.unknown && currency === prices.currency) facts.push([tr('agreement.estimate.profitAfter', 'Profit after compensation'), amount(finite(total.profit) ? total.profit - compensation.cents / 100 : null)]);
        }
        const factsHtml = list => `<dl class="agreement-panel-facts">${list.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
        const rows = [...counted.rows].sort((a, b) => (finite(b.profit) ? b.profit : -Infinity) - (finite(a.profit) ? a.profit : -Infinity));
        const table = plainTable([tr('agreement.land.parcel', 'Parcel'), tr('agreement.estimate.addedFloorArea', 'Added floor area'),
            tr('agreement.estimate.value', 'Sales value'), tr('threeMode.parcelPanel.allInCost', 'All-in cost'), tr('threeMode.parcelPanel.profit', 'Profit')],
        rows.map(row => [row.parcelId === null ? tr('agreement.estimate.noParcel', 'On no parcel') : String(row.parcelId), area(row.addedFloorAreaM2),
            amount(row.value), amount(row.totalCost), amount(row.profit)]), ' data-agreement-money-table');
        // A source of heights that did not answer (plan-decision.js heightGaps) is said as that, with a way
        // to ask again: its pause is over in a few minutes.
        // Only the buildings the plan clears: an extended building's existing height is the design's
        // own, and one the plan leaves standing is not in its money.
        const all = money.result.heights || {};
        const gaps = { unanswered: all.clearedUnanswered || 0, standIn: all.clearedStandIn || 0, sources: all.clearedSources || [] };
        const silent = gaps.sources.join(', ');
        const heights = (gaps.unanswered > 0 ? `<p class="agreement-panel-note agreement-panel-note--warning" role="status" data-agreement-money-heights="unanswered">${esc(tr('sidebar.proposals.planStats.noteHeightsUnanswered',
            '{{source}} did not answer for {{n}} existing buildings, so their height is not known here.', { source: silent, n: numberText(gaps.unanswered, 0) }))}</p>` : '')
            + (gaps.standIn > 0 ? `<p class="agreement-panel-meta" data-agreement-money-heights="stand-in">${esc(tr('sidebar.proposals.planStats.noteHeightsStandIn',
                '{{source}} did not answer for {{n}} existing buildings; they are counted at what their own source states.', { source: silent, n: numberText(gaps.standIn, 0) }))}</p>` : '')
            + (gaps.unanswered + gaps.standIn > 0 ? retry : '');
        const unknown = total.unknown ? `<p class="agreement-panel-meta" data-agreement-money-unknown>${esc(tr('agreement.estimate.unknown', 'A total that reads — is not known: {{count}} parcels cannot be priced, because a price is missing or the height of a new or existing building there is not known.', { count: total.unknown }))}</p>` : '';
        return note + button
            + sectionHtml(tr('agreement.estimate.assumed', 'Prices assumed'), factsHtml(priceFacts))
            + sectionHtml(tr('agreement.estimate.total', 'Whole plan'), factsHtml(facts) + unknown + heights)
            + (rows.length ? sectionHtml(tr('agreement.estimate.byParcel', 'By parcel'), `<p class="agreement-panel-meta">${esc(tr('agreement.estimate.byParcelNote', 'What building on each parcel would make, at the prices above.'))}</p>` + table) : '');
    }

    // counts: { inputs, outputs, persons } shown in brackets, since inputs and outputs differ in number.
    function tabbedHtml(panels, selected, tr = t, counts = {}) {
        const labels = { decision: tr('agreement.panel.tabs.decisions', 'Decisions'),
            inputs: tr('agreement.workflow.inputs', 'Input parcels'), outputs: tr('agreement.workflow.outputs', 'Output parcels'),
            persons: tr('agreement.workflow.persons', 'Persons'), money: tr('agreement.sections.money', 'Money') };
        const label = kind => labels[kind] + (Number.isInteger(counts[kind]) ? ` (${counts[kind]})` : '');
        const kinds = Object.keys(panels);
        return `<div class="cb-tabs cb-tabs--fill agreement-properties-tabs" role="tablist" aria-label="${esc(tr('agreement.panel.title', 'Agreement'))}">`
            + kinds.map(kind => `<button type="button" class="cb-tab" role="tab" id="agreement-properties-tab-${kind}" aria-controls="agreement-properties-panel-${kind}" aria-selected="${kind === selected}" tabindex="${kind === selected ? 0 : -1}" data-agreement-properties-tab="${kind}">${esc(label(kind))}</button>`).join('') + '</div>'
            + kinds.map(kind => `<div class="agreement-properties-tabpanel" role="tabpanel" id="agreement-properties-panel-${kind}" aria-labelledby="agreement-properties-tab-${kind}" data-agreement-properties-panel="${kind}"${kind === selected ? '' : ' hidden'}>${panels[kind]}</div>`).join('');
    }

    // ---- comparing agreements --------------------------------------------------------------------

    // Several agreements' terms side by side (Lists → Agreements → Compare agreements): one row per
    // term with each agreement's value in words, and whether the agreements differ in it. The plan
    // row differs by CID, so two plans under one title still differ. A term that does not apply (the
    // settlement of a community vote) or a ledger that cannot be computed shows —, never zero.
    // summaryText(approvalConfig, lens): the owners' approval rule in words (ProposalApprovalSetup).
    // raised: per agreement, its crowdfunding round's progress read from the chain, in words
    // (FundingProgress.textOf: raised of target · contributors), null where it has none.
    function compareTerms(agreements, tr = t, { summaryText = null, raised = null } = {}) {
        const area = value => format().formatArea(value, { missing: NO_VALUE });
        const columns = (Array.isArray(agreements) ? agreements : []).map((raw, index) => {
            // Its canonical form (an owners' rule carries its settlement); as given when it has none.
            let agreement = raw, ledger = null;
            try { agreement = recordApi().normalize(raw); } catch (_) { /* compared as given */ }
            try { ledger = recordApi().ledger(agreement); } catch (_) { /* its money and land rows stay — */ }
            const rule = agreement && agreement.rule ? agreement.rule : null;
            const owners = !!rule && rule.electorate === 'owners';
            // A community vote allocates no land (agreement-record.js refuses its allocations): its land
            // rows do not apply, so they read —, not 0 m².
            const allocates = !!rule && rule.electorate !== 'community';
            const summary = ruleSummary(rule, tr, summaryText);
            const land = landSummary(agreement);
            // Money moves only under an owners' rule.
            const money = owners && ledger && ledger.currency ? ledger.money : null;
            const cash = cents => (money ? moneyText(cents, ledger.currency) : NO_VALUE);
            const sponsor = money ? sponsorLine(money, ledger.currency) : null;
            const status = agreement && agreement.onchain && agreement.onchain.status ? chainStatusText(agreement.onchain.status, tr)
                : tr(agreement && agreement.published ? 'common.lifecycle.published' : 'common.lifecycle.draft', agreement && agreement.published ? 'Published' : 'Draft');
            return {
                plan: [agreement && agreement.plan ? agreement.plan.content.title : NO_VALUE, agreement && agreement.plan ? agreement.plan.cid : null],
                status: [status],
                rule: [`${summary.electorate} · ${rule && rule.binding === true ? tr('agreement.rule.bindingShort', 'Binding') : tr('agreement.rule.nonBinding', 'Non-binding')}`],
                fundingTarget: [agreement?.funding ? recordApi().formatUsdc(agreement.funding.targetUsdcAtomic) + ' USDC' : NO_VALUE],
                raised: [raised?.[index] || NO_VALUE],
                contract: [agreement?.funding?.contract?.name || NO_VALUE, agreement?.funding?.contract ? JSON.stringify(agreement.funding.contract) : null],
                approval: [summary.detail || NO_VALUE],
                settlement: [owners && rule.settlement ? (rule.settlement.method === 'value'
                    ? tr('agreement.workflow.byValue', 'Balance land value differences in money')
                    : tr('agreement.workflow.byArea', 'Balance land differences in money')) : NO_VALUE],
                contribution: [owners && rule.settlement ? format().formatPercent((rule.settlement.contributionBasisPoints || 0) / 100, { ofHundred: true, maxFractionDigits: 2 }) : NO_VALUE],
                deadline: [agreement && agreement.deadline ? format().formatDate(agreement.deadline) : tr('agreement.chain.noDeadline', 'None')],
                inputs: [`${format().formatInteger(land.parcels)} · ${area(land.areaM2)}`],
                pieces: [format().formatInteger(land.pieces)],
                toOwners: [allocates && ledger ? area(ledger.parties.reduce((sum, party) => sum + party.assignedM2, 0)) : NO_VALUE],
                toPublic: [allocates && ledger ? area(ledger.publicM2) : NO_VALUE],
                toProposer: [allocates && ledger ? area(ledger.proposerM2) : NO_VALUE],
                ownersWithout: [owners ? format().formatInteger(ownerOutcomes(agreement, tr).none.length) : NO_VALUE],
                paid: [cash(money && money.payInCents)],
                received: [cash(money && money.payOutCents)],
                sponsor: [sponsor ? sponsor.text : NO_VALUE]
            };
        });
        const labels = {
            plan: tr('agreement.panel.plan', 'Agreement plan'),
            status: tr('agreement.chain.facts.status', 'Status'),
            rule: tr('agreement.sections.rule', 'Decision rule'),
            ...(agreements?.some(item => item.funding) ? { fundingTarget: tr('agreement.funding.target', 'Funding target (test USDC)'),
                ...(raised ? { raised: tr('agreement.compare.raised', 'Raised · contributors (read from Solana)') } : {}),
                contract: tr('agreement.funding.contractLabel', 'Investor contract') } : {}),
            approval: tr('agreement.compare.approval', 'Approval'),
            settlement: tr('agreement.compare.settlement', 'Settlement'),
            contribution: tr('agreement.workflow.contribution', 'Land contribution (%)'),
            deadline: tr('agreement.chain.facts.deadline', 'Deadline'),
            inputs: tr('agreement.land.inputsHeading', 'Input parcels'),
            pieces: tr('agreement.workflow.outputs', 'Output parcels'),
            toOwners: tr('agreement.compare.toOwners', 'Land to the owners'),
            toPublic: tr('agreement.compare.toPublic', 'Land to the public'),
            toProposer: tr('agreement.compare.toProposer', 'Land to the proposer'),
            ownersWithout: tr('agreement.outcomes.none', 'Owners with no piece'),
            paid: tr('agreement.compare.paid', 'Cash the owners pay'),
            received: tr('agreement.compare.received', 'Cash the owners receive'),
            sponsor: tr('agreement.workflow.sponsor', 'Sponsor')
        };
        return Object.keys(labels).map(key => {
            const cells = columns.map(column => column[key]);
            // What decides a difference: the plan's CID when there is one, else the words.
            const identities = cells.map(([text, identity]) => (identity === undefined ? text : identity));
            return { key, label: labels[key], values: cells.map(([text]) => text), differs: new Set(identities).size > 1 };
        });
    }

    // ---- the browser panel -----------------------------------------------------------------------

    function browserPanel(win) {
        // The page's wallet bridge of the agreement's chain (AgreementChains), or null before it loads.
        const bridgeOn = agreement => (familyOf(agreement) === 'evm' ? win.EvmAgreementBridge : win.AgreementBridge) || null;
        const doc = win.document;
        // remote: the index's row of a proposed agreement ({ cid, loading, status, error, onchain }), read
        // once per open and after each chain action. chain: the minted account as read back ({ account,
        // loading, value, error }); chainBusy: the chain action running ({ action, phase }).
        const state = {
            token: 0, id: null, agreement: null, check: null, checking: false, error: null, panel: null, wired: false, remote: null,
            chain: null, chainToken: 0, chainBusy: null, readOnlyAgreement: null, readOnlyDesigns: null,
            tab: 'decision', inspected: [], inspectedKey: null,
            // Each parcel table's chosen order and search, kept across redraws of the same agreement.
            parcelTables: {},
            // The Money tab's measurement of the plan ({ planCid, status, result, error }), made when the
            // tab is first opened, and the losses assumed in the compensation estimator, in whole units
            // by parcel ('*': the estimator's own), which its compensation line counts with.
            money: null, assumedLoss: {}
        };
        const community = win.CommunityConsultation?.createController(win, {
            changed: () => { if (isOpen()) renderPanel(); }
        });
        const voting = win.CommunityVotingUI?.createController(win);
        let countdownTimer = null;
        const log = (message, ...rest) => console.log(`[${new Date().toISOString()}] [AgreementPanel] ${message}`, ...rest);
        const isOpen = () => !!(state.panel && state.panel.classList.contains('visible'));
        const designOf = id => (state.readOnlyDesigns && state.readOnlyDesigns.get(id))
            || (win.proposalStorage && typeof win.proposalStorage.getProposal === 'function' ? win.proposalStorage.getProposal(id) || null : null);
        const typeLabel = record => {
            const key = win.ProposalDesignGoals && typeof win.ProposalDesignGoals.keyOf === 'function' ? win.ProposalDesignGoals.keyOf(record) : null;
            return key && typeof win.formatProposalTypeLabel === 'function' ? win.formatProposalTypeLabel(key) : '';
        };

        function store() {
            if (!win.AgreementStore) throw new Error('AgreementStore is not loaded.');
            return win.AgreementStore;
        }

        // The original cadastral features of `ids`, kept in the repository (before-after.js reads the
        // same ones). Without them the check still stands: AgreementGround only measures areas from them.
        async function originalFeatures(ids) {
            const repository = win.CadastralParcelRepository;
            if (!ids.length || win.ParcelGroundFallback?.isWithoutParcels?.()) return [];
            if (!repository || typeof repository.ensureIds !== 'function') throw new Error('The cadastral parcel repository is not loaded.');
            try {
                const result = await repository.ensureIds(ids, { retainOnly: true });
                return Array.isArray(result && result.features) ? result.features : [];
            } catch (error) {
                console.warn(`[${new Date().toISOString()}] [AgreementPanel] original parcels unavailable`, error);
                return [];
            }
        }

        async function checkAgreement(agreement) {
            const ground = win.AgreementGround;
            if (!ground || typeof ground.check !== 'function') throw new Error('AgreementGround is not loaded.');
            const fabric = win.LiveParcelFabric;
            const records = (agreement.designs || []).map(design => designOf(design.proposalId)).filter(Boolean);
            const features = agreement.rule?.electorate === 'investors' ? [] : await originalFeatures(groundIds(agreement, records, fabric));
            return ground.check(agreement, {
                designOf,
                isApplied: win.isApplied,
                fingerprintOf: record => win.DesignRecord.cidOf(record),
                fabric,
                originals: groundApi().originalsById(features, fabric && fabric.featureId),
                area: win.AgreementGround.areaOf
            });
        }

        // The agreement's plan as Plan stats and Effects read it: its content, fetched when only its CID is held.
        async function planOf(agreement) {
            return { ...(agreement.plan.content ? agreement.plan : await win.NamedPlans.fetchPlan(agreement.plan.cid)),
                ...(agreement.published ? { published: true } : {}) };
        }
        // The tab is available before either the measurements or the stats dialog has loaded.
        const hasMoney = agreement => !!(agreement?.plan && win.CityMoney);
        const planCidOf = agreement => idOf(agreement?.plan?.cid) || agreement?.plan?.content?.title || '';
        function agreementMoneyHtml() {
            const money = state.money;
            const ready = money?.status === 'ready';
            const lossCentsOf = parcelId => {
                const units = state.assumedLoss[parcelId] ?? state.assumedLoss['*'] ?? DEFAULT_ESTIMATE_LOSS_UNITS;
                return finite(units) && units >= 0 ? Math.round(units * 100) : null;
            };
            return moneyHtml({ agreement: state.agreement, money, prices: ready ? win.PlanMeasurements.pricesAt(money.result.at) : null,
                newBuildMoney: win.CityMoney.newBuildMoney, lossCentsOf }, t);
        }
        function refreshMoney() {
            const node = state.panel?.querySelector('[data-agreement-properties-panel="money"]');
            if (node && state.agreement) node.innerHTML = agreementMoneyHtml();
        }
        // Measures the agreement's plan for the Money tab once per plan; a newer agreement's measurement wins.
        async function ensureMoney(retryButton = null) {
            const agreement = state.agreement;
            if (!hasMoney(agreement)) return;
            const planCid = planCidOf(agreement);
            if (state.money?.planCid === planCid && (!retryButton || state.money.status === 'measuring')) return;
            const money = state.money = { planCid, status: 'measuring' };
            // Keep the retry button mounted while its spinner is active.
            if (!retryButton) refreshMoney();
            try {
                const [plan] = await Promise.all([planOf(agreement), win.ensureOptionalTool('agreementMoney')]);
                if (state.money !== money) return;
                const result = await win.PlanMeasurements.planPlots(plan);
                if (state.money !== money) return;
                state.money = { planCid, status: 'ready', result };
            } catch (error) {
                console.error(`[${new Date().toISOString()}] [AgreementPanel] the plan of ${state.id} could not be measured for its money`, error);
                if (state.money !== money) return;
                state.money = { planCid, status: 'error', error: error && error.message ? error.message : String(error) };
            }
            const restoreFocus = retryButton && doc.activeElement === retryButton;
            refreshMoney();
            if (restoreFocus) state.panel.querySelector('[data-agreement-action="money-assumptions"], [data-agreement-action="money-remeasure"]')?.focus();
        }

        function ensurePanel() {
            if (state.panel) return state.panel;
            const panel = doc.createElement('section');
            panel.id = 'agreement-panel';
            panel.className = 'info-panel right-dock-panel right-screen-panel agreement-panel';
            panel.setAttribute('role', 'region');
            panel.setAttribute('aria-labelledby', 'agreement-panel-title');
            panel.innerHTML = `
                <div class="panel-header">
                    <div class="agreement-panel-heading-group"><span class="agreement-panel-kind"></span><h3 id="agreement-panel-title"></h3></div>
                    <button type="button" class="close-circle-btn close-circle-btn--lg close-button" data-agreement-action="close">×</button>
                </div>
                <div class="panel-body" data-agreement-region="body"></div>`;
            panel.addEventListener('click', onPanelClick);
            panel.addEventListener('input', onParcelSearch);
            panel.addEventListener('input', onCompensationEstimate);
            panel.addEventListener('keydown', onTabKeyDown);
            // Plan stats' prices changed: the Money tab counts again, without measuring again.
            win.addEventListener?.('cb:plan-assumptions', () => { if (state.money?.status === 'ready') refreshMoney(); });
            panel.addEventListener('pointerover', event => onInspectionHover(event, true));
            panel.addEventListener('pointerout', event => onInspectionHover(event, false));
            panel.addEventListener('focusin', event => onInspectionHover(event, true));
            panel.addEventListener('focusout', event => onInspectionHover(event, false));
            // The owners' card and the vote report their count after drawing, the vote once it is read.
            if (win.MutationObserver) new win.MutationObserver(() => syncDecisionCount(panel))
                .observe(panel, { subtree: true, attributes: true, attributeFilter: ['data-decision-count'] });
            (doc.getElementById('map-container') || doc.body).appendChild(panel);
            state.panel = panel;
            return panel;
        }

        function bodyHtml() {
            const agreement = state.agreement;
            const readOnly = !!state.readOnlyAgreement;
            const mapStatus = state.check ? statusOf(state.check) : null;
            const status = statusHtml({
                checking: state.checking, error: state.error, readOnly, published: !!(agreement && agreement.published),
                status: mapStatus,
                designTitles: new Map(((agreement && agreement.designs) || []).map(design => [idOf(design.proposalId), design.title || '']))
            });
            if (!agreement) return status;
            let ledger = { rows: [], sponsor: '', error: null };
            let persons = null;
            const counts = { inputs: (agreement.inputs?.parcels || []).length, outputs: (agreement.outputs || []).length };
            try {
                const computed = win.AgreementRecord.ledger(agreement);
                counts.persons = computed.parties.length;
                const sponsor = sponsorLine(computed.money);
                ledger = { rows: ledgerRows(computed), sponsor: sponsor ? sponsor.text : '', error: null };
                persons = personRows(agreement, computed.currency);
            } catch (error) {
                console.error(`[${new Date().toISOString()}] [AgreementPanel] the ledger of ${state.id} could not be computed`, error);
                ledger.error = error && error.message ? error.message : String(error);
            }
            const setup = win.ProposalApprovalSetup;
            const rule = ruleSummary(agreement.rule, t, setup && typeof setup.summaryText === 'function' ? setup.summaryText : null);
            const deadline = agreement.deadline ? format().formatDate(agreement.deadline) : '';
            const current = !!state.check && state.check.current === true && !state.checking && !state.error;
            const published = !!agreement.published;
            const binding = isBinding(agreement);
            // Agreement terms: a vote's rule and checks with no voting codes (community/voting.js isTerms).
            const terms = agreement.rule?.electorate === 'community' && !!win.CommunityVoting?.isTerms(agreement.consultation?.voting);
            // An agreement imported from its link whose pieces did not re-derive here keeps them by hash.
            const byHashOnly = (agreement.outputs || []).some(output => !output.geometry)
                ? `<p class="agreement-panel-note" data-agreement-rederive>${esc(readOnly
                    ? t('agreement.publish.readOnlyPieces', 'Its pieces are available by hash only in this read-only view.')
                    : t('agreement.publish.rederive', 'Its pieces are available by hash here. Their geometry depends on the plan and the source parcels.'))}</p>`
                : '';
            // Decisions holds everything about how the agreement is decided: its status, the funding
            // round, the owners' card or the vote, the chain, and the decision rule it is held to.
            const decision = (!published ? `<p class="agreement-panel-meta"><span class="cb-badge">${esc(t('designMemberships.draft', 'Draft'))}</span></p>` : '') + status
                + fundingTermsHtml(agreement)
                + publishedHtml({ published: agreement.published, remote: observedRemote(state.remote, chainView(agreement)?.chain), electorate: agreement.rule && agreement.rule.electorate, readOnly, consultation: community && agreement.consultation })
                + (community && agreement.rule?.electorate === 'community' ? '<section class="agreement-panel-section" data-community-consultation></section>' : '')
                + (terms ? `<p class="agreement-panel-note" data-agreement-terms><span class="cb-badge">${esc(t('agreement.terms.badge', 'Agreement terms'))}</span> ${esc(t('agreement.terms.note', 'Nobody is named to vote on these terms yet. Start a vote on these terms to give the residents their voting codes; the vote is a new agreement with the same plan and rule.'))}</p>` : '')
                + (voting && !terms && agreement.rule?.electorate === 'community' && agreement.consultation?.voting && agreement.published ? '<section class="agreement-panel-section" data-community-voting></section>' : '')
                + (binding ? chainHtml({ ...chainView(agreement), readOnly }) : nonBindingChainHtml(agreement.published))
                // Lens members decide a binding agreement; a vote is counted without them.
                + (binding && agreement.published?.cid && win.LensLinks ? `<p><a class="cb-link" target="_blank" rel="noopener" href="${esc(win.LensLinks.pageUrl({ agreement: agreement.published.cid, city: agreement.city }))}">${esc(t('lensWalk.follow', 'Follow the lens decision'))}</a></p>` : '')
                + ruleHtml(rule, deadline, t, { owners: agreement.rule?.electorate === 'owners', scheme: !!win.AgreementRecord.schemeOf(agreement.rule) })
                // A vote has no Persons tab: its compensated neighbours are terms of the vote, shown here.
                + (agreement.rule?.electorate === 'community' && (agreement.affected || []).length ? sectionHtml(t('agreement.neighbours.heading', 'Affected neighbours'), affectedTable(agreement, t, { interactive: true })) : '');
            const hasOutputs = (agreement.outputs || []).length > 0;
            const hasPeople = agreement.rule?.electorate === 'owners';
            const land = landSummary(agreement);
            const panels = { decision, ...(agreement.rule?.electorate === 'investors' ? {} : { inputs: landHtml(land, t) + inputsHtml(agreement) }),
                ...(hasOutputs ? { outputs: byHashOnly + outputsHtml(allocationLines(agreement), land, t) } : {}),
                ...(hasPeople ? { persons: outcomesHtml(ownerOutcomes(agreement), t)
                    + ((agreement.affected || []).length ? sectionHtml(t('agreement.neighbours.heading', 'Affected neighbours'), affectedTable(agreement, t, { interactive: true })) : '')
                    + ledgerHtml(ledger, t, { title: t('agreement.panel.ledger.byParty', 'By parcel party'), collapsible: true, open: true })
                    + personsHtml(persons, t, { title: t('agreement.panel.ledger.byPerson', 'By person'), collapsible: true }) } : {}),
                ...(hasMoney(agreement) ? { money: agreementMoneyHtml() } : {}) };
            if (!(state.tab in panels)) state.tab = 'decision';
            const hasCodeGuides = !!(agreement.plan && win.StreetCode?.claimedCodes(agreement.plan.content)?.some(set => set.neighbourGuides));
            const canEffects = !!(agreement.plan && win.PlanAnalysisControls && win.NeighbourEffectsAdvisor)
                ? (hasCodeGuides ? 'code' : win.NeighbourEffectsAdvisor.applies() ? 'ready' : 'pending')
                : false;
            return (win.CommunityConsultation ? win.CommunityConsultation.picturesHtml(state.remote) : '')
                // Under the picture, above the actions: a reader's summary of the agreement.
                + aboutHtml(agreement, designOf)
                + actionsHtml({ canPropose: current && !published, published, canBet: binding && agreement.rule.electorate !== 'investors' && betAvailable(agreement), canCounter: true, readOnly, terms,
                plan: agreement.plan ? { cid: agreement.plan.cid, title: agreement.plan.content?.title } : null, canEffects })
                + tabbedHtml(panels, state.tab, t, counts);
        }

        // The Decisions tab's (x/y): the decisions taken of those possible, as the owners' card
        // (proposals/approval-panel.js) or the vote (community/voting-ui.js) reports them in
        // data-decision-count. Without one the tab is plain Decisions.
        function syncDecisionCount(panel) {
            const tab = panel.querySelector('[data-agreement-properties-tab="decision"]');
            if (!tab) return;
            const count = panel.querySelector('[data-agreement-properties-panel="decision"] [data-decision-count]')?.getAttribute('data-decision-count') || '';
            const text = t('agreement.panel.tabs.decisions', 'Decisions') + (count ? ` (${count})` : '');
            if (tab.textContent !== text) tab.textContent = text;
        }

        function renderPanel() {
            const panel = ensurePanel();
            const active = doc.activeElement;
            const focusKey = state.agreement?.rule?.electorate === 'investors' && panel.contains(active)
                && ['data-agreement-action', 'data-agreement-boost-action', 'data-agreement-properties-tab', 'data-agreement-funding-wallet',
                    'data-agreement-list-unit', 'data-agreement-reserve-unit', 'data-agreement-schedule-unit',
                    'data-agreement-xray-unit', 'data-agreement-drawing-unit'].find(key => active.hasAttribute(key));
            const focusSelector = focusKey && `[${focusKey}="${CSS.escape(active.getAttribute(focusKey))}"]`;
            panel.querySelector('#agreement-panel-title').textContent = state.agreement ? titleOf(state.agreement) : t('agreement.panel.title', 'Agreement');
            panel.querySelector('.agreement-panel-kind').textContent = state.agreement?.rule?.electorate === 'investors'
                ? t('agreement.funding.title', 'Developer crowdfunding') : state.agreement?.rule?.electorate === 'community'
                    ? t('community.title', 'Nonbinding agreement') : t('agreement.panel.title', 'Agreement');
            const close = panel.querySelector('[data-agreement-action="close"]');
            const closeLabel = t('modal.common.close', 'Close');
            close.setAttribute('aria-label', closeLabel);
            close.title = closeLabel;
            panel.querySelector('[data-agreement-region="body"]').innerHTML = bodyHtml();
            panel.querySelectorAll('[data-agreement-parcels]').forEach(applyParcelTable);
            if (state.tab === 'money') ensureMoney();
            updateFundingClock(panel);
            if (state.chainBusy?.done) {
                const control = panel.querySelector(`[data-agreement-action="${state.chainBusy.action}"]`);
                if (control) win.BusyControl.track(control, state.chainBusy.done);
            }
            // The check's outcome for tests and styling; a matching agreement shows no status of its own.
            panel.setAttribute('data-agreement-check', state.readOnlyAgreement ? 'read-only' : state.error ? 'error'
                : state.checking || !state.check ? 'checking' : state.check.current ? 'current' : 'stale');
            // Which proposed agreement it shows, and the index's status of it, for tests and styling.
            const proposedCid = state.agreement?.published?.cid ? idOf(state.agreement.published.cid) : '';
            panel.setAttribute('data-agreement-cid', proposedCid);
            const observed = state.agreement?.published ? observedRemote(state.remote, chainView(state.agreement)?.chain) : null;
            panel.setAttribute('data-agreement-remote', observed && !observed.loading && !observed.error ? observed.status || '' : '');
            if (state.inspectedKey) panel.querySelectorAll('[data-agreement-inspect]').forEach(button => {
                button.setAttribute('aria-pressed', String(`${button.dataset.agreementInspect}:${button.dataset.agreementObjectId}` === state.inspectedKey));
            });
            community?.render(panel.querySelector('[data-community-consultation]'), state.agreement);
            voting?.render(panel.querySelector('[data-community-voting]'), state.agreement);
            // The owners' decisions on a proposed agreement (proposals/approval-panel.js).
            const slot = panel.querySelector('[data-approval-card-slot]');
            if (slot && win.ProposalApprovalPanel) {
                win.ProposalApprovalPanel.setStatus(state.id, observedRemote(state.remote, chainView(state.agreement)?.chain)?.status, state.readOnlyAgreement);
                win.ProposalApprovalPanel.render(slot, state.id, state.readOnlyAgreement);
            }
            syncDecisionCount(panel);
            const mounted = mountBoost(panel);
            panel.classList.add('visible');
            doc.body.classList.add('agreement-panel-open');
            if (focusSelector) {
                const id = state.id;
                Promise.resolve(mounted).then(() => {
                    if (state.id === id && doc.activeElement === doc.body) panel.querySelector(focusSelector)?.focus({ preventScroll: true });
                });
            }
        }

        // Shared with 3D apartment reservations and Lists' funding progress.
        const ensureBoostScripts = () => win.ensureOptionalTool('agreementFunding');

        function updateFundingClock(panel) {
            if (countdownTimer !== null) win.clearTimeout(countdownTimer);
            countdownTimer = null;
            const meter = panel.querySelector('[data-agreement-funding-time-meter]');
            if (!meter) return;
            const agreement = state.readOnlyAgreement || state.agreement;
            const countdown = fundingCountdown(agreement.deadline, state.chain?.value?.status || agreement.onchain?.status);
            if (!countdown) return;
            meter.value = countdown.value;
            meter.setAttribute('aria-valuetext', countdown.text);
            panel.querySelector('[data-agreement-funding-time]').textContent = countdown.text;
            if (countdown.delay === null) {
                panel.querySelectorAll('[data-agreement-boost-action="boost"],[data-agreement-reserve-unit],[data-agreement-list-unit]').forEach(button => { button.hidden = true; });
                return;
            }
            countdownTimer = win.setTimeout(() => {
                if (isOpen() && meter.isConnected) updateFundingClock(panel);
            }, countdown.delay);
        }

        function mountBoost(panel) {
            const slot = panel.querySelector('[data-agreement-boost-slot]');
            const value = state.chain && state.chain.value;
            const agreement = state.readOnlyAgreement || state.agreement;
            if (!slot || !agreement || (!value && !agreement.funding?.apartments)) return;
            return ensureBoostScripts().then(() => {
                if (!slot.isConnected || (state.readOnlyAgreement || state.agreement) !== agreement) return;
                if (!value) { win.AgreementBoost.mountDraft(slot, agreement); return; }
                const meter = panel.querySelector('[data-agreement-funding-amount-meter]');
                const caption = panel.querySelector('[data-agreement-funding-goal]');
                function onFundingTotal(amount, released) {
                    const raised = fundingAmountView(agreement.funding.targetUsdcAtomic, amount);
                    if (raised.value === null) meter.removeAttribute('value');
                    else meter.setAttribute('value', raised.value);
                    caption.textContent = raised.text + (released ? t('agreement.boost.releasedSuffix', ', released to the sponsor') : '');
                    meter.setAttribute('aria-valuetext', caption.textContent);
                }
                win.AgreementBoost.mount(slot, { agreement, chainStatus: value.status, onFundingTotal: meter ? onFundingTotal : null });
            }).catch(error => {
                console.error(`[${new Date().toISOString()}] [AgreementPanel] Boost could not be loaded`, error);
                if (slot.isConnected) slot.textContent = t('agreement.boost.unavailable', 'Boost is unavailable: {{reason}}', { reason: error.message });
            });
        }

        // ---- the chain (M3) ----------------------------------------------------------------------

        // The markets offer a bet on this agreement: on an EVM chain with agreement markets, its own
        // market dialog (EvmMarketDialog), also after it ended, to settle, collect and reclaim; on Solana
        // the Bets sheet (window.AgreementBets, js/bets/) while it is live.
        function betAvailable(agreement) {
            if (familyOf(agreement) === 'evm') {
                const ref = agreement ? bridgeOn(agreement)?.onchainRef(agreement) : null;
                return Boolean(win.EvmMarketDialog && ref && state.chain && state.chain.account === ref.account && state.chain.markets === true);
            }
            const status = observedRemote(state.remote, chainView(agreement)?.chain)?.status;
            if (['executed', 'cancelled', 'expired'].includes(status)) return false;
            const bets = win.AgreementBets;
            if (!bets || typeof bets.available !== 'function' || !agreement) return false;
            try {
                return bets.available(agreement) === true;
            } catch (error) {
                console.error(`[${new Date().toISOString()}] [AgreementPanel] AgreementBets.available failed for ${agreement.id}`, error);
                return false;
            }
        }

        // The lens a mint of this agreement names (AgreementBridge.mintLenses): the rule's members and
        // threshold, or for a community rule the first member configured in the lens settings (LensPicker).
        function mintLensesOf(agreement) {
            const configured = win.LensPicker && typeof win.LensPicker.getEntries === 'function' ? win.LensPicker.getEntries() : [];
            return bridgeOn(agreement).mintLenses(agreement, configured);
        }

        // Everything the "On chain" section shows (chainHtml), from the record, the connected wallet,
        // the account read back and the index's row.
        function chainView(agreement) {
            const family = familyOf(agreement);
            const bridge = bridgeOn(agreement);
            if (!agreement || !agreement.published || !bridge) return null;
            const wallet = bridge.connectedWallet();
            const ref = bridge.onchainRef(agreement);
            const deadlineMs = agreement.deadline ? Date.parse(agreement.deadline) : NaN;
            const chain = ref && state.chain && state.chain.account === ref.account ? state.chain : (ref ? { loading: true } : null);
            const attestation = chain && chain.attestation ? chain.attestation : null;
            let actions = null;
            if (chain && chain.value) {
                try {
                    actions = bridge.chainActions(chain.value, { wallet, attestation, escrow: chain.escrow || null });
                } catch (error) {
                    console.error(`[${new Date().toISOString()}] [AgreementPanel] the chain actions of ${agreement.id} could not be worked out`, error);
                }
            }
            return {
                published: agreement.published,
                family,
                sponsor: agreement.published.sponsor || null,
                ref,
                wallet,
                lenses: ref ? [] : mintLensesOf(agreement).lenses,
                electorate: agreement.rule && agreement.rule.electorate,
                deadlinePassed: Number.isFinite(deadlineMs) && deadlineMs <= Date.now(),
                chain,
                actions,
                attestation,
                busy: state.chainBusy
            };
        }

        // Reads the minted account again (the chain is the truth), and while its decision is pending
        // reads the contribution escrow (an unconfirmed funding target) and asks the lens members that
        // have not confirmed yet for their decision (AgreementBridge.findAttestation); a newer read wins.
        async function readChain(agreement) {
            const bridge = agreement ? bridgeOn(agreement) : null;
            const ref = bridge ? bridge.onchainRef(agreement) : null;
            if (!ref) {
                state.chain = null;
                return;
            }
            const id = agreement.id;
            const token = ++state.chainToken;
            const current = () => state.id === id && token === state.chainToken;
            const previous = state.chain?.account === ref.account ? state.chain.value : null;
            const terminal = previous && ['Executed', 'Cancelled', 'Expired'].includes(previous.status) ? previous : null;
            state.chain = { account: ref.account, loading: true, value: terminal, error: null, attestation: null, lensError: null };
            if (isOpen() && state.id === id) renderPanel();
            let value = null;
            try {
                value = await bridge.read(agreement);
                if (!current()) return;
                if (terminal) value = terminal;
                state.chain = { account: ref.account, loading: false, value, error: null, attestation: null, lensError: null };
                const amounts = value ? bridge.amountsOf(value) : null;
                log(`${id}: ${ref.account} on ${bridge.networkName(ref)} is ${value ? `${value.status}, decision ${value.decision}, escrow ${amounts.escrow}/${amounts.required} ${bridge.native.symbol} base units` : 'not on chain'}`);
            } catch (error) {
                if (!current()) return;
                console.warn(`[${new Date().toISOString()}] [AgreementPanel] ${ref.account} could not be read`, error);
                state.chain = { account: ref.account, loading: false, value: terminal, error: (error && error.message) || String(error), attestation: null, lensError: null };
            }
            // Whether the agreement's EVM chain has agreement markets, for the Bet action (betAvailable).
            if (familyOf(agreement) === 'evm') {
                try {
                    const markets = Boolean(await bridge.marketContractsOf(ref.chainId));
                    if (!current()) return;
                    state.chain = { ...state.chain, markets };
                } catch (error) {
                    if (!current()) return;
                    console.warn(`[${new Date().toISOString()}] [AgreementPanel] the market contracts of ${bridge.networkName(ref)} could not be read`, error);
                }
            }
            if (isOpen() && state.id === id) renderPanel();
            if (!value || value.status !== 'Active' || value.decision !== 'Pending') return;
            if (value.requiredFunding > 0n && !value.fundingMet) {
                try {
                    await ensureBoostScripts();
                    const { escrow } = await bridge.donations(agreement);
                    if (!current()) return;
                    state.chain = { ...state.chain, escrow };
                } catch (error) {
                    if (!current()) return;
                    console.warn(`[${new Date().toISOString()}] [AgreementPanel] the contribution escrow of ${id} could not be read`, error);
                }
            }
            if ((value.lensConfirmed || []).length >= value.lensThreshold) {
                if (isOpen() && state.id === id) renderPanel();
                return;
            }
            try {
                const found = await bridge.findAttestation(agreement, value);
                if (!current()) return;
                state.chain = { ...state.chain, attestation: found ? found.address : null };
            } catch (error) {
                if (!current()) return;
                console.warn(`[${new Date().toISOString()}] [AgreementPanel] the lens decision of ${id} could not be looked up`, error);
                state.chain = { ...state.chain, lensError: (error && error.message) || String(error) };
            }
            if (isOpen() && state.id === id) renderPanel();
        }

        // Reads the account when it is not the one read already: on open, after a mint, after the
        // index's record of a mint made elsewhere is adopted. A non-binding agreement has none.
        function syncChain(agreement) {
            const bridge = isBinding(agreement) ? bridgeOn(agreement) : null;
            const ref = bridge ? bridge.onchainRef(agreement) : null;
            if (!ref) {
                state.chain = null;
                return;
            }
            if (state.chain && state.chain.account === ref.account) return;
            readChain(agreement);
        }

        // The index is the usual lookup of the chain account: its record of a mint this device does not
        // know is kept here, and a mint made here that it lacks is sent to it again.
        function reconcileOnchain(id, indexed) {
            const agreement = store().get(id);
            const bridge = agreement ? bridgeOn(agreement) : null;
            if (!agreement || !agreement.published || !isBinding(agreement) || !bridge) return;
            const local = bridge.onchainRef(agreement);
            const remote = indexed ? bridge.onchainRef({ onchain: indexed }) : null;
            try {
                if (remote && !local) {
                    log(`${id}: the index records its mint at ${remote.account} (${bridge.networkName(remote)}); keeping it here`);
                    win.AgreementSync.adoptOnchain(id, indexed);
                } else if (local && !remote) {
                    log(`${id}: the index lacks its mint at ${local.account}; sending it again`);
                    win.AgreementSync.recordOnchain(id, bridge.pointerOf(local, agreement.onchain.signature || null))
                        .catch(error => console.warn(`[${new Date().toISOString()}] [AgreementPanel] the index still lacks the mint of ${id}`, error));
                }
            } catch (error) {
                console.warn(`[${new Date().toISOString()}] [AgreementPanel] the mint record of ${id} could not be reconciled`, error);
            }
        }

        // The index's row of a proposed agreement: its status, its chain record and the relay's
        // decisions on it. Read once per open, after Propose and after each chain action; a later
        // render reuses it.
        async function readRemote(agreement, { force = false } = {}) {
            const cid = agreement && agreement.published ? agreement.published.cid : null;
            if (!cid || (!force && state.remote && state.remote.cid === cid)) return;
            const id = agreement.id;
            const readOnly = state.readOnlyAgreement === agreement;
            // Where it is read from (chain/read-source.js): named on the panel unless it is our server alone.
            const reading = win.ReadSource;
            const sourceLabel = reading.get() === 'server' ? null : reading.label();
            state.remote = { cid, loading: true, status: null, error: null, onchain: null, sourceLabel };
            try {
                const row = await win.AgreementSync.fetchAgreement(cid);
                if (state.id !== id) return;
                const onchain = row.onchain && typeof row.onchain === 'object' ? row.onchain : null;
                let gateway = null;
                try { gateway = row.gateway ? new URL(row.gateway).host : null; } catch (_) { gateway = row.gateway; }
                state.remote = { cid, loading: false, status: row.status, error: null, onchain,
                    screenshotPairUrl: row.screenshotPairUrl, screenshotUrl: row.screenshotUrl,
                    sourceLabel, readFrom: row.readFrom, readFromLabel: reading.label(row.readFrom), gateway,
                    serverError: row.readErrors?.server || null, serverLabel: reading.label('server') };
                if (!readOnly) reconcileOnchain(id, onchain);
            } catch (error) {
                if (state.id !== id) return;
                console.warn(`[${new Date().toISOString()}] [AgreementPanel] the published copy of ${cid} could not be read from ${reading.get()}`, error);
                state.remote = { cid, loading: false, status: null, error: (error && error.message) || String(error), onchain: null, sourceLabel };
            }
            // Other owners' decisions come from the relay for a read-only view too.
            if (win.ProposalApprovalPanel && agreement.rule?.electorate === 'owners') {
                win.ProposalApprovalPanel.setStatus(id, observedRemote(state.remote, state.chain)?.status, readOnly ? agreement : null);
                win.ProposalApprovalPanel.sync(id);
            }
            if (isOpen() && state.id === id) renderPanel();
        }

        // Reads the agreement again and checks it against the map; a newer call wins.
        async function refresh(token = ++state.token) {
            const id = state.id;
            try {
                const agreement = state.readOnlyAgreement || store().get(id);
                if (token !== state.token) return;
                if (!agreement) {
                    log(`${id} is no longer on this device`);
                    close();
                    return;
                }
                state.agreement = agreement;
                const readOnly = state.readOnlyAgreement === agreement;
                state.checking = true;
                state.error = null;
                renderPanel();
                readRemote(agreement);
                community?.load(agreement);
                syncChain(agreement);
                if (readOnly) {
                    state.check = null;
                    state.checking = false;
                    state.error = null;
                    renderPanel();
                    return;
                }
                const check = await checkAgreement(agreement);
                if (token !== state.token) return;
                state.check = check;
                state.checking = false;
                renderPanel();
                log(`${id}: ${check.current ? 'matches the map' : `no longer matches the map (${check.reasons.map(reason => reason.code).join(', ')})`}`);
            } catch (error) {
                if (token !== state.token) return;
                console.error(`[${new Date().toISOString()}] [AgreementPanel] ${id} could not be checked`, error);
                state.error = error && error.message ? error.message : String(error);
                state.checking = false;
                renderPanel();
            }
        }

        // A failed action surfaces as a notice.
        function report(what, error) {
            console.error(`[${new Date().toISOString()}] [AgreementPanel] ${what}`, error);
            const text = (error && error.message) || String(error);
            if (typeof win.showEphemeralMessage === 'function') win.showEphemeralMessage(text, 6000, 'error');
        }

        async function edit() {
            const id = state.id, planCid = state.agreement?.plan?.cid;
            try {
                await win.AgreementDialog.open({ agreementId: id, preserveContext: true });
            } catch (error) {
                report(`editing ${id} failed`, error);
                return;
            }
            const saved = store().get(id);
            if (saved?.plan?.cid && saved.plan.cid !== planCid) { await win.ClickStack.showAgreement(saved); return; }
            if (state.id === id && isOpen()) refresh();
            if (win.ThreeClickStack?.isOpen()) win.ThreeClickStack.restoreFocus();
            else win.ClickStack?.restoreFocus();
        }

        // The scheme guide for this agreement: its pinned scheme (or the catalogue's first one to
        // compare with); the picker reads the agreement against any other scheme, and the dialog's
        // button drafts a counter-agreement under the picked one.
        function schemeGuide() {
            const agreement = state.agreement, api = win.AgreementRecord;
            const regimes = win.ProposalApprovalRegimes, words = win.ProposalApprovalText, setup = win.ProposalApprovalSetup;
            if (!agreement || !regimes || !words || !setup) return;
            const template = api.schemeOf(agreement.rule) || regimes.latest(regimes.list()[0].id);
            const guideFor = scheme => {
                try {
                    const ledger = api.ledger(agreement), result = api.schemeCheck(agreement, scheme);
                    const label = key => {
                        const party = ledger.parties.find(row => row.ownerKey === key);
                        return party?.parcelId ? t('agreement.party.parcelOwners', 'Owner(s) of parcel {{parcelId}}', { parcelId: party.parcelId }) : party?.displayName || key;
                    };
                    const rights = agreement.rule?.approvalConfig?.rights;
                    return { ledger, persons: rights ? personsApi().personPositions(agreement, rights) : null,
                        rules: result?.check.rules || [], check: result ? { ok: result.check.ok, lines: result.check.rules.map(rule => ({ ok: rule.ok, text: words.checkLines({ rules: [rule] }, t, label)[0] })) } : null };
                } catch (error) {
                    log(`the scheme check of ${state.id} against ${scheme.id} failed: ${error.message}`);
                    return { ledger: null, rules: [], check: null };
                }
            };
            const schemeStatus = {};
            regimes.list().forEach(scheme => { try { schemeStatus[scheme.id] = api.schemeCheck(agreement, scheme).check.ok; } catch (_) { /* unmarked */ } });
            setup.openSchemeGuide({ template, ...guideFor(template), currency: agreement.money?.currency || '',
                schemeStatus, guideFor, action: { label: t('proposalDrafts.approval.guide.counterWith', 'Counter-agreement with this scheme'), run: scheme => counter(scheme) } });
        }

        // A counter-agreement: a new draft from this agreement's plan and terms (AgreementDialog
        // `from`), under `scheme` when the guide chose one; the saved draft opens in the stack.
        async function counter(scheme = null) {
            const id = state.id;
            let saved;
            try {
                saved = await win.AgreementDialog.open({ from: state.agreement, scheme, preserveContext: true });
            } catch (error) {
                report(`countering ${id} failed`, error);
                return;
            }
            if (saved?.id) await win.ClickStack.showAgreement(store().get(saved.id) || saved);
        }

        // Propose (agreement-sync.js): publishes the designs and the agreement, then copies the link.
        // Mint and fund follow in this panel, so no box opens over it: Share sits beside the CID.
        async function propose() {
            const id = state.id;
            let proposed = false;
            try {
                const { cid, link } = await win.AgreementSync.publishAgreement(id);
                log(`${id} proposed as ${cid}`);
                proposed = true;
                state.remote = null;
                // The address named the draft by its local id: now it names the proposed agreement.
                win.SelectionAddress?.rename('agreements', id, cid);
                if (await win.DesignSync.copyLink(link)) {
                    win.showEphemeralMessage(t('agreement.publish.linkCopied', 'Agreement proposed. Its link is copied.'), 5000, 'success');
                } else {
                    win.showEphemeralMessage(t('agreement.publish.proposedAt', 'Agreement proposed: {{link}}', { link }), 9000, 'success');
                }
            } catch (error) {
                if (error && error.cancelled) return;
                report(`proposing ${id} failed`, error);
            }
            if (state.id === id && isOpen()) refresh();
            // Stamping the author gives its designs, and so its plan, new revisions: the click stack
            // built on the old plan lets the panel go. Open the proposed agreement on its own plan.
            else if (proposed && !isOpen()) await open(id).catch(error => report(`opening ${id} after proposing failed`, error));
        }

        // Share: the agreement's link, copied, in the Share box (Post on X, the device's Share…).
        // The before / after picture at the dialog's full width.
        function enlargePicture(button) {
            const source = button.querySelector('img');
            if (!source || !win.CbDialog) return;
            const image = doc.createElement('img');
            image.src = source.currentSrc || source.src;
            image.alt = source.alt;
            win.CbDialog.open({ title: source.alt, size: 'xl', className: 'community-pictures-dialog', body: image,
                actions: [], closeLabel: t('modal.common.close', 'Close'), closeOnBackdrop: true, closeOnEscape: true });
        }

        async function share() {
            const agreement = state.agreement;
            if (!agreement || !agreement.published) return;
            const link = win.AgreementSync.agreementLink(agreement.published.cid, { city: agreement.city });
            await win.ShareDialog.open({ kind: 'agreement', title: agreement.title, link });
        }

        // ---- chain actions -----------------------------------------------------------------------

        const notice = (text, tone = 'success', ms = 5000) => win.showEphemeralMessage(text, ms, tone);
        // A wallet's "user rejected" is the person changing their mind, not a failure.
        const rejectedInWallet = error => !!error && (error.code === 4001 || /user rejected|rejected the request|user denied/i.test(String(error.message || '')));

        // Runs one chain action: the section names its phase and every chain button waits until it
        // ends; the account and the index's row are read again afterwards, whatever happened.
        async function runChain(action, work) {
            if (state.chainBusy) return;
            const id = state.id;
            let finish;
            const done = new Promise(resolve => { finish = resolve; });
            state.chainBusy = { action, phase: 'preparing', done };
            renderPanel();
            const onStatus = ({ state: phase, detail = null }) => {
                if (state.id !== id || !state.chainBusy || !CHAIN_PHASE[phase]) return;
                state.chainBusy.phase = phase;
                state.chainBusy.detail = detail;
                const line = state.panel && state.panel.querySelector('[data-agreement-chain-busy]');
                if (line) line.textContent = CHAIN_PHASE[phase](t, detail);
                else renderPanel();
            };
            try {
                await work(onStatus, (phase, detail = null) => onStatus({ state: phase, detail }));
            } catch (error) {
                if (rejectedInWallet(error)) log(`${action} on ${id}: declined in the wallet`);
                else if (error?.cancelled) log(`${action} on ${id}: cancelled`);
                else report(`${action} on ${id} failed`, error);
            } finally {
                try {
                    const agreement = state.id === id && (state.readOnlyAgreement || store().get(id));
                    if (agreement) {
                        state.agreement = agreement;
                        await Promise.all([readChain(agreement), readRemote(agreement, { force: true })]);
                    }
                } finally {
                    finish();
                    if (state.id === id) { state.chainBusy = null; renderPanel(); }
                }
            }
        }

        // What the program fixes at create beyond the agreement itself: the escrow execution needs and
        // the account the escrow is released to (the sponsor's wallet unless another is given), in the
        // native currency and addresses of the agreement's chain.
        // Resolves { required (lamports or wei), payout } or null when cancelled.
        function askMintTerms(agreement, lens) {
            const members = lens.lenses;
            const family = familyOf(agreement);
            const bridge = bridgeOn(agreement);
            return new Promise(resolve => {
                const sponsor = agreement.published.sponsor;
                const body = doc.createElement('div');
                body.className = 'agreement-mint';
                body.innerHTML = `<p class="agreement-panel-meta">${esc(t('agreement.chain.mint.intro', 'Minting commits this agreement’s CID to {{chain}} at its sponsor’s address. Its lens attests the decision; executing it then releases the escrow to the payout account.', { chain: CHAIN_NAME[family] }))}</p>`
                    + '<dl class="agreement-panel-facts">'
                    + `<div><dt>${esc(t('agreement.chain.facts.lens', 'Lens'))}</dt><dd>${lensSummaryHtml({ members, threshold: lens.lensThreshold, sponsor })}</dd></div>`
                    + `<div><dt>${esc(t('agreement.chain.facts.deadline', 'Deadline'))}</dt><dd>${esc(agreement.deadline ? format().formatDateTime(agreement.deadline) : t('agreement.chain.noDeadline', 'None'))}</dd></div>`
                    + '</dl>'
                    + `<label class="agreement-mint__field"><span>${esc(t('agreement.chain.mint.required', 'Escrow needed to execute ({{unit}})', { unit: bridge.native.symbol }))}</span>`
                    + '<input type="text" inputmode="decimal" autocomplete="off" data-agreement-mint-required value="0"></label>'
                    + `<p class="agreement-panel-hint">${esc(t('agreement.chain.mint.requiredHint', 'Execution waits until the escrow holds this much; 0 needs none. The sponsor funds the escrow after minting.'))}</p>`
                    + `<label class="agreement-mint__field"><span>${esc(t('agreement.chain.mint.payout', 'Payout account'))}</span>`
                    + `<input type="text" autocomplete="off" spellcheck="false" data-agreement-mint-payout value="${esc(sponsor)}"></label>`
                    + `<p class="agreement-panel-hint">${esc(t('agreement.chain.mint.payoutHint', 'Receives the whole escrow when the agreement executes.'))}</p>`
                    + '<p class="agreement-panel-note agreement-panel-note--danger" role="alert" data-agreement-mint-error hidden></p>';
                let settled = false;
                const finish = value => {
                    if (settled) return;
                    settled = true;
                    resolve(value);
                };
                const dialog = win.CbDialog.open({
                    title: t('agreement.chain.mint.title', 'Mint the agreement'),
                    size: 'sm',
                    className: 'agreement-mint-dialog',
                    body,
                    onClose: () => finish(null),
                    actions: [
                        { id: 'cancel', label: t('common.cancel', 'Cancel'), role: 'secondary' },
                        {
                            id: 'mint', label: t('agreement.chain.actions.mint', 'Mint'), role: 'primary', keepOpen: true,
                            onClick: api => {
                                const error = body.querySelector('[data-agreement-mint-error]');
                                const typed = format().parseDecimal(body.querySelector('[data-agreement-mint-required]').value);
                                const required = typed === null ? 0n : bridge.fromNative(typed, { allowZero: true });
                                const payout = body.querySelector('[data-agreement-mint-payout]').value.trim();
                                const problem = required === null
                                    ? t('agreement.chain.errors.amount', 'Enter an amount of {{unit}}, such as 0.5.', { unit: bridge.native.symbol })
                                    : (win.LensCore.keyFamily(payout) !== family ? t('agreement.chain.errors.payout', 'The payout account must be a {{chain}} address.', { chain: CHAIN_NAME[family] }) : null);
                                if (problem) {
                                    error.textContent = problem;
                                    error.hidden = false;
                                    return;
                                }
                                finish({ required, payout });
                                api.close('mint');
                            }
                        }
                    ]
                });
                if (!dialog) finish(null);
            });
        }

        // When our server cannot pin the mint's content (Flow 2, courier 2): the sponsor's own Pinata key,
        // remembered in this browser only if they choose. Resolves { jwt, remember } or null when cancelled.
        function askOwnKey(reason) {
            return new Promise(resolve => {
                const remembered = win.IpfsOwnKey.rememberedKey();
                const body = doc.createElement('div');
                body.className = 'agreement-mint';
                body.innerHTML = `<p class="agreement-panel-meta">${esc(reason)}</p>`
                    + `<p class="agreement-panel-meta">${esc(t('agreement.chain.ownKey.intro', 'You can pin it with your own Pinata key instead. Create a key in Pinata limited to pinning files. The key is sent only to Pinata, from this browser.'))}</p>`
                    + `<label class="agreement-mint__field"><span>${esc(t('agreement.chain.ownKey.key', 'Pinata JWT'))}</span>`
                    + `<input type="password" autocomplete="off" spellcheck="false" data-agreement-own-key value="${esc(remembered || '')}"></label>`
                    + `<label class="agreement-mint__check"><input type="checkbox" data-agreement-own-key-remember${remembered ? ' checked' : ''}> <span>${esc(t('agreement.chain.ownKey.remember', 'Remember the key in this browser'))}</span></label>`
                    + '<p class="agreement-panel-note agreement-panel-note--danger" role="alert" data-agreement-own-key-error hidden></p>';
                let settled = false;
                const finish = value => {
                    if (settled) return;
                    settled = true;
                    resolve(value);
                };
                const dialog = win.CbDialog.open({
                    title: t('agreement.chain.ownKey.title', 'Pin with your own key'),
                    size: 'sm',
                    className: 'agreement-own-key-dialog',
                    body,
                    onClose: () => finish(null),
                    actions: [
                        { id: 'cancel', label: t('common.cancel', 'Cancel'), role: 'secondary' },
                        {
                            id: 'pin', label: t('agreement.chain.ownKey.pin', 'Pin and mint'), role: 'primary', keepOpen: true,
                            onClick: api => {
                                const jwt = body.querySelector('[data-agreement-own-key]').value.trim();
                                if (!jwt) {
                                    const error = body.querySelector('[data-agreement-own-key-error]');
                                    error.textContent = t('agreement.chain.ownKey.missing', 'Paste the JWT of your Pinata key.');
                                    error.hidden = false;
                                    return;
                                }
                                finish({ jwt, remember: body.querySelector('[data-agreement-own-key-remember]').checked });
                                api.close('pin');
                            }
                        }
                    ]
                });
                if (!dialog) finish(null);
            });
        }

        // Mint (the sponsor): the content goes on IPFS first, pinned by our server or, when it cannot, with
        // the sponsor's own Pinata key (askOwnKey); no wallet prompt until a provider confirmed every CID.
        // Then anchor the input parcels that have none and create the account (one wallet approval where
        // the wallet signs several transactions at once), mirror it into the index and keep it here.
        async function mint() {
            const id = state.id;
            const agreement = state.agreement;
            if (!agreement || !agreement.published) return;
            const lens = mintLensesOf(agreement);
            const terms = agreement.rule?.electorate === 'investors' ? { required: 0n, payout: agreement.published.sponsor } : await askMintTerms(agreement, lens);
            const bridge = bridgeOn(agreement);
            if (!terms || state.id !== id) return;
            const subject = state.readOnlyAgreement || id;
            await runChain('mint', async (onStatus, phase) => {
                phase('pinning');
                try {
                    await win.AgreementSync.prepareMintContent(subject);
                } catch (error) {
                    if (!error?.ownKey) throw error;
                    const key = await askOwnKey(error.message);
                    if (!key) throw Object.assign(new Error('The sponsor did not pin with their own key.'), { cancelled: true });
                    win.IpfsOwnKey.rememberKey(key.remember ? key.jwt : null);
                    phase('pinningOwnKey');
                    await win.AgreementSync.pinWithOwnKey(subject, key.jwt, { onProgress: progress => phase('pinningOwnKey', progress) });
                }
                phase('preparing');
                const minted = await bridge.mint({ agreement, lenses: lens.lenses, lensThreshold: lens.lensThreshold, required: terms.required, payout: terms.payout, onStatus });
                phase('indexing');
                try {
                    await win.AgreementSync.recordOnchain(subject, bridge.pointerOf(minted, minted.signature));
                    // Input parcels whose id cannot seed an anchor are named; the mint itself went through.
                    const skipped = (minted.inputAnchors?.skipped || []).map(row => row.parcelId);
                    if (skipped.length) notice(t('agreement.chain.anchorsSkipped', 'Agreement minted. No anchor could be minted for these input parcels, because their ids are longer than an anchor allows: {{parcels}}', { parcels: skipped.join(', ') }), 'warning', 9000);
                    else notice(t('agreement.chain.minted', 'Agreement minted.'));
                } catch (error) {
                    if (!error || !error.kept) throw error;
                    notice(t('agreement.chain.mintedNotIndexed', 'Agreement minted, but the server did not record it: {{reason}}', { reason: error.message }), 'warning', 9000);
                }
            });
        }

        // Propose again with the connected wallet as the sponsor: a new agreement, opened in its place.
        async function repropose() {
            const id = state.id;
            try {
                const { id: copyId, cid, link } = await win.AgreementSync.proposeAgain(id);
                log(`${id} proposed again as ${copyId} (${cid})`);
                if (await win.DesignSync.copyLink(link)) notice(t('agreement.chain.reproposed', 'Proposed again as a new agreement. Its link is copied.'));
                else notice(t('agreement.publish.proposedAt', 'Agreement proposed: {{link}}', { link }), 'success', 9000);
                await open(copyId);
            } catch (error) {
                if (error && error.cancelled) return;
                report(`proposing ${id} again failed`, error);
            }
        }

        // Fund (the sponsor): an amount prompt, proposing what the escrow still lacks.
        async function fund() {
            const id = state.id;
            const agreement = state.agreement;
            const value = state.chain && state.chain.value;
            if (!agreement || !value) return;
            const intent = win.ApprovalLink?.parse(win.location);
            const requestedAmount = intent?.target === agreement.published?.cid ? intent.params.amount : null;
            const family = familyOf(agreement);
            const bridge = bridgeOn(agreement);
            const { escrow, required } = bridge.amountsOf(value);
            const lacking = required > escrow ? required - escrow : 0n;
            const readAmount = text => {
                const typed = format().parseDecimal(text);
                return typed === null ? null : bridge.fromNative(typed);
            };
            const answer = await win.CbDialog.prompt(t('agreement.chain.fundPrompt', 'How much {{unit}} should the escrow receive from the sponsor’s wallet?', { unit: bridge.native.symbol }), {
                title: t('agreement.chain.actions.fund', 'Fund'),
                defaultValue: requestedAmount || (lacking > 0n ? format().formatNumber(bridge.toNative(lacking), { maxFractionDigits: 9 }) : ''),
                placeholder: format().formatNumber(0.5, { maxFractionDigits: 1 }),
                okText: t('agreement.chain.actions.fund', 'Fund'),
                validate: text => readAmount(text) !== null
            });
            if (answer === null || state.id !== id) return;
            const amount = readAmount(answer);
            await runChain('fund', async onStatus => {
                await bridge.fund({ agreement, amount, onStatus });
                notice(t('agreement.chain.funded', 'The escrow received {{amount}}.', { amount: nativeText(family, amount) }));
            });
        }

        // Confirm funding (anyone): the program checks the contribution escrow against the target.
        async function confirmFunding() {
            const agreement = state.agreement;
            if (!agreement) return;
            await runChain('confirm-funding', async onStatus => {
                await ensureBoostScripts();
                await bridgeOn(agreement).confirmFunding({ agreement, onStatus });
                notice(t('agreement.chain.fundingConfirmed', 'Funding target confirmed on chain.'));
            });
        }

        // Record decision (anyone): the lens's attestation its member lists (readChain).
        async function attest() {
            const agreement = state.agreement;
            const attestation = state.chain && state.chain.attestation;
            if (!agreement || !attestation) return;
            await runChain('attest', async onStatus => {
                await bridgeOn(agreement).attest({ agreement, attestation, onStatus });
                notice(t('agreement.chain.attested', 'Decision recorded: the rule is satisfied.'));
            });
        }

        // Execute (anyone): the escrow goes to the payout account.
        async function execute() {
            const agreement = state.agreement;
            if (!agreement) return;
            await runChain('execute', async onStatus => {
                await bridgeOn(agreement).execute({ agreement, onStatus });
                notice(agreement.rule?.electorate === 'investors' ? t('agreement.funding.executed', 'Agreement executed. Contributions can be released to the developer.')
                    : t('agreement.chain.executed', 'Agreement executed: the escrow went to its payout account.'));
            });
        }

        // The terms every summary of this agreement reads: its ledger rows and persons, the rule in words,
        // the deadline and the lens members by their directory names.
        async function recordTerms(agreement) {
            let ledger = { rows: [], sponsor: '', error: null };
            let persons = null;
            try {
                const computed = win.AgreementRecord.ledger(agreement);
                const sponsor = sponsorLine(computed.money);
                ledger = { rows: ledgerRows(computed), sponsor: sponsor ? sponsor.text : '', error: null };
                persons = personRows(agreement, computed.currency);
            } catch (error) {
                ledger.error = error && error.message ? error.message : String(error);
            }
            const setup = win.ProposalApprovalSetup;
            const rule = ruleSummary(agreement.rule, t, setup && typeof setup.summaryText === 'function' ? setup.summaryText : null);
            const keys = (agreement.rule?.lens || []).map(entry => idOf(entry && typeof entry === 'object' ? entry.address : entry)).filter(Boolean);
            let members = [];
            try { members = (await win.LensPicker.loadDirectory()).members || []; } catch (_) { members = []; }
            const lens = keys.map(key => ({ key, label: win.LensCore?.memberLabel ? win.LensCore.memberLabel(key, members) : key }));
            return { ledger, persons, rule, deadline: agreement.deadline ? format().formatDateTime(agreement.deadline) : '', lens, threshold: agreement.rule?.lensThreshold ?? null };
        }

        // The signed decisions the relay holds for a published owners' agreement, verified, in signing order.
        async function recordDecisions(agreement) {
            const cid = agreement.published?.cid;
            if (!cid || agreement.rule?.electorate !== 'owners' || !win.ProposalApprovalRelay) return [];
            const subject = { ...win.AgreementRecord.approvalSubject(agreement), agreementCid: cid };
            const receipts = await win.ProposalApprovalRelay.pull(subject);
            if (!receipts) return [];
            return win.ProposalApprovalRelay.fold(subject, receipts).applied.map(receipt => ({
                party: receipt.ownerId, signer: receipt.actorId, decision: receipt.decision, decidedAt: receipt.decidedAt
            }));
        }

        // Agreement record: everything about this agreement on one page, to read, print or save as PDF.
        async function openAgreementRecord(agreement = state.readOnlyAgreement || state.agreement, value = state.chain?.value || null) {
            if (!agreement) return;
            const bridge = bridgeOn(agreement);
            const minted = !!bridge?.onchainRef(agreement);
            // A minted agreement's account, read now when the panel has not read it yet.
            const readValue = async () => {
                if (value || !minted) return value;
                try { return await bridge.read(agreement); } catch (error) {
                    console.warn(`[${new Date().toISOString()}] [AgreementPanel] the record could not read the chain account`, error);
                    return null;
                }
            };
            const [terms, decisions, chain] = await Promise.all([recordTerms(agreement), recordDecisions(agreement), readValue()]);
            const html = recordHtml({ agreement, ...terms, chain, minted, decisions }, t);
            const body = doc.createElement('div');
            body.className = 'agreement-record-dialog';
            body.innerHTML = html;
            win.CbDialog.open({
                title: t('agreement.record.open', 'Agreement record'), size: 'lg', className: 'agreement-record-modal', body,
                actions: [
                    { id: 'close', label: t('modal.common.close', 'Close'), role: 'secondary' },
                    { id: 'print', label: t('agreement.record.print', 'Print or save as PDF'), role: 'primary', keepOpen: true, onClick: () => printRecord(html, titleOf(agreement)) }
                ]
            });
        }

        // Prints the record alone from a same-origin frame that carries only the record, the theme tokens
        // (light: the frame's <html> has no data-theme) and the record's stylesheet.
        function printRecord(html, title) {
            const frame = doc.createElement('iframe');
            frame.className = 'agreement-record-print-frame';
            frame.setAttribute('aria-hidden', 'true');
            frame.tabIndex = -1;
            doc.body.appendChild(frame);
            const page = frame.contentDocument;
            const sheets = ['css/tokens.css', 'css/agreement-record.css']
                .map(file => new URL(typeof win.appendBuildToken === 'function' ? win.appendBuildToken(file) : file, doc.baseURI).href);
            page.open();
            page.write(`<!doctype html><html lang="${esc(doc.documentElement.lang || 'en')}"><head><meta charset="utf-8"><title>${esc(title)}</title>${sheets.map(sheet => `<link rel="stylesheet" href="${esc(sheet)}">`).join('')}</head><body class="agreement-record-page">${html}</body></html>`);
            page.close();
            const loaded = [...page.querySelectorAll('link')]
                .map(link => link.sheet ? null : new Promise(resolve => link.addEventListener('load', resolve, { once: true })));
            Promise.all(loaded).then(() => {
                frame.contentWindow.addEventListener('afterprint', () => frame.remove(), { once: true });
                frame.contentWindow.focus();
                frame.contentWindow.print();
            });
        }

        // Confirm as lens member (the connected wallet is one): states this member's decision and, when it
        // completes the lens, executes the agreement and releases a round's contributions, in one approval.
        async function confirmAsMember() {
            const id = state.id;
            const agreement = state.agreement;
            const value = state.chain && state.chain.value;
            if (!agreement || !value) return;
            const crowdfunding = agreement.rule?.electorate === 'investors';
            const completes = (value.lensConfirmed || []).length + 1 >= value.lensThreshold;
            const family = familyOf(agreement);
            const parts = [t('agreement.chain.confirmMember.intro', 'Confirm “{{title}}” as a lens member? Your wallet signs one {{chain}} transaction that records your decision for agreement {{cid}}.',
                { title: agreement.title || shortKey(agreement.published?.cid || ''), cid: shortKey(agreement.published?.cid || ''), chain: CHAIN_NAME[family] })];
            parts.push(completes
                ? (crowdfunding
                    ? t('agreement.chain.confirmMember.completesRound', 'Yours is the last confirmation needed: once the funding target is confirmed, the same transaction executes the round and releases the contributions to the developer’s payout wallet.')
                    : t('agreement.chain.confirmMember.completes', 'Yours is the last confirmation needed: the same transaction executes the agreement when its escrow is funded.'))
                : t('agreement.chain.confirmMember.partial', '{{more}} more lens confirmation(s) are needed after yours before it can execute.', { more: value.lensThreshold - (value.lensConfirmed || []).length - 1 }));
            parts.push(family === 'evm'
                ? t('agreement.chain.confirmMember.costEvm', 'The wallet pays a small {{chain}} transaction fee in ETH.', { chain: bridgeOn(agreement).networkName(bridgeOn(agreement).onchainRef(agreement)) })
                : t('agreement.chain.confirmMember.cost', 'The first decision of a wallet also registers its decision record on Solana; the wallet pays a small devnet SOL fee and rent.'));
            const confirmed = await win.CbDialog.confirm(parts.join('\n\n'), {
                okText: t('agreement.chain.actions.confirmMember', 'Confirm as lens member'),
                cancelText: t('agreement.chain.keep', 'Keep it')
            });
            if (!confirmed || state.id !== id) return;
            await runChain('confirm-member', async onStatus => {
                const done = await bridgeOn(agreement).confirmAsMember({ agreement, onStatus });
                notice(done.released ? t('agreement.chain.memberReleased', 'Confirmed: the round executed and its contributions went to the developer.')
                    : done.executed ? t('agreement.chain.memberExecuted', 'Confirmed: the agreement executed.')
                        : t('agreement.chain.memberConfirmed', 'Your confirmation is recorded on chain.'));
            });
        }

        // Cancel (the sponsor): ends the agreement and refunds the escrow.
        async function cancel() {
            const id = state.id;
            const agreement = state.agreement;
            if (!agreement) return;
            const crowdfunding = agreement.rule?.electorate === 'investors';
            const confirmed = await win.CbDialog.confirm(crowdfunding ? t('agreement.funding.cancelConfirm', 'Cancel the funding round and enable investor refunds?')
                : t('agreement.chain.cancelConfirm', 'Cancel this agreement on chain? It ends for good and the escrow returns to the sponsor.'), {
                destructive: true,
                okText: t('agreement.chain.actions.cancel', 'Cancel'),
                cancelText: t('agreement.chain.keep', 'Keep it')
            });
            if (!confirmed || state.id !== id) return;
            await runChain('cancel', async onStatus => {
                await bridgeOn(agreement).cancel({ agreement, onStatus });
                notice(crowdfunding ? t('agreement.funding.refundsOpen', 'Investors can now reclaim their USDC.')
                    : t('agreement.chain.cancelled', 'Agreement cancelled; the escrow returned to the sponsor.'));
            });
        }

        // Expire (anyone, after the deadline): ends the agreement and refunds the escrow.
        async function expire() {
            const agreement = state.agreement;
            if (!agreement) return;
            await runChain('expire', async onStatus => {
                await bridgeOn(agreement).expire({ agreement, onStatus });
                notice(agreement.rule?.electorate === 'investors' ? t('agreement.funding.refundsOpen', 'Investors can now reclaim their USDC.')
                    : t('agreement.chain.expired', 'Agreement expired; the escrow returned to the sponsor.'));
            });
        }

        function bet() {
            const id = state.id;
            const agreement = state.agreement;
            if (agreement && familyOf(agreement) === 'evm') {
                // The dialog's trades can settle or expire the agreement: read it again when it closes.
                Promise.resolve().then(() => win.EvmMarketDialog.open(agreement, { onClose: () => { if (state.id === id) readChain(state.agreement); } }))
                    .catch(error => report(`the market of ${id} could not be opened`, error));
                return;
            }
            Promise.resolve().then(() => win.AgreementBets.open(id)).catch(error => report(`the bet on ${id} could not be opened`, error));
        }

        // A design's own details take the right dock, so this panel steps aside.
        function activateTab(kind, focus = false) {
            state.tab = kind;
            state.panel.querySelectorAll('[data-agreement-properties-tab]').forEach(button => {
                const selected = button.dataset.agreementPropertiesTab === kind;
                button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1;
                if (selected && focus) button.focus();
                if (selected && kind === 'money') {
                    // The click stack promotes the native tabs into its own visible tab bar.
                    const tab = button.closest('.click-stack__body')?.querySelector('[data-page="agreement-money"]');
                    win.BusyControl.track(tab || button, ensureMoney);
                }
            });
            state.panel.querySelectorAll('[data-agreement-properties-panel]').forEach(panel => { panel.hidden = panel.dataset.agreementPropertiesPanel !== kind; });
        }

        function onTabKeyDown(event) {
            const tab = event.target.closest('[data-agreement-properties-tab]');
            if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation();
            const tabs = [...state.panel.querySelectorAll('[data-agreement-properties-tab]')], index = tabs.indexOf(tab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            activateTab(tabs[next].dataset.agreementPropertiesTab, true);
        }

        function featuresOf(button) {
            return inspectionFeatures(state.agreement, button.dataset.agreementInspect, button.dataset.agreementObjectId, {
                designOf, inputOf: id => win.CadastralParcelRepository.get(id), outlineOf: design => win.MapPick.outlineOf(design)
            });
        }

        function showInspection(features, { hover = false, zoom = false } = {}) {
            if (win.isThreeModeActive?.()) { win.inspectThreeModeFeatures(features, { zoom }); return; }
            if (hover) win.highlightFeatureGroupsForHover([{ features, className: 'agreement-map-hover' }]);
            else win.highlightFeaturesForInspection(features, { className: 'agreement-map-focus' });
            if (zoom && features.length) {
                const bounds = win.L.geoJSON({ type: 'FeatureCollection', features }).getBounds();
                if (bounds.isValid()) win.map.fitBounds(bounds, { ...win.getProposalPanelFitPadding(40), maxZoom: 20, animate: false });
            }
        }

        function onInspectionHover(event, entering) {
            const button = event.target.closest('[data-agreement-inspect]') || event.target.closest('[data-agreement-row-inspect]')?.querySelector('button');
            const region = button?.closest('[data-agreement-row-inspect]') || button;
            if (!button || button.disabled || region.contains(event.relatedTarget)) return;
            if (!entering) {
                win.clearProposalHoverLayers();
                if (win.isThreeModeActive?.()) {
                    if (state.inspected.length) showInspection(state.inspected);
                    else win.ThreeClickStack.restoreFocus();
                }
                return;
            }
            const features = featuresOf(button);
            if (features.length) showInspection(features, { hover: true });
        }

        async function inspectObject(button) {
            const token = state.token;
            let features = featuresOf(button);
            if (!features.length && ['input', 'person'].includes(button.dataset.agreementInspect)) {
                await originalFeatures((state.agreement.inputs?.parcels || []).map(parcel => parcel.parcelId));
                if (token !== state.token) return;
                features = featuresOf(button);
            }
            if (!features.length) return;
            win.clearProposalHoverLayers(); state.inspected = features;
            state.inspectedKey = `${button.dataset.agreementInspect}:${button.dataset.agreementObjectId}`;
            state.panel.querySelectorAll('[data-agreement-inspect]').forEach(row => row.setAttribute('aria-pressed', String(row === button)));
            showInspection(features, { zoom: true });
        }

        // A parcel table in its chosen order (sortParcelRows), showing the rows its search matches.
        function applyParcelTable(table) {
            const setting = state.parcelTables[table.dataset.agreementParcels] || {};
            const body = table.querySelector('tbody');
            const rows = [...body.children].map(tr => ({ tr, parcel: tr.dataset.sortParcel, owners: tr.dataset.sortOwners,
                area: tr.dataset.sortArea === '' ? null : Number(tr.dataset.sortArea) }));
            if (setting.key) body.append(...sortParcelRows(rows, setting.key, setting.direction).map(row => row.tr));
            table.querySelectorAll('[data-agreement-sort]').forEach(button => {
                const on = button.dataset.agreementSort === setting.key;
                button.closest('th').setAttribute('aria-sort', on ? setting.direction : 'none');
                button.querySelector('.agreement-panel-sort__mark').textContent = on ? (setting.direction === 'descending' ? '↓' : '↑') : '↕';
            });
            const search = table.querySelector('[data-agreement-filter]');
            if (search && search.value !== (setting.query || '')) search.value = setting.query || '';
            let shown = 0;
            rows.forEach(row => { const hit = parcelRowMatches(row, setting.query); row.tr.hidden = !hit; shown += hit ? 1 : 0; });
            table.querySelector('[data-agreement-filter-empty]').hidden = shown > 0;
        }

        function onParcelSearch(event) {
            const search = event.target.closest('[data-agreement-filter]');
            if (!search) return;
            const kind = search.dataset.agreementFilter;
            state.parcelTables[kind] = { ...state.parcelTables[kind], query: search.value };
            applyParcelTable(search.closest('[data-agreement-parcels]'));
        }

        // Local-only payout estimator on rule-based compensated neighbours: updates outputs in place
        // without re-rendering DOM so focus stays on the slider or input.
        function onCompensationEstimate(event) {
            const target = event.target;
            const section = target.closest('.agreement-panel-section');
            const box = section?.querySelector('[data-agreement-compensation-estimator]');
            if (!box) return;
            const multiple = Number(box.dataset.multiple) || 10000;
            const currency = box.dataset.currency || '';
            const multipleText = `${numberText(multiple / 10000, 2)}×`;
            const payoutText = units => {
                const cents = Number.isFinite(units) && units >= 0 ? estimateCompensationCents(Math.round(units * 100), multiple) : null;
                return cents !== null ? moneyText(cents, currency) : NO_VALUE;
            };
            if (target.matches('[data-compensation-estimator-slider], [data-compensation-estimator-input]')) {
                const raw = target.value.trim();
                const units = raw === '' ? NaN : Number(raw);
                const slider = box.querySelector('[data-compensation-estimator-slider]');
                const number = box.querySelector('[data-compensation-estimator-input]');
                if (target === slider && number) number.value = raw;
                if (target === number && slider && Number.isFinite(units) && units >= 0) {
                    if (units > Number(slider.max)) slider.max = String(Math.ceil(units / 1000) * 1000);
                    slider.value = String(units);
                }
                if (slider) {
                    slider.setAttribute('aria-valuetext', Number.isFinite(Number(slider.value)) ? moneyText(Math.round(Number(slider.value) * 100), currency) : '');
                }
                state.assumedLoss = { '*': units };
                refreshMoney();
                const amount = payoutText(units);
                const out = box.querySelector('[data-compensation-estimator-output]');
                if (out) out.textContent = t('agreement.neighbours.estimate.output', 'Estimated compensation ({{multiple}}): {{amount}} per plot', { multiple: multipleText, amount });
                section.querySelectorAll('[data-compensation-row-loss]').forEach(input => {
                    input.value = raw;
                    const rowOut = section.querySelector(`[data-compensation-row-payout="${win.CSS ? win.CSS.escape(input.dataset.compensationRowLoss) : input.dataset.compensationRowLoss}"]`);
                    if (rowOut) rowOut.textContent = t('agreement.neighbours.estimate.rowPayout', 'Est. {{amount}} ({{multiple}})', { amount, multiple: multipleText });
                });
                return;
            }
            if (target.matches('[data-compensation-row-loss]')) {
                const raw = target.value.trim();
                const units = raw === '' ? NaN : Number(raw);
                const id = target.dataset.compensationRowLoss;
                state.assumedLoss = { ...state.assumedLoss, [id]: units };
                refreshMoney();
                const rowOut = section.querySelector(`[data-compensation-row-payout="${win.CSS ? win.CSS.escape(id) : id}"]`);
                if (rowOut) rowOut.textContent = t('agreement.neighbours.estimate.rowPayout', 'Est. {{amount}} ({{multiple}})', { amount: payoutText(units), multiple: multipleText });
            }
        }

        function onPanelClick(event) {
            const tab = event.target.closest('[data-agreement-properties-tab]');
            if (tab) { activateTab(tab.dataset.agreementPropertiesTab); return; }
            // A column header sorts its parcel table, ascending first, then flips.
            const sort = event.target.closest('[data-agreement-sort]');
            if (sort) {
                const table = sort.closest('[data-agreement-parcels]'), kind = table.dataset.agreementParcels;
                const current = state.parcelTables[kind] || {};
                const direction = current.key === sort.dataset.agreementSort && current.direction === 'ascending' ? 'descending' : 'ascending';
                state.parcelTables[kind] = { ...current, key: sort.dataset.agreementSort, direction };
                applyParcelTable(table);
                return;
            }
            const object = event.target.closest('[data-agreement-inspect]') || event.target.closest('[data-agreement-row-inspect]')?.querySelector('button');
            if (object && !object.disabled) { win.BusyControl.track(object, () => inspectObject(object)).catch(error => win.showStyledAlert(error.message)); return; }
            const action = event.target.closest('[data-agreement-action]');
            if (!action || action.disabled) return;
            const actionName = action.getAttribute('data-agreement-action');
            const fundingAction = state.agreement?.rule?.electorate === 'investors' && ['contract', 'refresh-funding', 'mint', 'confirm-funding', 'attest', 'execute', 'cancel', 'expire'].includes(actionName);
            // A lens member confirms from a shared link too (confirm-member needs no local designs).
            if (state.readOnlyAgreement && !fundingAction && !['close', 'link', 'plan', 'effects', 'scheme-guide', 'counter', 'download', 'record', 'confirm-member'].includes(actionName)) return;
            switch (actionName) {
                case 'close': close(); break;
                case 'contract': {
                    const funding = state.agreement.funding;
                    if (!funding || recordApi().fundingError(funding)) break;
                    const file = funding.contract;
                    win.FileDownload.save(win, Uint8Array.from(win.atob(file.data), ch => ch.charCodeAt(0)), file.name, file.mediaType);
                    break;
                }
                case 'refresh-funding': {
                    const agreement = state.agreement;
                    runChain('refresh-funding', () => win.AgreementBoost?.refresh(agreement.onchain.account));
                    break;
                }
                case 'plan': win.BusyControl.track(action, async () => {
                    await win.ClickStack.showPlan(state.agreement.plan, { designs: state.agreement.designs, draft: !state.agreement.published });
                    // See plan opens the Plan's Actions, where it is applied or compared.
                    await Promise.resolve();
                    const body = doc.querySelector('#click-stack.visible .is-selected .click-stack__body, #three-click-stack.visible .is-selected .click-stack__body');
                    win.ClickStackNavigation?.selectPage(body, 'actions');
                }).catch(error => win.showStyledAlert(error.message)); break;
                case 'effects': win.BusyControl.track(action, async () => {
                    const agreement = state.agreement;
                    if (!agreement?.plan || !win.PlanAnalysisControls) return;
                    const getPlan = () => planOf(agreement);
                    const multipleBasisPoints = agreement.rule?.neighbourCompensation?.multipleBasisPoints ?? null;
                    await win.PlanAnalysisControls.openEffectsPanel(win, doc, {
                        title: titleOf(agreement), getPlan, multipleBasisPoints, returnFocus: action
                    });
                }).catch(error => win.showStyledAlert(error.message)); break;
                // The plan is measured again for the Money tab: a source of heights that did not answer may now.
                case 'money-remeasure': win.BusyControl.track(action, () => ensureMoney(action)).catch(error => win.showStyledAlert(error.message)); break;
                // The Money tab's prices are Plan stats' sliders: open it on the agreement's plan.
                case 'money-assumptions': win.BusyControl.track(action, async () => {
                    const agreement = state.agreement;
                    if (!agreement?.plan) return;
                    await win.showPlanStatsModal(await planOf(agreement), { readPlan: () => planOf(agreement),
                        returnFocus: () => state.panel?.querySelector('[data-agreement-action="money-assumptions"]') });
                }).catch(error => win.showStyledAlert(error.message)); break;
                case 'propose': win.BusyControl.track(action, () => propose()); break;
                case 'share': share(); break;
                case 'enlarge-picture': enlargePicture(action); break;
                // The agreement with the plan file of its plan (agreement-file.js); Import agreement file reads it back.
                case 'download': win.BusyControl.track(action, () => win.PlanFileUI.downloadAgreement(state.agreement,
                    state.readOnlyDesigns ? [...state.readOnlyDesigns.values()] : [])).catch(error => win.showStyledAlert(error.message)); break;
                case 'mint': mint(); break;
                case 'repropose': win.BusyControl.track(action, () => repropose()); break;
                case 'fund': fund(); break;
                case 'confirm-funding': confirmFunding(); break;
                case 'attest': attest(); break;
                case 'confirm-member': confirmAsMember(); break;
                case 'record': win.BusyControl.track(action, () => openAgreementRecord()).catch(error => win.showStyledAlert(error.message)); break;
                case 'execute': execute(); break;
                case 'cancel': cancel(); break;
                case 'expire': expire(); break;
                case 'bet': bet(); break;
                case 'edit': edit(); break;
                case 'scheme-guide': schemeGuide(); break;
                case 'counter': win.BusyControl.track(action, () => counter()); break;
                default: break;
            }
        }

        function onKeyDown(event) {
            if (event.key !== 'Escape' || event.defaultPrevented || !isOpen() || state.panel?.classList.contains('is-hosted')) return;
            if (typeof win.isEditableTarget === 'function' && win.isEditableTarget(event.target)) return;
            if (typeof win.isAnyModalOpen === 'function' && win.isAnyModalOpen()) return;
            event.preventDefault();
            close();
        }

        // Saving, deleting or clearing this agreement, here or in the dialog, redraws the panel.
        function onStoreChange(change) {
            if (!isOpen() || !state.id) return;
            if (change && change.type !== 'clear' && idOf(change.id) !== state.id) return;
            refresh();
        }

        // Applying, unapplying or editing a design changes the ground the agreement was checked
        // against, so every fabric commit checks it again while the panel is open.
        function onFabricChange() {
            if (!isOpen() || !state.id) return;
            refresh();
        }

        // Connecting, switching or disconnecting a Solana or an Ethereum wallet changes who may act on chain.
        function onWalletChange() {
            if (!isOpen() || !state.agreement || !state.agreement.published) return;
            renderPanel();
        }

        function wire() {
            if (state.wired) return;
            doc.addEventListener('keydown', onKeyDown);
            store().subscribe(onStoreChange);
            if (win.LiveParcelFabric && typeof win.LiveParcelFabric.subscribe === 'function') win.LiveParcelFabric.subscribe(onFabricChange);
            if (win.solanaWalletManager && typeof win.solanaWalletManager.on === 'function') win.solanaWalletManager.on('stateChanged', onWalletChange);
            if (win.walletManager && typeof win.walletManager.on === 'function') {
                win.walletManager.on('stateChanged', onWalletChange);
                win.walletManager.on('chainChanged', onWalletChange);
            }
            state.wired = true;
        }

        async function openRecord(id, readOnlyAgreement = null, readOnlyDesigns = null) {
            const agreementId = idOf(id);
            if (!agreementId) throw new Error('AgreementPanel.open: an agreement id is required');
            wire();
            const token = ++state.token;
            community?.reset();
            voting?.reset();
            if (state.id !== agreementId) {
                state.tab = 'decision'; state.inspected = []; state.inspectedKey = null; state.parcelTables = {};
                state.money = null; state.assumedLoss = {};
                state.remote = null;
                state.chain = null;
                state.chainBusy = null;
                state.chainToken += 1;
            }
            state.id = agreementId;
            state.agreement = null;
            state.readOnlyAgreement = readOnlyAgreement;
            state.readOnlyDesigns = readOnlyDesigns;
            state.check = null;
            state.error = null;
            state.checking = true;
            renderPanel();
            await refresh(token);
            if (token === state.token && state.readOnlyAgreement) await originalFeatures((state.agreement?.inputs?.parcels || []).map(parcel => parcel.parcelId));
        }

        async function open(id) {
            const agreement = store().get(id);
            if (!agreement) throw new Error(`Agreement ${id} is not on this device.`);
            return win.ClickStack.showAgreement(agreement);
        }

        async function openReadOnly(agreement, { designs = [] } = {}) {
            if (!agreement || !agreement.published || !agreement.published.cid) {
                throw new TypeError('AgreementPanel.openReadOnly needs a published agreement record.');
            }
            const id = idOf(agreement.id) || agreement.published.cid;
            const entries = designs instanceof Map ? designs : new Map(
                (Array.isArray(designs) ? designs : []).map(design => [idOf(design && design.proposalId), design])
            );
            return win.ClickStack.showAgreement(agreement, { readOnly: true, designs: entries });
        }

        async function mount(host, instance) {
            let resolved;
            if (instance.readOnly) resolved = { agreement: instance.agreement, designs: instance.designs || [], readOnly: true };
            else if (instance.localId) resolved = { agreement: store().get(instance.localId), designs: [], readOnly: false };
            else resolved = await win.AgreementSync.resolveDetails(instance.cid);
            if (host.isConnected === false) return null;
            const panel = ensurePanel();
            if (!state.home) state.home = { parent: panel.parentNode, next: panel.nextSibling };
            state.host = host; panel.classList.add('is-hosted'); host.replaceChildren(panel);
            const record = resolved.agreement;
            const entries = resolved.designs instanceof Map ? resolved.designs : new Map(resolved.designs.map(design => [idOf(design.proposalId), design]));
            await openRecord(record.id || record.published?.cid, resolved.readOnly ? record : null, resolved.readOnly ? entries : null);
            return panel;
        }

        function release(container) {
            if (!state.host || (container && !container.contains(state.host))) return;
            const panel = state.panel, home = state.home;
            state.host = null; panel.classList.remove('is-hosted');
            if (home?.parent) home.parent.insertBefore(panel, home.next?.parentNode === home.parent ? home.next : null);
            close();
        }

        // The before / after lives and dies with the panel.
        function close() {
            if (countdownTimer !== null) win.clearTimeout(countdownTimer);
            countdownTimer = null;
            if (state.host) {
                const owner = state.host.closest?.('#three-click-stack') ? win.ThreeClickStack : win.ClickStack;
                release();
                if (owner?.isOpen() && !owner.isDriving?.()) owner.collapse();
                return;
            }
            community?.reset();
            voting?.reset();
            if (state.inspectedKey) win.highlightFeaturesForInspection?.([]);
            win.clearProposalHoverLayers?.(); state.inspected = []; state.inspectedKey = null;
            state.token += 1;
            state.id = null;
            state.agreement = null;
            state.readOnlyAgreement = null;
            state.readOnlyDesigns = null;
            state.check = null;
            state.error = null;
            state.checking = false;
            state.remote = null;
            state.chain = null;
            state.chainBusy = null;
            state.chainToken += 1;
            if (state.panel) state.panel.classList.remove('visible');
            doc.body.classList.remove('agreement-panel-open');
        }

        // openRecordOf: the record of a stored or currently viewed agreement (the approval review links to it).
        function openRecordOf(agreementId) {
            const agreement = win.AgreementStore.get(agreementId) || (state.id === agreementId ? state.readOnlyAgreement : null);
            return agreement ? openAgreementRecord(agreement, state.id === agreementId ? state.chain?.value || null : null) : Promise.resolve();
        }
        return { open, openReadOnly, mount, release, close, isOpen, current: () => state.id, recordTerms, openRecordOf, loadFundingScripts: ensureBoostScripts };
    }

    return {
        titleOf, statusOf, landSummary, ownerOutcomes, allocationLines, ledgerRows, personRows, personsHtml, ruleSummary, ruleShort, designRows, groundIds, partyLabel,
        statusHtml, aboutHtml, actionsHtml, remoteStatusOf, observedRemote, publishedHtml, readFromHtml, designsHtml, landHtml, outputsHtml, outcomesHtml, ledgerHtml, ruleHtml,
        inputsHtml, parcelTableHtml, sortParcelRows, moneyHtml, parcelRowMatches, fundingTermsHtml, fundingAmountView, fundingCountdown, inspectionFeatures, tabbedHtml, compareTerms,
        shortKey, chainStatusText, mintReadiness, isBinding, chainHtml, nonBindingChainHtml, identityRows, signingSummaryHtml, recordHtml, browserPanel
    };
});
