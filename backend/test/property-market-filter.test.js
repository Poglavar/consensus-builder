// Regression checks for Market's "Only mine" wallet gate and Bets' locale-formatted UTC deadlines.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { makeDocument } from './helpers/fake-dom.js';

function bootPropertyMarket({ wallet = null, cityCode = 'zg', cityId = null, normalizeCity = null, bounds = null, listImpl = null, cityLabels = {} } = {}) {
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
        location: { href: 'http://localhost:5201/?city=zg' },
        i18n: { t: key => key },
        resolveCurrentCityCode: () => cityCode,
        ...(normalizeCity ? { normalizeCityCodeForApi: normalizeCity } : {}),
        ...(cityId !== null || Object.keys(cityLabels).length ? {
            CityConfigManager: {
                getCurrentCityId: () => cityId,
                getCityLabel: id => cityLabels[id] || id
            }
        } : {}),
        ...(bounds ? {
            map: {
                getBounds: () => bounds,
                on: () => {}
            }
        } : {}),
        MapShell: { isOpen: id => id === 'market-sheet' },
        PropertyOfferLayer: { isVisible: () => false, setVisible: async () => {} },
        PropertyOfferDialog: {
            assetLabel: asset => (asset?.kind === 'flat' ? `Flat ${asset.unit}` : `Plot ${asset?.id || ''}`),
            money: (price, currency) => `${price} ${currency}`,
            assetHref: (asset, city) => `http://localhost:5201/?city=${encodeURIComponent(city || '')}`
        },
        PropertyOfferSolanaBridge: { connectedWallet: () => currentWallet },
        PropertyOfferSync: {
            list: async filters => {
                listCalls.push(filters);
                return listImpl ? listImpl(filters) : { propertyOffers: [], hasMore: false, nextOffset: 0 };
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
        const onlyMine = checkboxes[0];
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

    it('switches between Map area, canonical This city, and World scopes and paginates with Show more', async () => {
        const bounds = { getWest: () => 15.9, getSouth: () => 45.8, getEast: () => 16.0, getNorth: () => 45.9 };
        const offer = (cid, city, id) => ({
            cid, status: 'open',
            content: { city, direction: 'sell', price: '100', currency: 'USDC', asset: { kind: 'parcel', id, at: '45.8,15.9,18' } }
        });
        const m = bootPropertyMarket({
            cityCode: 'zg',
            normalizeCity: c => (c === 'zg' ? 'zagreb' : c),
            cityLabels: { zagreb: 'Zagreb', bogota: 'Bogotá' },
            bounds,
            listImpl: filters => {
                if (!filters.city && !filters.bbox) {
                    if (filters.offset === 0) return { propertyOffers: [offer('cid-1', 'bogota', 'B-1')], hasMore: true, nextOffset: 1 };
                    return { propertyOffers: [offer('cid-2', 'zagreb', 'Z-2')], hasMore: false, nextOffset: null };
                }
                return { propertyOffers: [], hasMore: false, nextOffset: null };
            }
        });

        const flush = () => new Promise(resolve => setTimeout(resolve, 0));
        await m.window.PropertyMarket.load();
        expect(m.listCalls[0]).toMatchObject({ bbox: '15.90000,45.80000,16.00000,45.90000', limit: 30, offset: 0 });
        expect(m.listCalls[0].city).toBeUndefined();

        m.content.querySelector('[data-market-control="scope:city"]').dispatchEvent({ type: 'click' });
        await flush();
        expect(m.listCalls[1]).toMatchObject({ city: 'zagreb', limit: 30, offset: 0 });
        expect(m.listCalls[1].bbox).toBeUndefined();

        m.content.querySelector('[data-market-control="scope:world"]').dispatchEvent({ type: 'click' });
        await flush();
        expect(m.listCalls[2].city).toBeUndefined();
        expect(m.listCalls[2].bbox).toBeUndefined();
        expect(m.content.querySelectorAll('.property-market__row')).toHaveLength(1);
        expect(m.content.querySelector('.property-market__city').textContent).toBe('Bogotá');

        const more = m.content.querySelector('[data-market-control="more"]');
        expect(more).not.toBeNull();
        more.dispatchEvent({ type: 'click' });
        await flush();
        expect(m.listCalls[3]).toMatchObject({ offset: 1, limit: 30 });
        expect(m.content.querySelectorAll('.property-market__row')).toHaveLength(2);
        expect(m.content.querySelector('[data-market-control="more"]')).toBeNull();
    });

    it('disables This city scope when in explore mode', async () => {
        const m = bootPropertyMarket({ cityCode: 'explore', cityId: 'explore' });
        await m.window.PropertyMarket.load();
        const cityBtn = m.content.querySelector('[data-market-control="scope:city"]');
        expect(cityBtn.disabled).toBe(true);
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
