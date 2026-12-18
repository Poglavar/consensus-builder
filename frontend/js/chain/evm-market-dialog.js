// The market of an agreement minted on an EVM chain, opened from the agreement panel's Bet action:
// its chance or outcome, the wallet's position, and the trade, open, settle, collect and reclaim
// actions, each through EvmAgreementBridge on the agreement's chain with the connected Ethereum
// wallet, paid in that chain's USDC. The Bets sheet and points stay on Solana; this is the one place
// an EVM market is read and traded. A thin DOM layer: what is offered comes from evm-market-view.js.
(function (root) {
    'use strict';
    if (!root || !root.document) return;
    const doc = root.document;

    function t(key, fallback, params) {
        const i18n = root.i18n;
        if (i18n && typeof i18n.t === 'function') {
            const value = i18n.t(key, params);
            if (value && value !== key) return value;
        }
        return String(fallback || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (params && name in params ? params[name] : match));
    }

    function el(tag, className, text) {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function button(className, text) {
        const node = el('button', className, text);
        node.type = 'button';
        return node;
    }

    // A segmented choice (css/primitives.css): the chosen option is aria-pressed.
    function segmented(label, options, onChange) {
        const group = el('div', 'cb-segmented cb-segmented--fill');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        const buttons = options.map(([value, text]) => {
            const option = button('cb-segmented__option', text);
            option.dataset.value = value;
            option.addEventListener('click', () => { select(value); onChange(value); });
            group.append(option);
            return option;
        });
        const select = value => buttons.forEach(option => option.setAttribute('aria-pressed', String(option.dataset.value === value)));
        select(options[0][0]);
        return { group, buttons, value: () => buttons.find(option => option.getAttribute('aria-pressed') === 'true').dataset.value };
    }

    function field(label, value) {
        const wrap = el('label', 'evm-market__field', label);
        const input = el('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.autocomplete = 'off';
        input.value = value;
        wrap.append(input);
        return { wrap, input };
    }

    const PROGRESS = {
        preparing: ['bets.trade.preparing', 'Preparing…'],
        awaiting_signature: ['bets.trade.sign', 'Confirm in your wallet…'],
        submitted: ['bets.trade.submitted', 'Waiting for confirmation…'],
        confirmed: ['bets.trade.confirmed', 'Confirmed']
    };

    // Opens the market dialog of `agreement`; `onClose` runs when it closes.
    async function open(agreement, { onClose = null } = {}) {
        const bridge = root.EvmAgreementBridge;
        const View = root.EvmMarketView;
        const ref = bridge.onchainRef(agreement);
        if (!ref) throw new Error('The agreement is not minted on an EVM chain.');
        const chain = bridge.chainName(ref.chainId);
        const usdc = units => `${View.formatUsdc(units)} USDC`;
        const sideWord = side => (side === 'yes' ? t('bets.row.yes', 'Yes') : t('bets.row.no', 'No'));
        const deadline = agreement.deadline ? new Date(agreement.deadline).toLocaleDateString() : '';

        const body = el('div', 'evm-market');
        const where = el('p', 'evm-market__meta', t('agreement.market.onChain', 'Traded in USDC on {{chain}}.', { chain }));
        const rule = el('p', 'evm-market__meta', t('bets.dialog.rule', 'YES wins if the agreement executes by its deadline. NO wins if it expires, is cancelled, or misses the deadline.'));
        const standing = el('p', 'evm-market__standing');
        const position = el('p', 'evm-market__position');
        const notice = el('p', 'evm-market__notice');

        const trade = el('section', 'evm-market__trade');
        const side = segmented(t('agreement.market.side', 'Outcome'), [['yes', sideWord('yes')], ['no', sideWord('no')]], () => invalidate());
        const action = segmented(t('agreement.market.action', 'Trade'), [['buy', t('bets.trade.buy', 'Buy shares')], ['sell', t('bets.trade.sell', 'Sell shares')]], () => { invalidate(); relabel(); });
        const amount = field(t('agreement.market.stake', 'Stake (USDC)'), '1');
        amount.input.addEventListener('input', () => invalidate());
        const quoteButton = button('btn', t('agreement.market.quote', 'Get quote'));
        const tradeButton = button('btn btn-primary', t('bets.trade.buy', 'Buy shares'));
        const quoteLine = el('p', 'evm-market__quote');
        const tradeActions = el('div', 'cb-actions cb-actions--grid');
        tradeActions.append(quoteButton, tradeButton);
        // The quote sits above its buttons, so it stays in view on a phone's sheet.
        trade.append(side.group, action.group, amount.wrap, quoteLine, tradeActions);

        const opening = el('section', 'evm-market__open');
        const liquidity = field(t('bets.trade.liquidity', 'Liquidity setting'), '5');
        const fundingLine = el('p', 'evm-market__meta');
        const openButton = button('btn btn-primary', t('bets.row.openMarket', 'Open a USDC market'));
        opening.append(liquidity.wrap, fundingLine, openButton);
        liquidity.input.addEventListener('input', () => describeFunding());

        const settleButton = button('btn', t('bets.row.settle', 'Settle market'));
        const collectButton = button('btn btn-success', '');
        const reclaimButton = button('btn', t('agreement.market.reclaim', 'Take back the market’s funding'));
        const after = el('div', 'cb-actions cb-actions--stack');
        after.append(settleButton, collectButton, reclaimButton);

        const status = el('p', 'evm-market__status');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.tabIndex = -1;
        const receipt = el('a', 'cb-link cb-link--external', t('panel.proposal.lifecycle.viewOnExplorer', 'View on explorer'));
        receipt.target = '_blank';
        receipt.rel = 'noopener noreferrer';
        receipt.hidden = true;

        body.append(where, rule, standing, position, notice, trade, opening, after, status, receipt);
        const controls = [...side.buttons, ...action.buttons, amount.input, quoteButton, tradeButton, liquidity.input, openButton, settleButton, collectButton, reclaimButton];

        let state = null;
        let offered = null;
        let quoted = null;
        let busy = false;

        function invalidate() {
            quoted = null;
            quoteLine.textContent = '';
            render();
        }

        function relabel() {
            const buying = action.value() === 'buy';
            amount.wrap.firstChild.textContent = buying ? t('agreement.market.stake', 'Stake (USDC)') : t('bets.trade.sharesToSell', 'Shares to sell');
            tradeButton.textContent = buying ? t('bets.trade.buy', 'Buy shares') : t('bets.trade.sell', 'Sell shares');
        }

        function describeFunding() {
            const b = View.parseUsdc(liquidity.input.value);
            // fundingFor(b) = ceil(b · ln 2), as AgreementMarkets takes it (README-agreement-markets.md).
            fundingLine.textContent = b ? t('agreement.market.funding', 'Opening takes {{amount}} from your wallet; what is left after settlement comes back to you.', { amount: usdc((b * 693147180559945309n + 10n ** 18n - 1n) / 10n ** 18n) }) : '';
        }

        function render() {
            const wallet = bridge.connectedWallet();
            offered = state ? View.view(state, { wallet, nowSeconds: state.now }) : null;
            if (offered) {
                standing.textContent = offered.outcome
                    ? (offered.outcome === 'yes' ? t('bets.row.resolvedYes', 'Settled YES · executed by deadline') : t('bets.row.resolvedNo', 'Settled NO · not executed by deadline'))
                    : offered.open ? t('agreement.market.chance', '{{percent}}% chance of YES', { percent: offered.chance })
                        : t('bets.dialog.next.needsPool', 'The agreement sponsor can open one market with YES and NO shares.');
                position.textContent = wallet && offered.open ? `${t('bets.trade.yourPosition', 'Your position')}: ${t('agreement.market.position', '{{yes}} YES · {{no}} NO', { yes: View.formatUsdc(state.positions.yes), no: View.formatUsdc(state.positions.no) })}` : '';
                notice.textContent = !wallet ? t('agreement.market.connect', 'Connect an Ethereum wallet to trade on {{chain}}.', { chain })
                    : offered.open && !offered.active && !offered.outcome ? t('bets.trade.closed', 'Trading has closed for this agreement.') : '';
                collectButton.textContent = offered.outcome ? t('panel.proposal.market.collect', 'Collect {{side}} winnings', { side: sideWord(offered.outcome) }) : '';
            }
            position.hidden = !position.textContent;
            quoteLine.hidden = !quoteLine.textContent;
            notice.hidden = !notice.textContent;
            trade.hidden = !offered || !offered.canTrade;
            opening.hidden = !offered || !offered.canOpen;
            settleButton.hidden = !offered || !offered.canSettle;
            collectButton.hidden = !offered || !offered.canCollect;
            reclaimButton.hidden = !offered || !offered.canReclaim;
            after.hidden = settleButton.hidden && collectButton.hidden && reclaimButton.hidden;
            controls.forEach(control => { control.disabled = busy; });
            tradeButton.disabled = busy || !quoted;
        }

        async function refresh() {
            state = await bridge.marketState({ agreement });
            render();
        }

        const onStatus = event => {
            const words = PROGRESS[event.state];
            if (words) status.textContent = t(words[0], words[1]);
        };

        // Runs one action on `control`: the control spins for its lifetime (BusyControl), every control
        // waits, and the outcome, its transaction and the market read back are shown.
        async function run(control, work) {
            if (busy) return;
            busy = true;
            render();
            receipt.hidden = true;
            try {
                await root.BusyControl.track(control, async () => {
                    const outcome = await work();
                    if (outcome && outcome.explorerUrl) { receipt.href = outcome.explorerUrl; receipt.hidden = false; }
                    if (outcome && outcome.message) status.textContent = outcome.message;
                    if (outcome && outcome.signature !== undefined) await refresh();
                });
            } catch (error) {
                quoted = null;
                quoteLine.textContent = '';
                status.textContent = error.shortMessage || error.message;
                console.warn(`[${new Date().toISOString()}] [EvmMarketDialog] ${error.code || 'error'}`, error);
            } finally {
                busy = false;
                render();
                // Focus stays on the control, or moves to the outcome when the action took the control away.
                if (!control.isConnected) return;
                if (!control.closest('[hidden]') && !control.disabled) control.focus({ preventScroll: true });
                else status.focus({ preventScroll: true });
            }
        }

        quoteButton.addEventListener('click', () => run(quoteButton, async () => {
            const typed = View.parseUsdc(amount.input.value);
            if (!typed) throw new Error(t('bets.trade.invalidAmount', 'Enter a valid positive amount within your balance or shares.'));
            const buying = action.value() === 'buy';
            const shares = buying ? View.sharesForStake(state, side.value(), typed) : typed;
            if (!shares) throw new Error(t('bets.trade.invalidAmount', 'Enter a valid positive amount within your balance or shares.'));
            quoted = await bridge.quoteMarket({ agreement, side: side.value(), shares, action: action.value() });
            quoteLine.textContent = buying
                ? t('bets.trade.buyQuote', 'Buy {{shares}} for at most {{amount}}', { shares: View.formatUsdc(shares), amount: usdc(quoted.amount) })
                : t('bets.trade.sellQuote', 'Sell {{shares}} for at least {{amount}}', { shares: View.formatUsdc(shares), amount: usdc(quoted.amount) });
            status.textContent = t('bets.trade.quoteGuard', 'If the price moves against this quote, the trade is rejected.');
        }));

        tradeButton.addEventListener('click', () => run(tradeButton, async () => {
            const quote = quoted;
            // The shown quote is the trade's bound: a new one is needed for another trade.
            quoted = null;
            quoteLine.textContent = '';
            const done = await bridge.tradeMarket({ agreement, side: quote.side, shares: quote.shares, action: quote.action, limit: quote.amount, onStatus });
            return { ...done, message: t('bets.trade.confirmed', 'Confirmed') };
        }));

        openButton.addEventListener('click', () => run(openButton, async () => {
            const b = View.parseUsdc(liquidity.input.value);
            if (!b) throw new Error(t('bets.trade.invalidAmount', 'Enter a valid positive amount within your balance or shares.'));
            const done = await bridge.openMarket({ agreement, b, onStatus });
            return { ...done, message: t('bets.row.opened', 'Market opened') };
        }));

        settleButton.addEventListener('click', () => run(settleButton, async () => {
            const done = await bridge.settleMarket({ agreement, onStatus });
            return { ...done, message: done.outcome === 'yes' ? t('bets.row.resolvedYes', 'Settled YES · executed by deadline') : t('bets.row.resolvedNo', 'Settled NO · not executed by deadline') };
        }));

        collectButton.addEventListener('click', () => run(collectButton, async () => {
            const done = await bridge.redeemMarket({ agreement, onStatus });
            return { ...done, message: t('panel.proposal.market.collectedMessage', 'Collected {{side}} winnings.', { side: sideWord(state.outcome) }) };
        }));

        reclaimButton.addEventListener('click', () => run(reclaimButton, async () => {
            const done = await bridge.reclaimMarket({ agreement, onStatus });
            return { ...done, message: t('agreement.market.reclaimed', 'Took back {{amount}}.', { amount: usdc(done.amount) }) };
        }));

        const title = agreement.published?.content?.title || agreement.title || agreement.id;
        root.CbDialog.open({
            title: deadline ? t('bets.trade.question', 'Will {{title}} execute by {{deadline}}?', { title, deadline }) : title,
            body, size: 'md', className: 'evm-market-dialog', onClose,
            actions: [{ id: 'close', label: t('modal.common.close', 'Close'), role: 'secondary' }]
        });
        describeFunding();
        render();
        status.textContent = t('bets.trade.preparing', 'Preparing…');
        try {
            await refresh();
            status.textContent = '';
        } catch (error) {
            status.textContent = error.shortMessage || error.message;
            console.warn(`[${new Date().toISOString()}] [EvmMarketDialog] the market could not be read`, error);
        }
    }

    root.EvmMarketDialog = Object.freeze({ open });
})(typeof window !== 'undefined' ? window : null);
