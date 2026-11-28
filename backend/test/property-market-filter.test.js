// Regression checks for Market's "Only mine" wallet gate and Bets' locale-formatted UTC deadlines.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { makeDocument } from './helpers/fake-dom.js';

function bootPropertyMarket({ wallet = null } = {}) {
    const document = makeDocument();
    const content = document.createElement('div');
    content.id = 'market-sheet-content';
    document.body.appendChild(content);

    let currentWallet = wallet;
    const listCalls = [];
    let connectClicks = 0;
    const walletListeners = [];
    const window = {
        document,
        i18n: { t: key => key },
        resolveCurrentCityCode: () => 'zg',
        MapShell: { isOpen: id => id === 'market-sheet' },
        PropertyOfferLayer: { isVisible: () => false, setVisible: async () => {} },
        PropertyOfferSolanaBridge: { connectedWallet: () => currentWallet },
        PropertyOfferSync: {
            list: async filters => {
                listCalls.push(filters);
                return { propertyOffers: [], hasMore: false, nextOffset: 0 };
            }
        },
        handleWalletButtonClick: () => { connectClicks += 1; },
        solanaWalletManager: {
            on: (event, fn) => { if (event === 'stateChanged') walletListeners.push(fn); }
        }
    };

    vm.runInNewContext(
        readFileSync(new URL('../../frontend/js/property-market.js', import.meta.url), 'utf8'),
        { window, document }
    );
    return {
        window,
        content,
        listCalls,
        getConnectClicks: () => connectClicks,
        setWallet(next) {
            currentWallet = next;
            walletListeners.forEach(fn => fn());
        }
    };
}

describe('PropertyMarket Only mine filter', () => {
    it('prompts to connect a wallet instead of fetching unfiltered offers when no wallet is connected', async () => {
        const m = bootPropertyMarket({ wallet: null });
        await m.window.PropertyMarket.load();
        expect(m.listCalls).toHaveLength(1);

        const checkboxes = [...m.content.querySelectorAll('input[type="checkbox"]')];
        const onlyMine = checkboxes[1];
        onlyMine.checked = true;
        onlyMine.dispatchEvent({ type: 'change' });
        await Promise.resolve();

        expect(m.listCalls).toHaveLength(1);
        const status = m.content.querySelector('.property-market__status');
        expect(status.textContent).toBe('Connect a Solana wallet first.');
        const connectBtn = m.content.querySelector('button.btn-primary');
        expect(connectBtn).not.toBeNull();
        expect(connectBtn.textContent).toBe('Connect wallet');
        connectBtn.dispatchEvent({ type: 'click' });
        expect(m.getConnectClicks()).toBe(1);

        m.setWallet('WalletPubkey1111111111111111111111111111111');
        await Promise.resolve();
        expect(m.listCalls).toHaveLength(2);
        expect(m.listCalls[1].maker).toBe('WalletPubkey1111111111111111111111111111111');
    });
});

describe('BetsUI deadline formatting', () => {
    it('formats UTC cutoffs via CbFormat instead of raw ISO strings', () => {
        const document = makeDocument();
        const window = { document };
        const context = vm.createContext({ window, document, Intl });
        vm.runInContext(
            readFileSync(new URL('../../frontend/js/format.js', import.meta.url), 'utf8'),
            context
        );
        vm.runInContext(
            readFileSync(new URL('../../frontend/js/bets/bets-ui.js', import.meta.url), 'utf8'),
            context
        );
        const formatted = window.BetsUI.deadline('2026-12-31T00:00:00Z');
        expect(formatted).toContain('UTC');
        expect(formatted).not.toContain('2026-12-31 00:00:00');
        expect(formatted).toMatch(/2026/);
    });
});
