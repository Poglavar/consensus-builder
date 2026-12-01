// Shared terms, ownership and lens displays for reading and editing an agreement.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') root.AgreementPresentation = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const idOf = value => (value === undefined || value === null ? '' : String(value).trim());
    const isNumber = value => typeof value === 'number' && Number.isFinite(value);
    const recordApi = () => root.AgreementRecord || (typeof require === 'function' ? require('./agreement-record.js') : null);
    const { shortKey } = root.AgreementList || require('./agreement-list.js');

    function t(key, fallback, params = {}) {
        let value = null;
        if (root.i18n && typeof root.i18n.t === 'function') {
            value = root.i18n.t(key, params);
            if (value === key) value = null;
        }
        let output = value || fallback;
        Object.keys(params).forEach(name => {
            output = String(output).replace(new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}|\\{${name}\\}`, 'g'), String(params[name]));
        });
        return output;
    }

    function esc(value) {
        if (typeof root.escapeHtml === 'function') return root.escapeHtml(value);
        return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    }

    function shareText(share) {
        if (!isNumber(share)) return '';
        const format = root.CbFormat;
        return format && typeof format.formatPercent === 'function' ? format.formatPercent(share) : `${Math.round(share * 100)}%`;
    }

    function moneyText(cents, currency) {
        const fraction = cents % 100 !== 0;
        const format = root.CbFormat;
        return format && typeof format.formatMoney === 'function'
            ? format.formatMoney(cents / 100, currency, { maxFractionDigits: 2, minFractionDigits: fraction ? 2 : 0 })
            : `${(cents / 100).toFixed(fraction ? 2 : 0)} ${currency}`;
    }

    // The abstract party standing for an input parcel's owner(s) (AgreementRecord.partyKey).
    function partyLabel(parcelId, tr = t) {
        return tr('agreement.party.parcelOwners', 'Owner(s) of parcel {{parcelId}}', { parcelId });
    }

    // Who owns an input parcel: "Ana 50%, Ben 50%" from complete ownership rights, otherwise its
    // abstract party. `names` maps owner ids to names (local owner records) where known.
    function ownersText(parcelId, rights, names = new Map()) {
        const row = rights && Array.isArray(rights.parcels) ? rights.parcels.find(entry => entry && idOf(entry.parcelId) === idOf(parcelId)) : null;
        const owners = row && row.complete === true && Array.isArray(row.owners) ? row.owners : [];
        const prefix = recordApi().PARTY_PREFIX;
        if (!owners.length || owners.some(owner => idOf(owner.ownerId).startsWith(prefix))) return partyLabel(parcelId);
        return owners.map(owner => {
            const [n, d] = String(owner.share).split('/').map(Number);
            return `${names.get(owner.ownerId) || owner.ownerId} ${shareText(n / d)}`.trim();
        }).join(', ');
    }

    // The sponsor's line of a money schedule (AgreementRecord.ledger(...).money, the schedule of
    // ReparcellizationDeal): + receives, − pays, like the parties. null when it cannot be read.
    function sponsorLine(money, currency) {
        if (!money || !isNumber(money.sponsorCents)) return null;
        const lines = Array.isArray(money.lines) ? money.lines : [];
        const moving = lines.some(line => line && line.party !== 'sponsor' && isNumber(line.amountCents) && line.amountCents !== 0);
        const cents = money.sponsorCents;
        if (cents < 0) return { kind: 'funds', cents: -cents, text: t('agreement.money.sponsorFunds', 'Sponsor funds {{amount}}', { amount: moneyText(-cents, currency) }) };
        if (cents > 0) return { kind: 'receives', cents, text: t('agreement.money.sponsorReceives', 'Sponsor receives {{amount}}', { amount: moneyText(cents, currency) }) };
        if (!moving) return { kind: 'balanced', cents: 0, text: t('agreement.money.balanced', 'No money moves.') };
        return { kind: 'covered', cents: 0, text: t('agreement.money.sponsorNothing', 'The parties’ payments balance; the sponsor pays nothing.') };
    }

    // Literal keys, so the locale coverage test sees each one. The closed lists are the record's
    // (AgreementRecord.AFFECTED_RIGHTS, AFFECTED_EFFECTS).
    const RIGHT_TEXT = {
        daylight: () => t('agreement.neighbours.right.daylight', 'Daylight'),
        sunlight: () => t('agreement.neighbours.right.sunlight', 'Sunlight'),
        outlook: () => t('agreement.neighbours.right.outlook', 'Outlook and sky'),
        garden: () => t('agreement.neighbours.right.garden', 'Garden limit'),
        privacy: () => t('agreement.neighbours.right.privacy', 'Privacy and overlooking'),
        // The key is "another", not "other": i18n reads a trailing ".other" as a plural form.
        other: () => t('agreement.neighbours.right.another', 'Another right (say which in the note)')
    };
    const EFFECT_TEXT = {
        waiver: () => t('agreement.neighbours.effect.waiver', 'Waiver: they give the right and must approve'),
        compensation: () => t('agreement.neighbours.effect.compensation', 'Compensation: owed without their consent')
    };
    const GRADE_TEXT = {
        fail: () => t('agreement.neighbours.grade.fail', 'beyond a guide'),
        below: () => t('agreement.neighbours.grade.below', 'under a guide’s level, within its allowance'),
        minor: () => t('agreement.neighbours.grade.minor', 'a minor loss'),
        screen: () => t('agreement.neighbours.grade.screen', 'a first check crossed')
    };
    // The Effects on neighbours reading names, as that section words them.
    const KIND_TEXT = {
        garden: () => t('neighbourEffects.kind.garden', 'Garden sunlight'), sunlight: () => t('neighbourEffects.kind.sunlight', 'Sunlight to windows'),
        sky: () => t('neighbourEffects.kind.sky', 'Sky'), noSky: () => t('neighbourEffects.kind.noSky', 'Room daylight'),
        angle: () => t('neighbourEffects.kind.angle', 'Angle'), splay: () => t('neighbourEffects.kind.splay', 'Splay'),
        distance: () => t('neighbourEffects.kind.distance', 'Facing distance'),
        boundary: () => t('neighbourEffects.kind.boundary', 'Angle from the plot boundary')
    };
    const numberText = (value, digits = 1) => {
        const format = root.CbFormat;
        return format && typeof format.formatNumber === 'function' ? format.formatNumber(value, { maxFractionDigits: digits }) : String(Math.round(value * 10 ** digits) / 10 ** digits);
    };
    // A snapshot reading in words, in its kind's unit: shares as percentages, the sky and sunlight in
    // percent, angles in degrees, depths and distances in metres. Its guide is the place's.
    function readingText(reading) {
        const kind = reading && reading.kind;
        const value = number => {
            if (!isNumber(number)) return '—';
            if (kind === 'garden' || kind === 'noSky') return shareText(number);
            if (kind === 'sky' || kind === 'sunlight') return `${numberText(number)}%`;
            if (kind === 'angle' || kind === 'boundary') return `${numberText(number, 0)}°`;
            return `${numberText(number)} m`;
        };
        const guide = !isNumber(reading.guide) ? '—' : kind === 'noSky' ? `${numberText(reading.guide, 2)}×`
            : kind === 'splay' ? `${numberText(reading.guide, 0)}°` : value(reading.guide);
        return t('agreement.neighbours.reading', '{{kind}}: {{before}} → {{after}} (guide {{guide}}), {{grade}}', {
            kind: KIND_TEXT[kind] ? KIND_TEXT[kind]() : String(kind), before: value(reading.before), after: value(reading.after), guide,
            grade: GRADE_TEXT[reading.grade] ? GRADE_TEXT[reading.grade]() : String(reading.grade)
        });
    }

    // Local-only payout estimate from an assumed market-value loss (in whole cents) and a rule's
    // multiple in basis points (10000 = 1×); null when the loss is not a non-negative number.
    function estimateCompensationCents(lossCents, multipleBasisPoints = 10000) {
        if (!isNumber(lossCents) || lossCents < 0 || !isNumber(multipleBasisPoints) || multipleBasisPoints <= 0) return null;
        return Math.round(lossCents * multipleBasisPoints / 10000);
    }

    // An agreement's affected parcels in words, for read-only views (agreement panel, record, signing).
    function affectedRows(agreement, currency) {
        const rule = (agreement && agreement.rule) || {};
        const multiple = rule.neighbourCompensation && isNumber(rule.neighbourCompensation.multipleBasisPoints)
            ? rule.neighbourCompensation.multipleBasisPoints : 10000;
        return (agreement && Array.isArray(agreement.affected) ? agreement.affected : []).map(entry => {
            const byMethod = entry.effect === 'compensation' && (entry.considerationCents === null || entry.considerationCents === undefined);
            return {
                parcelId: idOf(entry.parcelId),
                party: ownersText(entry.parcelId, rule.approvalConfig && rule.approvalConfig.rights),
                effect: EFFECT_TEXT[entry.effect] ? EFFECT_TEXT[entry.effect]() : String(entry.effect),
                rights: (entry.rights || []).map(right => (RIGHT_TEXT[right] ? RIGHT_TEXT[right]() : String(right))).join(', ') + (entry.note ? ` (${entry.note})` : ''),
                byMethod,
                considerationCents: isNumber(entry.considerationCents) ? entry.considerationCents : null,
                payment: isNumber(entry.considerationCents) ? moneyText(entry.considerationCents, currency)
                    : byMethod ? t('agreement.neighbours.paymentByMethod', 'By valuation method ({{multiple}})', { multiple: `${numberText(multiple / 10000, 2)}×` }) : '—',
                readings: (entry.readings || []).map(readingText)
            };
        });
    }

    // The lens in plain words (editor, panel, mint dialog): how many members must confirm, every
    // member key (marked once its confirmation is recorded on chain) and whether the sponsor (the
    // developer of a crowdfunding round) is one of them. `members` base58 keys; `threshold` as
    // AgreementRecord.lensThresholdOf; `confirmed` the members whose confirmation the account records.
    function lensSummaryHtml({ members = [], threshold = null, sponsor = null, confirmed = [], crowdfunding = false } = {}, tr = t) {
        const count = members.length;
        const needed = count ? Math.min(count, Math.max(1, threshold || 1)) : 0;
        const rule = !count
            ? (crowdfunding ? tr('agreement.lens.noneCrowdfunding', 'No lens: the round settles on its funding target alone.') : tr('agreement.lens.none', 'No lens member is named.'))
            : count === 1 ? tr('agreement.lens.single', 'The lens member must confirm.')
                : needed === 1 ? tr('agreement.lens.any', 'Any 1 of {{count}} must confirm.', { count })
                    : tr('agreement.lens.of', '{{needed}} of {{count}} must confirm.', { needed, count });
        const done = new Set(confirmed || []);
        const sponsorLabel = crowdfunding ? tr('agreement.lens.developerBadge', 'Developer') : tr('agreement.workflow.sponsor', 'Sponsor');
        const items = members.map(key => `<li class="agreement-lens-summary__member" data-agreement-lens-member="${esc(key)}"><code dir="ltr" title="${esc(key)}">${esc(shortKey(key))}</code>`
            + (done.has(key) ? `<span class="cb-badge cb-badge--success" data-agreement-lens-confirmed>${esc(tr('agreement.lens.confirmed', 'Confirmed'))}</span>` : '')
            + (sponsor && key === sponsor ? `<span class="cb-badge cb-badge--warning">${esc(sponsorLabel)}</span>` : '') + '</li>').join('');
        const sponsorIsMember = !!sponsor && members.includes(sponsor);
        return '<div class="agreement-lens-summary" data-agreement-lens-summary-view>'
            + (crowdfunding ? `<p class="agreement-lens-summary__rule">${esc(tr('agreement.lens.crowdfunding', 'The program checks the funding target. The lens checks investor eligibility and any other conditions.'))}</p>` : '')
            + `<p class="agreement-lens-summary__rule" data-agreement-lens-rule>${esc(rule)}</p>`
            + (items ? `<ul class="agreement-lens-summary__members" aria-label="${esc(tr('agreement.lens.members', 'Lens members'))}">${items}</ul>` : '')
            + (sponsorIsMember ? `<p class="agreement-panel-note agreement-panel-note--warning" data-agreement-lens-developer>${esc(crowdfunding
                ? tr('agreement.lens.developerMember', 'The developer is one of the verifiers.')
                : tr('agreement.lens.sponsorMember', 'The sponsor is one of the verifiers.'))}</p>` : '')
            + '</div>';
    }

    return { t, esc, moneyText, numberText, partyLabel, ownersText, sponsorLine, readingText, affectedRows, estimateCompensationCents,
        lensSummaryHtml, RIGHT_TEXT, EFFECT_TEXT, GRADE_TEXT };
});
