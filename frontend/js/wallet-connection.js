(function () {
    const globalScope = typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null);
    if (!globalScope) {
        return;
    }

    const providerRegistry = new Map();
    const providerRefs = new WeakSet();
    const eventHub = new EventTarget();
    let activeProvider = null;
    let activeConnectorId = null;
    let providerCleanup = null;
    let autoConnectAttempted = false;
    let connectorModal = null;
    let connectorModalCheckTimer = null;

    const STORAGE_NAMESPACE = 'consensus-wallet';
    const STORAGE_KEYS = {
        lastConnector: `${STORAGE_NAMESPACE}:lastConnector`
    };

    const state = {
        status: 'idle',
        accounts: [],
        chainId: null,
        connectorId: null,
        connectorName: null,
        error: null,
        isAutoConnected: false
    };

    function getI18nApi() {
        return (globalScope && globalScope.i18n) ? globalScope.i18n : null;
    }

    function interpolateTemplate(template, params = {}) {
        if (!template) return '';
        const replacer = (match, key1, key2) => {
            const key = key1 || key2;
            return Object.prototype.hasOwnProperty.call(params, key) ? params[key] : match;
        };
        return String(template).replace(/\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g, replacer);
    }

    function translate(key, fallback, params = {}) {
        const api = getI18nApi();
        if (api && typeof api.t === 'function') {
            try {
                const translated = api.t(key, params);
                if (translated !== undefined && translated !== null && translated !== '') {
                    return interpolateTemplate(translated, params);
                }
            } catch (_) { }
        }
        if (fallback === undefined || fallback === null) {
            return interpolateTemplate(key, params);
        }
        return interpolateTemplate(fallback, params);
    }

    function applyTranslationsTo(node) {
        const api = getI18nApi();
        if (!node || !api || typeof api.applyTranslations !== 'function') {
            return;
        }
        try {
            api.applyTranslations(node);
        } catch (_) { }
    }

    function cloneState() {
        return {
            status: state.status,
            accounts: [...state.accounts],
            chainId: state.chainId,
            connectorId: state.connectorId,
            connectorName: state.connectorName,
            error: state.error,
            isAutoConnected: state.isAutoConnected
        };
    }

    function broadcast(type, extra = {}) {
        eventHub.dispatchEvent(new CustomEvent(type, { detail: { state: cloneState(), ...extra } }));
    }

    function updateState(patch) {
        Object.assign(state, patch);
        broadcast('stateChanged');
    }

    function safePersistentCall(action, key, value) {
        const storage = globalScope.PersistentStorage;
        if (!storage || typeof storage[action] !== 'function') {
            return;
        }
        try {
            storage[action](key, value);
        } catch (err) {
            console.warn(`Wallet persistence ${action} failed for ${key}`, err);
        }
    }

    function persistLastConnector(connectorId) {
        safePersistentCall('setItem', STORAGE_KEYS.lastConnector, connectorId);
    }

    function clearPersistedConnector() {
        safePersistentCall('removeItem', STORAGE_KEYS.lastConnector);
    }

    function normalizeAccounts(accounts) {
        if (!Array.isArray(accounts)) return [];
        const deduped = new Set();
        accounts.forEach(account => {
            if (!account && account !== 0) return;
            const str = String(account).trim();
            if (str) {
                deduped.add(str);
            }
        });
        return Array.from(deduped);
    }

    function normalizeChainIdHex(chainId) {
        if (chainId === null || chainId === undefined) {
            return null;
        }
        if (typeof chainId === 'string') {
            const trimmed = chainId.trim();
            if (!trimmed) {
                return null;
            }
            if (trimmed.startsWith('0x') || trimmed.startsWith('0X')) {
                return `0x${trimmed.slice(2).toLowerCase()}`;
            }
            const decimal = Number(trimmed);
            if (!Number.isNaN(decimal)) {
                return `0x${Math.trunc(decimal).toString(16)}`;
            }
            return null;
        }
        if (typeof chainId === 'number') {
            if (!Number.isFinite(chainId)) {
                return null;
            }
            return `0x${Math.trunc(chainId).toString(16)}`;
        }
        if (typeof chainId === 'bigint') {
            return `0x${chainId.toString(16)}`;
        }
        return null;
    }

    function normalizeChainIdDecimal(chainId) {
        const hexValue = normalizeChainIdHex(chainId);
        if (!hexValue) return null;
        try {
            return BigInt(hexValue).toString();
        } catch (_) {
            return null;
        }
    }


    function inferConnectorName(provider) {
        if (!provider) return 'Browser Wallet';
        if (provider.isMetaMask) return 'MetaMask';
        if (provider.isBraveWallet) return 'Brave Wallet';
        if (provider.isCoinbaseWallet) return 'Coinbase Wallet';
        if (provider.isFrame) return 'Frame';
        if (provider.isExodus) return 'Exodus';
        if (provider.isTokenPocket) return 'TokenPocket';
        if (provider.isMathWallet) return 'MathWallet';
        return 'Browser Wallet';
    }

    function slugifyName(name) {
        return (name || 'wallet').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'wallet';
    }

    function mapConnector(entry) {
        return {
            id: entry.id,
            name: entry.name,
            icon: entry.icon || null,
            type: entry.type,
            origin: entry.origin || null
        };
    }

    function registerProvider(provider, metadata = {}) {
        if (!provider || providerRefs.has(provider)) {
            return;
        }

        providerRefs.add(provider);

        const { id: requestedId, name: requestedName, icon, rdns, origin, type } = metadata;
        const inferredName = requestedName || inferConnectorName(provider);
        const baseId = requestedId || `connector-${slugifyName(inferredName)}`;
        let uniqueId = baseId;
        let suffix = 1;
        while (providerRegistry.has(uniqueId)) {
            uniqueId = `${baseId}-${++suffix}`;
        }

        providerRegistry.set(uniqueId, {
            id: uniqueId,
            name: inferredName,
            icon: icon || null,
            origin: origin || rdns || null,
            type: type || 'injected',
            provider
        });

        broadcast('providersChanged', { connectors: walletManager.getConnectors() });
        scheduleAutoConnectAttempt();
    }

    function detectEip6963Providers() {
        globalScope.addEventListener('eip6963:announceProvider', event => {
            if (!event || !event.detail) return;
            const { info, provider } = event.detail;
            if (!info || !provider) return;
            registerProvider(provider, {
                id: info.uuid,
                name: info.name,
                icon: info.icon,
                rdns: info.rdns,
                type: 'eip6963'
            });
        });

        try {
            globalScope.dispatchEvent(new Event('eip6963:requestProvider'));
        } catch (_) {
            // Ignore dispatch failures in older browsers
        }
    }

    function detectLegacyProviders() {
        const { ethereum } = globalScope;
        if (!ethereum) {
            return;
        }

        if (Array.isArray(ethereum.providers) && ethereum.providers.length) {
            ethereum.providers.forEach((provider, index) => {
                registerProvider(provider, {
                    id: provider.id || provider.uuid || `injected-${index + 1}`,
                    name: inferConnectorName(provider),
                    type: 'injected'
                });
            });
            return;
        }

        registerProvider(ethereum, {
            id: ethereum.id || ethereum.uuid || undefined,
            name: inferConnectorName(ethereum),
            type: 'injected'
        });
    }

    function describeError(error) {
        if (!error) return translate('wallet.modal.error.unknown', 'Unknown error occurred.');
        if (typeof error === 'string') return error;
        if (error.code === 4001) return translate('wallet.modal.error.cancelled', 'Connection request was cancelled.');
        if (error.message) return error.message;
        return translate('wallet.modal.error.connectFailed', 'Failed to connect to the wallet.');
    }

    function detachProviderListeners() {
        if (providerCleanup) {
            try {
                providerCleanup();
            } catch (err) {
                console.warn('Failed to remove wallet listeners', err);
            }
            providerCleanup = null;
        }
    }

    function attachProviderListeners(provider) {
        if (!provider || typeof provider.on !== 'function') {
            providerCleanup = null;
            return;
        }

        const handleAccountsChanged = (accounts) => {
            const normalized = normalizeAccounts(accounts);
            if (normalized.length === 0) {
                walletManager.disconnect({ triggeredByProvider: true });
                return;
            }
            updateState({ accounts: normalized });
            broadcast('accountsChanged', { accounts: [...normalized], triggeredByProvider: true });
        };

        const handleChainChanged = (chainId) => {
            updateState({ chainId });
            broadcast('chainChanged', { chainId, triggeredByProvider: true });
        };

        const handleDisconnect = (payload) => {
            walletManager.disconnect({ triggeredByProvider: true, error: payload && payload.error ? payload.error : null });
        };

        provider.on('accountsChanged', handleAccountsChanged);
        provider.on('chainChanged', handleChainChanged);
        if (typeof provider.on === 'function') {
            provider.on('disconnect', handleDisconnect);
        }

        providerCleanup = () => {
            const off = provider.removeListener || provider.off;
            if (typeof off === 'function') {
                try { off.call(provider, 'accountsChanged', handleAccountsChanged); } catch (_) { }
                try { off.call(provider, 'chainChanged', handleChainChanged); } catch (_) { }
                try { off.call(provider, 'disconnect', handleDisconnect); } catch (_) { }
            }
        };
    }

    function finalizeConnection(entry, accounts, chainId, options = {}) {
        // Start ethers for post-connect reads without delaying the wallet approval.
        if (typeof globalScope.ensureWalletVendors === 'function') globalScope.ensureWalletVendors('evm');
        detachProviderListeners();

        const normalizedAccounts = normalizeAccounts(accounts);
        activeProvider = entry.provider;
        activeConnectorId = entry.id;
        attachProviderListeners(activeProvider);

        updateState({
            status: 'connected',
            accounts: normalizedAccounts,
            chainId: chainId || null,
            connectorId: entry.id,
            connectorName: entry.name,
            error: null,
            isAutoConnected: Boolean(options.isAutoConnect)
        });

        persistLastConnector(entry.id);

        broadcast('connect', {
            connector: mapConnector(entry),
            isAutoConnect: Boolean(options.isAutoConnect)
        });
        broadcast('accountsChanged', {
            accounts: [...normalizedAccounts],
            isAutoConnect: Boolean(options.isAutoConnect)
        });
        if (chainId !== undefined && chainId !== null) {
            broadcast('chainChanged', { chainId, isAutoConnect: Boolean(options.isAutoConnect) });
        }
    }

    async function readChainId(provider) {
        if (!provider || typeof provider.request !== 'function') return null;
        try {
            const chainId = await provider.request({ method: 'eth_chainId' });
            return chainId;
        } catch (err) {
            return null;
        }
    }

    async function tryAutoConnect(lastConnectorId) {
        if (!lastConnectorId) return false;
        const entry = providerRegistry.get(lastConnectorId);
        if (!entry) return false;

        const provider = entry.provider;
        if (!provider || typeof provider.request !== 'function') return false;

        try {
            const accounts = await provider.request({ method: 'eth_accounts' });
            const normalized = normalizeAccounts(accounts);
            if (normalized.length === 0) return false;
            const chainId = await readChainId(provider);
            finalizeConnection(entry, normalized, chainId, { isAutoConnect: true });
            return true;
        } catch (err) {
            console.warn('Wallet auto-connect failed', err);
            return false;
        }
    }

    async function scheduleAutoConnectAttempt(attempt = 0) {
        if (autoConnectAttempted) return;
        if (providerRegistry.size === 0) {
            if (attempt > 6) {
                autoConnectAttempted = true;
                return;
            }
            setTimeout(() => scheduleAutoConnectAttempt(attempt + 1), 250);
            return;
        }

        autoConnectAttempted = true;
        const storage = globalScope.PersistentStorage;
        if (!storage) return;
        try {
            if (storage.ready && typeof storage.ready.then === 'function') {
                await storage.ready;
            }
        } catch (_) {
            // Ignore readiness errors and keep going
        }
        const lastConnectorId = storage.getItem ? storage.getItem(STORAGE_KEYS.lastConnector) : null;
        if (lastConnectorId) {
            await tryAutoConnect(lastConnectorId);
        }
    }

    // The connector dialog: the shared dialog (CbDialog, js/ui/dialogs.js) on the upper rung, so it
    // opens above the agent dialog or a create dialog that asked for a wallet. One cb-option row per
    // detected wallet. wallet-modal, wallet-modal-overlay, wallet-modal-close and the data-wallet-*
    // attributes are hooks for scripts and the e2e specs; they paint nothing.
    function hasConnectedWallet(chain) {
        const connected = state => state?.status === 'connected' && state.accounts?.length > 0;
        const solana = globalScope.solanaWalletManager;
        if (chain === 'solana') {
            const provider = solana?.getProvider?.();
            return !!provider?.publicKey && typeof provider.signTransaction === 'function';
        }
        if (chain === 'evm') return connected(walletManager.getState());
        return connected(walletManager.getState()) || connected(solana?.getState?.());
    }

    function openConnectorDialog(chain) {
        if (connectorModal) {
            return connectorModal;
        }

        const modalStrings = {
            title: translate('wallet.modal.title', 'Connect a wallet'),
            closeAria: translate('wallet.modal.closeAria', 'Close wallet modal'),
            description: translate('wallet.modal.description', 'Select one of the detected wallets to continue.')
        };
        const getConnectedMessage = () => translate('wallet.modal.connected', 'Wallet connected');

        const content = document.createElement('div');
        content.innerHTML = `
            <p class="wallet-modal-description" data-i18n-key="wallet.modal.description">${modalStrings.description}</p>
            <div class="wallet-options" data-wallet-options></div>
            <div class="wallet-modal-error" data-wallet-modal-error role="status" aria-live="polite"></div>
        `;
        const dialog = globalScope.CbDialog.open({
            title: modalStrings.title,
            size: 'sm',
            top: true,
            className: 'wallet-modal',
            overlayClassName: 'wallet-modal-overlay',
            closeLabel: modalStrings.closeAria,
            body: Array.from(content.childNodes),
            // The ×, a backdrop press and Escape close the dialog itself; this lets go of the rest.
            onClose: () => destroyConnectorModal()
        });
        const closeButton = dialog.header.querySelector('.close-circle-btn');
        closeButton.classList.add('wallet-modal-close');
        closeButton.setAttribute('data-wallet-modal-close', '');

        applyTranslationsTo(dialog.body);

        const detachProvidersListener = walletManager.on('providersChanged', () => {
            renderConnectorOptions();
        });

        const maybeCloseOnConnected = () => {
            if (hasConnectedWallet(chain)) {
                setModalState({ message: getConnectedMessage(), isError: false, disableAll: false });
                scheduleModalClose();
            }
        };
        const detachSolanaConnect = globalScope.solanaWalletManager?.on('connect', maybeCloseOnConnected);
        const detachStateListener = walletManager.on('stateChanged', maybeCloseOnConnected);

        // Safety: poll while modal is open to catch mobile deep-link returns
        connectorModalCheckTimer = setInterval(maybeCloseOnConnected, 500);

        dialog.body.addEventListener('click', event => {
            const button = event.target.closest('[data-wallet-connector]');
            if (!button) {
                return;
            }
            const connectorId = button.getAttribute('data-wallet-connector');
            if (!connectorId) return;
            handleConnectorSelection(connectorId, button);
        });

        connectorModal = {
            dialog,
            chain,
            closeTimer: null,
            detachProvidersListener,
            detachSolanaConnect,
            detachStateListener
        };

        return connectorModal;
    }

    function renderConnectorOptions() {
        if (!connectorModal || connectorModal.connecting) return;
        const { body } = connectorModal.dialog;
        const list = body.querySelector('[data-wallet-options]');
        const errorNode = body.querySelector('[data-wallet-modal-error]');
        if (errorNode) {
            errorNode.textContent = '';
        }
        if (!list) return;

        const evmConnectors = connectorModal.chain === 'solana' ? [] : walletManager.getConnectors();
        const solanaConnectors = (connectorModal.chain !== 'evm' && globalScope.solanaWalletManager && typeof globalScope.solanaWalletManager.getConnectors === 'function')
            ? globalScope.solanaWalletManager.getConnectors()
            : [];

        // Merge connectors: deduplicate wallets that appear in both EVM and Solana lists
        const evmNameMap = new Map();
        evmConnectors.forEach(c => evmNameMap.set(c.name.toLowerCase(), c));

        const connectors = evmConnectors.map(c => {
            const solMatch = solanaConnectors.find(sc => sc.name.toLowerCase() === c.name.toLowerCase());
            if (solMatch) {
                return { ...c, solanaConnectorId: solMatch.id, chains: 'both' };
            }
            return { ...c, chains: 'evm' };
        });
        // Add Solana-only connectors (not already merged)
        solanaConnectors.forEach(sc => {
            if (!evmNameMap.has(sc.name.toLowerCase())) {
                connectors.push({ ...sc, id: sc.id, name: sc.name, type: 'solana', chains: 'solana' });
            }
        });

        if (!connectors.length) {
            const emptyText = translate(
                'wallet.modal.empty',
                'No wallets found. If you have a wallet installed, open it first, then open this site from inside its browser and then you will be able to connect.'
            );
            list.innerHTML = `<div class="wallet-modal-empty" data-i18n-key="wallet.modal.empty">${emptyText}</div>`;
            applyTranslationsTo(list);
            return;
        }

        const safeIconUrl = (value) => {
            if (typeof value !== 'string') return null;
            const trimmed = value.trim();
            if (!trimmed) return null;
            if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
            if (typeof safeHttpUrl === 'function') return safeHttpUrl(trimmed);
            try {
                const parsed = new URL(trimmed);
                return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
            } catch (_) { return null; }
        };
        const esc = value => (typeof escapeHtml === 'function' ? escapeHtml(value) : String(value ?? ''));

        // A wallet is a cb-option row (its icon, name and where it was found); a wallet that speaks
        // both chains is one row with an Ethereum / Solana pair of small buttons.
        const connectorsHtml = connectors.map(connector => {
            const safeIcon = safeIconUrl(connector.icon);
            const iconHtml = safeIcon
                ? `<img src="${esc(safeIcon)}" alt="" class="wallet-option-icon">`
                : '<i class="cb-option__icon fa-solid fa-wallet" aria-hidden="true"></i>';
            const originKey = connector.type === 'solana' ? null : (connector.origin ? null : (connector.type === 'eip6963' ? 'wallet.modal.provider.eip6963' : 'wallet.modal.provider.injected'));
            const originLabel = connector.type === 'solana' ? 'Solana' : (connector.origin ? connector.origin : translate(originKey, connector.type === 'eip6963' ? 'EIP-6963 Provider' : 'Injected Provider'));
            const originAttrs = originKey ? ` data-i18n-key="${esc(originKey)}"` : '';
            const safeId = esc(connector.id);
            const safeName = esc(connector.name);

            if (connector.chains === 'both') {
                // Dual-chain wallet: show two chain buttons side by side
                const safeSolanaId = esc(connector.solanaConnectorId);
                return `
                <div class="wallet-option-dual" data-wallet-dual="${safeId}">
                    ${iconHtml}
                    <span class="cb-option__text">
                        <span class="cb-option__title">${safeName}</span>
                    </span>
                    <span class="cb-actions">
                        <button type="button" class="btn btn-sm" data-wallet-connector="${safeId}" title="Connect as EVM (Ethereum)">Ethereum</button>
                        <button type="button" class="btn btn-sm" data-wallet-connector="${safeSolanaId}" title="Connect as Solana">Solana</button>
                    </span>
                </div>
                `;
            }

            return `
                <button type="button" class="cb-option" data-wallet-connector="${safeId}">
                    ${iconHtml}
                    <span class="cb-option__text">
                        <span class="cb-option__title">${safeName}</span>
                        <span class="cb-option__desc"${originAttrs}>${esc(originLabel)}</span>
                    </span>
                </button>
            `;
        }).join('');

        list.innerHTML = connectorsHtml;
        applyTranslationsTo(list);
    }

    // The status line under the list (connecting…, connected, or the error) and the rows' enabled state.
    function setModalState({ message, isError, disableAll }) {
        if (!connectorModal) return;
        const { body } = connectorModal.dialog;
        const errorNode = body.querySelector('[data-wallet-modal-error]');
        if (errorNode) {
            errorNode.textContent = message || '';
            errorNode.classList.toggle('error', Boolean(isError));
        }
        const buttons = body.querySelectorAll('[data-wallet-connector]');
        buttons.forEach(button => {
            button.disabled = Boolean(disableAll);
        });
    }

    async function handleConnectorSelection(connectorId, buttonNode) {
        const openedModal = connectorModal;
        if (!openedModal || openedModal.connecting) return;
        const evmConnectors = walletManager.getConnectors();
        const solanaConnectors = (globalScope.solanaWalletManager && typeof globalScope.solanaWalletManager.getConnectors === 'function')
            ? globalScope.solanaWalletManager.getConnectors()
            : [];
        const isSolana = connectorId.startsWith('solana-') || solanaConnectors.some(c => c.id === connectorId);
        const entry = isSolana
            ? solanaConnectors.find(conn => conn.id === connectorId)
            : evmConnectors.find(conn => conn.id === connectorId);

        if (!entry) {
            setModalState({ message: translate('wallet.modal.unavailable', 'Selected wallet is no longer available.'), isError: true });
            return;
        }

        openedModal.connecting = true;
        try {
            setModalState({
                message: translate('wallet.modal.connecting', 'Connecting to {{wallet}}...', { wallet: entry.name }),
                disableAll: true,
                isError: false
            });
            const manager = isSolana ? globalScope.solanaWalletManager : walletManager;
            await globalScope.BusyControl.track(buttonNode, () => manager.connect(connectorId));
            // A request can outlive the picker (for example a mobile wallet handoff). Never let
            // its completion close a newer picker opened for another action.
            if (connectorModal !== openedModal) return;
            if (openedModal.chain === 'solana' && !hasConnectedWallet('solana')) {
                setModalState({ message: translate('wallet.modal.unusable', 'The selected wallet cannot be used in this browser session.'), disableAll: false, isError: true });
                return;
            }
            walletManager.closeConnectorModal();
        } catch (err) {
            if (connectorModal === openedModal) setModalState({ message: describeError(err), disableAll: false, isError: true });
        } finally {
            openedModal.connecting = false;
        }
    }

    // Lets go of the listeners and the poll, then closes the dialog. Runs once: from
    // closeConnectorModal(), or as the dialog's onClose when it closed itself (×, backdrop, Escape),
    // in which case its close() is a no-op.
    function destroyConnectorModal() {
        if (!connectorModal) return;
        const { dialog, detachProvidersListener, detachSolanaConnect, detachStateListener, closeTimer } = connectorModal;
        connectorModal = null;
        if (closeTimer) clearTimeout(closeTimer);
        if (detachProvidersListener) {
            detachProvidersListener();
        }
        if (typeof detachSolanaConnect === 'function') {
            detachSolanaConnect();
        }
        if (detachStateListener) {
            detachStateListener();
        }
        if (connectorModalCheckTimer) {
            clearInterval(connectorModalCheckTimer);
            connectorModalCheckTimer = null;
        }
        dialog.close();
    }

    function scheduleModalClose() {
        const modal = connectorModal;
        if (!modal || modal.closeTimer) return;
        modal.closeTimer = setTimeout(() => {
            if (connectorModal === modal) walletManager.closeConnectorModal();
        }, 300);
    }

    const walletManager = {
        getState() {
            return cloneState();
        },
        getProvider() {
            return activeProvider;
        },
        getConnectors() {
            const connectors = Array.from(providerRegistry.values()).map(mapConnector);
            const priorityOrder = {
                'MetaMask': 0,
                'Coinbase Wallet': 1,
                'Brave Wallet': 2
            };
            return connectors.sort((a, b) => {
                const weightA = priorityOrder[a.name] !== undefined ? priorityOrder[a.name] : 10;
                const weightB = priorityOrder[b.name] !== undefined ? priorityOrder[b.name] : 10;
                if (weightA !== weightB) return weightA - weightB;
                return a.name.localeCompare(b.name);
            });
        },
        async connect(connectorId) {
            const entry = providerRegistry.get(connectorId);
            if (!entry) {
                const error = new Error(translate('wallet.modal.unavailable', 'Selected wallet is no longer available.'));
                updateState({ error: error.message });
                broadcast('error', { error });
                throw error;
            }
            if (!entry.provider || typeof entry.provider.request !== 'function') {
                const error = new Error(translate('wallet.modal.unusable', 'The selected wallet cannot be used in this browser session.'));
                updateState({ error: error.message });
                broadcast('error', { error });
                throw error;
            }

            updateState({ status: 'connecting', error: null });
            try {
                let accounts = [];
                let chainIdFromSession = null;

                const requested = await entry.provider.request({ method: 'eth_requestAccounts' });
                accounts = Array.isArray(requested) ? requested : [];

                const normalized = normalizeAccounts(accounts);
                if (normalized.length === 0) {
                    throw new Error(translate('wallet.modal.noAccounts', 'No accounts were returned by the wallet.'));
                }
                const chainId = chainIdFromSession || await readChainId(entry.provider);
                finalizeConnection(entry, normalized, chainId, { isAutoConnect: false });

                return cloneState();
            } catch (err) {
                console.warn('Wallet connect error', err);
                const message = describeError(err);
                updateState({ status: 'idle', error: message, connectorId: null, connectorName: null, accounts: [], chainId: null, isAutoConnected: false });
                broadcast('error', { error: err });
                throw err;
            }
        },
        async switchChain(chainId) {
            const provider = activeProvider;
            if (!provider || typeof provider.request !== 'function') {
                const error = new Error('No connected wallet available to switch networks.');
                updateState({ error: error.message });
                broadcast('error', { error });
                throw error;
            }

            const targetHex = normalizeChainIdHex(chainId);
            if (!targetHex) {
                const error = new Error('Invalid chain id requested.');
                updateState({ error: error.message });
                broadcast('error', { error });
                throw error;
            }

            const currentHex = normalizeChainIdHex(state.chainId);
            if (currentHex && currentHex === targetHex) {
                return cloneState();
            }

            try {
                await provider.request({
                    method: 'wallet_switchEthereumChain',
                    params: [{ chainId: targetHex }]
                });
                const latestChainId = await readChainId(provider);
                const finalChainId = latestChainId || targetHex;
                updateState({ chainId: finalChainId, error: null });
                broadcast('chainChanged', { chainId: finalChainId, triggeredByUser: true });
                return cloneState();
            } catch (err) {
                console.warn('Wallet chain switch error', err);
                const message = err && err.code === 4902
                    ? 'Requested network is not available in your wallet. Please add it and try again.'
                    : describeError(err);
                updateState({ error: message });
                broadcast('error', { error: err, context: 'switchChain', chainId: targetHex });
                throw err;
            }
        },
        async disconnect(options = {}) {
            if (!state.connectorId && !activeProvider) {
                updateState({ status: 'idle', accounts: [], chainId: null, connectorId: null, connectorName: null, error: null, isAutoConnected: false });
                return;
            }

            const provider = activeProvider;
            detachProviderListeners();
            activeProvider = null;
            const previousConnectorId = activeConnectorId;
            activeConnectorId = null;

            if (provider && typeof provider.disconnect === 'function' && !options.triggeredByProvider) {
                try {
                    await provider.disconnect();
                } catch (err) {
                    console.warn('Wallet disconnect request failed', err);
                }
            }

            clearPersistedConnector();
            updateState({ status: 'idle', accounts: [], chainId: null, connectorId: null, connectorName: null, error: null, isAutoConnected: false });
            broadcast('disconnect', {
                previousConnectorId: previousConnectorId,
                triggeredByProvider: Boolean(options.triggeredByProvider),
                error: options.error || null
            });
        },
        async tryAutoConnect() {
            autoConnectAttempted = true;
            const storage = globalScope.PersistentStorage;
            if (!storage) return false;
            try {
                if (storage.ready && typeof storage.ready.then === 'function') {
                    await storage.ready;
                }
            } catch (_) {
                // ignore readiness failure
            }
            const lastConnectorId = storage.getItem ? storage.getItem(STORAGE_KEYS.lastConnector) : null;
            return tryAutoConnect(lastConnectorId);
        },
        on(event, handler) {
            if (typeof handler !== 'function') {
                return () => { };
            }
            const listener = evt => handler(evt.detail);
            eventHub.addEventListener(event, listener);
            return () => eventHub.removeEventListener(event, listener);
        },
        off(event, handler) {
            if (typeof handler !== 'function') return;
            eventHub.removeEventListener(event, handler);
        },
        openConnectorModal(options = {}) {
            // Re-run provider detection when the user explicitly opens the modal to catch late-injected wallets
            try {
                detectLegacyProviders();
                globalScope.dispatchEvent(new Event('eip6963:requestProvider'));
            } catch (_) { /* ignore detection refresh failures */ }

            // { chain: 'solana' | 'evm' } offers that chain's wallets only; without it, both.
            const chain = options.chain === 'solana' || options.chain === 'evm' ? options.chain : null;
            if (connectorModal) return connectorModal;
            if (hasConnectedWallet(chain)) return null;
            openConnectorDialog(chain);
            renderConnectorOptions();
            return connectorModal;
        },
        closeConnectorModal() {
            destroyConnectorModal();
        }
    };

    function initialize() {
        detectEip6963Providers();
        detectLegacyProviders();

        if (document && document.readyState !== 'complete') {
            globalScope.addEventListener('load', () => detectLegacyProviders());
        } else {
            setTimeout(detectLegacyProviders, 0);
        }

        // Fallback detection for browsers that inject providers after a delay
        setTimeout(detectLegacyProviders, 500);
        setTimeout(detectLegacyProviders, 1500);

        scheduleAutoConnectAttempt();
    }

    globalScope.walletManager = walletManager;
    initialize();
})();
