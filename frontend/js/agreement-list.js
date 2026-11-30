// Agreement list wording and the entry point into the shared Lists panel.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') {
        root.AgreementList = Object.freeze({ ...api, open: () => api.open(root), openMinted: () => api.openMinted(root) });
    }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const format = () => root.CbFormat || (typeof require === 'function' ? require('./format.js') : null);
    const recordLabel = () => root.RecordLabel || (typeof require === 'function' ? require('./ui/record-label.js') : null);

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

    // The agreement's title: the agreement's own, else "Agreement of <created date>".
    function titleOf(agreement, tr = t) {
        const title = agreement && typeof agreement.title === 'string' ? agreement.title.trim() : '';
        if (title) return title;
        const date = agreement && agreement.createdAt ? format().formatDate(agreement.createdAt) : '';
        return date ? tr('agreement.panel.untitled', 'Agreement of {{date}}', { date }) : tr('agreement.panel.title', 'Agreement');
    }

    // Who decides and whether it binds; for the owners, the approval rule in one line.
    function ruleSummary(rule, tr = t, summaryText = null) {
        if (rule?.electorate === 'investors') return {
            electorate: tr('agreement.funding.title', 'Developer crowdfunding'),
            binding: tr('agreement.lens.crowdfunding', 'The program checks the funding target. The lens checks investor eligibility and any other conditions.'),
            detail: ''
        };
        const owners = !!rule && rule.electorate === 'owners';
        return {
            electorate: owners
                ? tr('agreement.rule.electorate.owners', 'Decided by the owners')
                : tr('agreement.rule.electorate.community', 'Decided by a community vote'),
            binding: rule && rule.binding === true
                ? tr('agreement.rule.binding', 'Binding: owner approvals can authorize on-chain settlement')
                : tr('agreement.rule.nonBinding', 'Non-binding'),
            detail: owners && typeof summaryText === 'function' ? summaryText(rule.approvalConfig, rule.lens) : ''
        };
    }

    // The rule in one short line, for a list row.
    function ruleShort(rule, tr = t) {
        const { electorate } = ruleSummary(rule, tr);
        const binding = rule && rule.binding === true
            ? tr('agreement.rule.bindingShort', 'Binding')
            : tr('agreement.rule.nonBinding', 'Non-binding');
        return `${electorate} · ${binding}`;
    }

    // "AbCd…wXyZ": enough of a base58 key to recognise it; the whole key is in the title.
    function shortKey(key) {
        const text = idOf(key);
        return text.length > 12 ? `${text.slice(0, 4)}…${text.slice(-4)}` : text;
    }

    // The status names match AgreementClient.STATUS_NAMES and supply the tones used by rows and badges.
    const CHAIN_STATUS = {
        Active: { tone: 'minted', text: tr => tr('agreement.chain.status.active', 'Active') },
        Executed: { tone: 'executed', text: tr => tr('agreement.chain.status.executed', 'Executed') },
        Cancelled: { tone: 'withdrawn', text: tr => tr('agreement.chain.status.cancelled', 'Cancelled') },
        Expired: { tone: 'expired', text: tr => tr('agreement.chain.status.expired', 'Expired') }
    };
    // The index and the account decoder capitalize status names differently.
    function chainStatusEntry(status) {
        const key = idOf(status);
        return CHAIN_STATUS[key.charAt(0).toUpperCase() + key.slice(1).toLowerCase()];
    }

    function chainStatusText(status, tr = t) { return chainStatusEntry(status)?.text(tr) ?? idOf(status); }
    function chainStatusTone(status) { return chainStatusEntry(status)?.tone ?? 'neutral'; }

    // A row in words: the agreement's title (or "Agreement of <date>"), then its designs and its rule.
    function rowLabel(agreement, tr = t, peerIds = []) {
        const count = agreement && Array.isArray(agreement.designs) ? agreement.designs.length : 0;
        const designs = tr('agreement.list.designs', count === 1 ? '{{count}} design' : '{{count}} designs', { count });
        const id = idOf(agreement?.published?.cid || agreement?.id);
        return { title: recordLabel().label(titleOf(agreement, tr), id, peerIds), id, meta: `${designs} · ${ruleShort(agreement && agreement.rule, tr)}` };
    }

    // What a new agreement starts from: every applied design held here.
    function appliedDesignIds(records, isApplied) {
        if (typeof isApplied !== 'function') throw new TypeError('appliedDesignIds needs isApplied.');
        return (Array.isArray(records) ? records : [])
            .filter(record => record && idOf(record.proposalId) && isApplied(record))
            .map(record => idOf(record.proposalId));
    }

    function rowsHtml(agreements, tr = t) {
        if (!agreements.length) return `<p class="agreement-list-empty">${esc(tr('agreement.list.empty', 'No agreements yet. Apply designs, then create one.'))}</p>`;
        const ids = agreements.map(agreement => idOf(agreement?.published?.cid || agreement?.id));
        return '<ul class="agreement-list">' + agreements.map(agreement => {
            const label = rowLabel(agreement, tr, ids);
            return `<li><button type="button" class="btn btn-quiet agreement-item" data-agreement-id="${esc(agreement.id)}">`
                + `<span class="agreement-item__text"><span class="agreement-item__title" title="${esc(label.id)}">${esc(label.title)}</span>`
                + `<span class="agreement-item__meta">${esc(label.meta)}</span></span></button></li>`;
        }).join('') + '</ul>';
    }

    // A minted agreement as the index lists it: its title, its designs, its status on chain and its account.
    function mintedRowLabel(row, tr = t, peerIds = []) {
        const content = (row && row.content) || {};
        const count = Array.isArray(row?.designCids) ? row.designCids.length : 0;
        const designs = tr('agreement.list.designs', count === 1 ? '{{count}} design' : '{{count}} designs', { count });
        const onchain = (row && row.onchain) || {};
        const id = idOf(row?.cid);
        return {
            title: recordLabel().label(titleOf({ title: (row && row.title) || content.title || null, createdAt: content.createdAt || (row && row.createdAt) || null }, tr), id, peerIds),
            id,
            meta: `${designs} · ${chainStatusText(onchain.status, tr)} · ${shortKey(onchain.account)}`
        };
    }

    function mintedRowsHtml(rows, tr = t) {
        if (!rows.length) return `<p class="agreement-list-empty">${esc(tr('agreement.minted.empty', 'No agreement of this city is minted yet.'))}</p>`;
        const ids = rows.map(row => idOf(row?.cid));
        return '<ul class="agreement-list">' + rows.map(row => {
            const label = mintedRowLabel(row, tr, ids);
            return `<li><button type="button" class="btn btn-quiet agreement-item" data-agreement-cid="${esc(row.cid)}">`
                + `<span class="agreement-item__text"><span class="agreement-item__title" title="${esc(label.id)}">${esc(label.title)}</span>`
                + `<span class="agreement-item__meta">${esc(label.meta)}</span></span></button></li>`;
        }).join('') + '</ul>';
    }

    function bodyHtml(rows, tr = t) {
        return '<div class="agreement-list-actions">'
            + `<button type="button" class="btn btn-primary" data-agreement-action="create"><i class="fas fa-plus" aria-hidden="true"></i> ${esc(tr('agreement.list.create', 'Create agreement'))}</button>`
            + `<button type="button" class="btn btn-secondary" data-agreement-action="community">${esc(tr('agreement.rule.community', 'Ask the community'))}</button>`
            + `<button type="button" class="btn btn-secondary" data-agreement-action="minted">${esc(tr('agreement.minted.title', 'Minted agreements'))}</button>`
            + '</div>'
            + `<div class="agreement-list-rows" data-agreement-list-rows>${rows}</div>`;
    }

    // ---- the browser layer -----------------------------------------------------------------------

    function open(win) { return win.openDesignsTab('agreements'); }
    function openMinted(win) { return open(win); }

    return { titleOf, ruleSummary, ruleShort, shortKey, chainStatusText, chainStatusTone, CHAIN_STATUS, rowLabel, appliedDesignIds, rowsHtml, bodyHtml, mintedRowLabel, mintedRowsHtml, open, openMinted };
});
