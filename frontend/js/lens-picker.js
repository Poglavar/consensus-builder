// Solana lens picker (the Lens settings on the Solana path): choose lens members from the backend
// attester directory (GET /lenses/members) or paste any base58 key, see which selected parcels each
// member has attested, and keep the choice as the app's Solana lens; a community agreement's mint
// names its first member (agreement-panel.js, M3).
// Logic lives in lens-core.js / lens-service-client.js; this file is DOM wiring only.
(function () {
    const root = typeof window !== 'undefined' ? window : null;
    if (!root) return;

    const STORAGE_KEY = 'solanaLensEntries';
    let entries = [];
    let directory = { status: 'idle', members: [], error: null, promise: null };
    let coverageState = { key: '', coverage: null, loading: false };
    let onlyCovered = false;

    function t(key, fallback, params = {}) {
        const api = root.i18n;
        if (api && typeof api.t === 'function') {
            const value = api.t(key, params);
            if (value && value !== key) return value;
        }
        return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (
            Object.prototype.hasOwnProperty.call(params, name) ? params[name] : match));
    }

    function escapeText(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // The Solana path: a connected Solana wallet (an agreement minted from it names the lens, M3).
    function isActive() {
        try {
            const state = root.solanaWalletManager && typeof root.solanaWalletManager.getState === 'function'
                ? root.solanaWalletManager.getState() : null;
            return !!(state && state.status === 'connected' && Array.isArray(state.accounts) && state.accounts.length);
        } catch (_) {
            return false;
        }
    }

    function readStored() {
        try {
            const raw = root.PersistentStorage && root.PersistentStorage.getItem ? root.PersistentStorage.getItem(STORAGE_KEY) : null;
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [LensPicker] stored Solana lens unreadable`, error);
            return [];
        }
    }

    function setEntries(next) {
        const check = root.LensCore.validateLens(next, 'solana');
        const names = new Map((next || []).map(entry => [entry && entry.address, entry && entry.name]));
        entries = check.keys.map(address => ({ address, name: names.get(address) || '' }));
        try {
            if (root.PersistentStorage && root.PersistentStorage.setItem) root.PersistentStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [LensPicker] could not store Solana lens`, error);
        }
        if (typeof root.refreshLensPatternPreviews === 'function') root.refreshLensPatternPreviews();
    }

    function getEntries() {
        return entries.map(entry => ({ ...entry }));
    }

    function backendBase() {
        if (typeof root.getBackendBase !== 'function') throw new Error('getBackendBase() is not loaded');
        return String(root.getBackendBase()).replace(/\/+$/, '');
    }

    function loadDirectory(force = false) {
        if (directory.promise && !force) return directory.promise;
        directory = { status: 'loading', members: [], error: null, promise: null };
        directory.promise = root.LensServiceClient.fetchDirectory({ base: backendBase() }).then(result => {
            if (result.outcome.kind === 'ok') {
                directory.status = 'ready';
                directory.members = result.members;
            } else {
                directory.status = 'error';
                directory.error = result.outcome.message || `HTTP ${result.status}`;
                console.warn(`[${new Date().toISOString()}] [LensPicker] GET /lenses/members failed: ${directory.error}`);
            }
            return directory;
        });
        return directory.promise;
    }

    // Cadastral ids of the parcels selected for the proposal being authored.
    function selectedParcelIds() {
        try {
            if (typeof getCurrentParcelSelectionContext !== 'function' || !root.LiveParcelFabric) return [];
            const ids = getCurrentParcelSelectionContext().ids || [];
            if (!ids.length || typeof root.LiveParcelFabric.cadastreIdsForParcelIds !== 'function') return [];
            return Array.from(new Set(root.LiveParcelFabric.cadastreIdsForParcelIds(ids)));
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [LensPicker] could not resolve selected parcels`, error);
            return [];
        }
    }

    async function loadCoverage(members, parcelIds, rerender) {
        const withService = members.filter(member => member.serviceUrl);
        const key = `${withService.map(m => m.key).join(',')}|${parcelIds.join(',')}`;
        if (!withService.length || !parcelIds.length) {
            coverageState = { key, coverage: null, loading: false };
            return;
        }
        if (coverageState.key === key && (coverageState.coverage || coverageState.loading)) return;
        coverageState = { key, coverage: null, loading: true };
        rerender();
        const coverage = await root.LensServiceClient.collectParcelCoverage({ members: withService, parcelIds });
        if (coverageState.key !== key) return;
        coverageState = { key, coverage, loading: false };
        rerender();
    }

    function memberCoverageLine(member, coverage, parcelCount) {
        const counts = t('modal.lens.picker.coverageCounts', '{{ownership}} ownership attestations · {{parcels}} parcels · {{executed}} executed', member.coverage);
        if (!parcelCount) return counts;
        if (!member.serviceUrl) return `${counts} · ${t('modal.lens.picker.noServiceUrl', 'No service URL: coverage of the selected parcels is unknown')}`;
        const stats = coverage && coverage.byMember[member.key];
        if (!stats) return `${counts} · ${t('modal.lens.picker.coverageLoading', 'Checking the selected parcels…')}`;
        if (!stats.checked) return `${counts} · ${t('modal.lens.picker.coverageUnavailable', 'Service did not answer; coverage unknown')}`;
        return `${counts} · ${t('modal.lens.picker.coverageSelected', 'Attests {{covered}} of {{total}} selected parcels', { covered: stats.covered, total: parcelCount })}`;
    }

    const memberKinds = new Map([
        ['owner-consent', ['ownerConsent', 'Ownership and consent', 'Attests which wallets belong to parcel owners, so those owners can approve an agreement.']],
        ['court', ['court', 'Court decisions', 'Attests court rulings relevant to an agreement.']],
        ['permit', ['permit', 'Permits', 'Attests permit decisions relevant to an agreement.']],
        ['imagery', ['imagery', 'Imagery', 'Attests facts checked against aerial or street imagery.']],
        ['osm', ['osm', 'OpenStreetMap', 'Attests facts checked against OpenStreetMap data.']],
        ['lifecycle', ['lifecycle', 'Agreement milestones', 'Attests agreement decisions or milestones, such as whether a funding round reached its target.']]
    ]);

    function memberKindHtml(kind) {
        if (!kind) return '';
        const [key, label, description] = memberKinds.get(kind) ||
            ['unknown', kind, 'This is the category the member registered in the directory.'];
        const caption = key === 'unknown' ? label : t(`modal.lens.picker.memberKinds.${key}.label`, label);
        const explanation = escapeText(t(`modal.lens.picker.memberKinds.${key}.description`, description));
        return `<details class="lens-picker-kind-help">
            <summary class="cb-badge lens-picker-kind" title="${explanation}">${escapeText(caption)}</summary>
            <p class="lens-picker-kind-description">${explanation}</p>
        </details>`;
    }

    function renderBody(container, entries, single) {
        const core = root.LensCore;
        const parcelIds = single ? [] : selectedParcelIds();
        const chosen = new Set(entries.map(entry => entry.address));
        const coverage = coverageState.coverage;
        const members = core.sortMembersByCoverage(directory.members, coverage);
        const memberKeys = new Set(members.map(member => member.key));
        const pasted = entries.filter(entry => !memberKeys.has(entry.address));

        let directoryHtml;
        if (directory.status === 'loading' || directory.status === 'idle') {
            directoryHtml = `<p class="lens-picker-note">${escapeText(t('modal.lens.picker.loading', 'Loading lens members…'))}</p>`;
        } else if (directory.status === 'error') {
            directoryHtml = `<p class="lens-picker-error">${escapeText(t('modal.lens.picker.loadFailed', 'Could not load the lens member directory: {{error}}', { error: directory.error }))}</p>`;
        } else if (!members.length) {
            directoryHtml = `<p class="lens-picker-note">${escapeText(t('modal.lens.picker.emptyDirectory', 'No lens members are known yet. Paste a lens member key below.'))}</p>`;
        } else {
            directoryHtml = `<ul class="lens-picker-members">${members.map(member => `
                <li class="lens-picker-member" data-lens-member-card="${escapeText(member.key)}">
                    <input id="lens-picker-choice-${escapeText(member.key)}" ${single ? 'type="radio" name="offer-lens-member"' : 'type="checkbox"'} data-lens-member="${escapeText(member.key)}" ${chosen.has(member.key) ? 'checked' : ''} />
                    <div class="lens-picker-member-text">
                        <label class="lens-picker-member-name" for="lens-picker-choice-${escapeText(member.key)}">${escapeText(member.name || core.shortKey(member.key))}</label>
                        ${memberKindHtml(member.kind)}
                        ${member.description ? `<span class="lens-picker-desc">${escapeText(member.description)}</span>` : ''}
                        <span class="lens-picker-key">${escapeText(member.key)}</span>
                        <span class="lens-picker-coverage">${escapeText(memberCoverageLine(member, coverage, parcelIds.length))}</span>
                        <a class="cb-link" href="${escapeText(root.LensLinks.pageUrl({ member: member.key }))}" target="_blank" rel="noopener">${escapeText(t('lensWalk.browse', 'See issued statements'))}</a>
                    </div>
                </li>`).join('')}</ul>`;
        }

        const removeLabel = escapeText(t('modal.lens.removeAddress', 'Remove address'));
        const pastedHtml = pasted.length ? `<ul class="lens-picker-pasted">${pasted.map(entry => `
            <li><span class="lens-picker-key">${escapeText(entry.address)}</span>
                <button type="button" class="btn btn-quiet btn-sm btn-icon lens-remove-btn" data-lens-remove="${escapeText(entry.address)}" title="${removeLabel}" aria-label="${removeLabel}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></li>`).join('')}</ul>` : '';

        let parcelsHtml = '';
        if (parcelIds.length) {
            const chosenKeys = entries.map(entry => entry.address);
            const shown = core.filterParcelsByLens(parcelIds, coverage, chosenKeys, onlyCovered);
            const rows = shown.map(parcelUid => {
                const slot = coverage && coverage.byParcel[parcelUid];
                const coveredBy = slot ? slot.covered.filter(key => chosen.has(key)) : [];
                const label = !coverage
                    ? t('modal.lens.picker.parcelUnknown', 'coverage unknown')
                    : coveredBy.length
                        ? t('modal.lens.picker.parcelCoveredBy', 'attested by {{members}}', { members: coveredBy.map(key => core.memberLabel(key, members)).join(', ') })
                        : t('modal.lens.picker.parcelNotCovered', 'no ownership attestation from your lens');
                return `<li class="${coveredBy.length ? 'is-covered' : ''}"><span>${escapeText(parcelUid)}</span><small>${escapeText(label)}</small></li>`;
            }).join('');
            parcelsHtml = `
                <section class="lens-picker-parcels">
                    <h3>${escapeText(t('modal.lens.picker.parcelsTitle', 'Selected parcels'))}</h3>
                    ${coverageState.loading ? `<p class="lens-picker-note">${escapeText(t('modal.lens.picker.coverageLoading', 'Checking the selected parcels…'))}</p>` : ''}
                    ${coverage && coverage.available ? `<label class="lens-picker-filter"><input type="checkbox" data-lens-only-covered ${onlyCovered ? 'checked' : ''} /> ${escapeText(t('modal.lens.picker.onlyCovered', 'Only parcels covered by my lens'))}</label>` : ''}
                    ${!coverage && !coverageState.loading ? `<p class="lens-picker-note">${escapeText(t('modal.lens.picker.noParcelCoverage', 'No lens member publishes a service URL, so per-parcel coverage cannot be shown; the counts above are directory totals.'))}</p>` : ''}
                    <ul>${rows || `<li><small>${escapeText(t('modal.lens.picker.noCoveredParcels', 'None of the selected parcels is covered by your lens.'))}</small></li>`}</ul>
                </section>`;
        }

        container.innerHTML = `
            ${directoryHtml}
            <div class="lens-picker-paste">
                <label for="lens-picker-paste-input">${escapeText(t('modal.lens.picker.pasteLabel', 'Paste a key'))}</label>
                <div class="lens-picker-paste-row">
                    <input id="lens-picker-paste-input" class="lens-input" type="text" autocomplete="off" spellcheck="false" placeholder="${escapeText(t('modal.lens.picker.pastePlaceholder', 'Base58 public key'))}" />
                    <button type="button" class="btn lens-add-btn" data-lens-paste-add>${escapeText(t('modal.lens.picker.pasteAdd', 'Add'))}</button>
                </div>
                <p class="lens-picker-error" data-lens-paste-error hidden></p>
                ${pastedHtml}
            </div>
            ${parcelsHtml}
            ${entries.length ? `<p class="lens-picker-note" data-lens-summary>${escapeText(t('modal.lens.picker.chosenCount', '{{count}} lens member(s) chosen', { count: entries.length }))}</p>` : ''}`;
    }

    function wire(container, rerender, { getEntries, setEntries, single }) {
        container.querySelectorAll('[data-lens-member]').forEach(input => {
            input.addEventListener('change', () => {
                const key = input.getAttribute('data-lens-member');
                const member = directory.members.find(entry => entry.key === key);
                const next = single ? [] : getEntries().filter(entry => entry.address !== key);
                if (input.checked) next.push({ address: key, name: (member && member.name) || '' });
                setEntries(next);
                rerender();
                container.querySelector(`[data-lens-member="${key}"]`)?.focus();
            });
        });
        container.querySelectorAll('[data-lens-remove]').forEach(button => {
            button.addEventListener('click', () => {
                const key = button.getAttribute('data-lens-remove');
                setEntries(getEntries().filter(entry => entry.address !== key));
                rerender();
            });
        });
        const onlyToggle = container.querySelector('[data-lens-only-covered]');
        if (onlyToggle) onlyToggle.addEventListener('change', () => { onlyCovered = onlyToggle.checked; rerender(); });
        const input = container.querySelector('#lens-picker-paste-input');
        const addButton = container.querySelector('[data-lens-paste-add]');
        const errorNode = container.querySelector('[data-lens-paste-error]');
        const add = () => {
            const { keys, invalid } = root.LensCore.parsePastedKeys(input.value);
            if (invalid.length || !keys.length || (single && keys.length !== 1)) {
                errorNode.hidden = false;
                errorNode.textContent = t('modal.lens.picker.pasteInvalid', 'Not a Solana public key: {{value}}', { value: invalid.join(', ') || input.value });
                return;
            }
            const next = single ? [] : getEntries();
            keys.forEach(key => { if (!next.some(entry => entry.address === key)) next.push({ address: key, name: '' }); });
            input.value = '';
            setEntries(next);
            rerender();
            container.querySelector('#lens-picker-paste-input')?.focus();
        };
        addButton.addEventListener('click', add);
        input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
    }

    // The picker is the shared dialog (js/ui/dialogs.js) on the dialog-over-dialog rung: it opens
    // from the create dialog. `lens-modal-overlay`, `lens-close-btn` and `data-lens-picker-done`
    // stay as hooks for scripts and tests.
    let pickerDialog = null;

    function show(options = {}) {
        if (typeof root.closeLensModal === 'function') root.closeLensModal();
        if (pickerDialog) pickerDialog.close();
        const initial = Array.isArray(options.entries) ? options.entries : getEntries();
        const single = options.single === true;
        const validated = root.LensCore.validateLens(initial, 'solana').keys;
        const keys = single ? validated.slice(0, 1) : validated;
        let workingEntries = keys.map(address => ({ address, name: initial.find(entry => entry.address === address)?.name || '' }));
        const selection = { single, getEntries: () => workingEntries.map(entry => ({ ...entry })), setEntries: next => {
            if (single) workingEntries = next;
            else { setEntries(next); workingEntries = getEntries(); }
            options.onChange?.(selection.getEntries());
        } };
        const subtitle = document.createElement('p');
        subtitle.className = 'lens-modal-subtitle';
        subtitle.textContent = single ? '' : t('modal.lens.picker.subtitle', 'Choose the lens members you trust. Changes become your default; saved agreements keep their own lens.');
        const body = document.createElement('div');
        body.className = 'lens-picker-body';
        body.setAttribute('data-lens-picker-body', '');
        const dialogApi = root.CbDialog.open({
            title: single ? t('propertyOffer.chooseLens', 'Choose lens') : t('modal.lens.title', 'The lens through which I see the world'),
            parent: options.parent,
            size: 'lg',
            top: true,
            className: 'lens-modal lens-picker',
            // The directory loads after the box opens: it keeps its size, the list scrolls.
            fixedHeight: true,
            overlayClassName: 'lens-modal-overlay',
            bodyClassName: 'lens-modal-body',
            closeLabel: t('modal.lens.closeLabel', 'Close lens modal'),
            body: single ? body : [subtitle, body],
            actions: [{ id: 'done', label: t('modal.lens.picker.done', 'Done'), role: 'primary' }],
            onClose: () => { if (pickerDialog === dialogApi) pickerDialog = null; options.onClose?.(selection.getEntries()); }
        });
        if (!dialogApi) return;
        pickerDialog = dialogApi;
        const overlay = dialogApi.overlay;
        const closeButton = dialogApi.header && dialogApi.header.querySelector('.close-circle-btn');
        if (closeButton) closeButton.classList.add('lens-close-btn');
        const done = dialogApi.getActionButton('done');
        if (done) done.setAttribute('data-lens-picker-done', '');

        // The directory and the parcel coverage arrive after the box opens and redraw it: a key being
        // typed in the paste field stays there, with the focus.
        const rerender = () => {
            if (!overlay.isConnected) return;
            const pasteInput = body.querySelector('#lens-picker-paste-input');
            const typed = pasteInput ? pasteInput.value : '';
            const typing = Boolean(pasteInput) && document.activeElement === pasteInput;
            const openHelp = new Set(Array.from(body.querySelectorAll('.lens-picker-kind-help[open]'),
                section => section.closest('[data-lens-member-card]').dataset.lensMemberCard));
            const active = document.activeElement;
            const member = active?.closest('[data-lens-member-card]')?.dataset.lensMemberCard;
            const memberControl = member ? ['input', 'summary', 'a'].find(selector => active.matches(selector)) : null;
            renderBody(body, selection.getEntries(), single);
            wire(body, rerender, selection);
            for (const card of body.querySelectorAll('[data-lens-member-card]')) {
                const key = card.dataset.lensMemberCard;
                const help = card.querySelector('.lens-picker-kind-help');
                if (help && openHelp.has(key)) help.open = true;
                if (key === member && memberControl) card.querySelector(memberControl)?.focus({ preventScroll: true });
            }
            const nextInput = body.querySelector('#lens-picker-paste-input');
            if (nextInput && typed) nextInput.value = typed;
            if (nextInput && typing) nextInput.focus();
        };
        rerender();
        loadDirectory().then(() => {
            rerender();
            if (!single) return loadCoverage(directory.members, selectedParcelIds(), rerender);
        }).catch(error => {
            console.error(`[${new Date().toISOString()}] [LensPicker] failed`, error);
            directory.status = 'error';
            directory.error = error && error.message ? error.message : String(error);
            rerender();
        });
        return dialogApi;
    }

    function hydrate() {
        const stored = readStored();
        entries = root.LensCore.validateLens(stored, 'solana').keys.map(address => {
            const match = stored.find(entry => entry && entry.address === address);
            return { address, name: (match && match.name) || '' };
        });
        if (typeof root.refreshLensPatternPreviews === 'function') root.refreshLensPatternPreviews();
    }

    if (root.PersistentStorage && root.PersistentStorage.ready && typeof root.PersistentStorage.ready.then === 'function') {
        root.PersistentStorage.ready.then(hydrate);
    } else {
        hydrate();
    }

    root.LensPicker = { isActive, getEntries, setEntries, show, loadDirectory };
})();
