// Regression checks for Market's "Only mine" wallet gate and Bets' locale-formatted UTC deadlines.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { makeDocument } from './helpers/fake-dom.js';

function bootPropertyMarket({ wallet = null, cityCode = 'zg', cityId = null, normalizeCity = null, bounds = null, listImpl = null, cityLabels = {} } = {}) {
    const document = makeDocument();
    const createElement = document.createElement;
    document.createElement = tag => {
        const element = createElement(tag);
        element.focus = () => { document.activeElement = element; };
        return element;
    };
    const content = document.createElement('div');
    content.id = 'market-sheet-content';
    document.body.appendChild(content);

    let currentWallet = wallet;
    const listCalls = [];
    let connectClicks = 0;
    const walletListeners = [];
    const window = {
        document,
        BusyControl: createRequire(import.meta.url)('../../frontend/js/ui/busy-control.js'),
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
        expect(m.content.querySelector('[data-market-control="expand-scope"]')).toBeNull();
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

    it.each([['zg', 'Show whole city', 'city'], ['explore', 'Show world', 'world'], ['', 'Show world', 'world']])
        ('expands an empty map area in "%s" with one click', async (cityCode, label, scope) => {
            let finish;
            const bounds = { getWest: () => 15, getSouth: () => 45, getEast: () => 16, getNorth: () => 46 };
            const m = bootPropertyMarket({ cityCode, bounds, listImpl: () => new Promise(resolve => { finish = resolve; }) });
            const shortcut = () => m.content.querySelector('[data-market-control="expand-scope"]');
            const pending = m.window.PropertyMarket.load();
            expect(shortcut()).toBeNull();
            finish({ propertyOffers: [] });
            await pending;
            expect(m.listCalls[0].bbox).toBe('15.00000,45.00000,16.00000,46.00000');
            expect(shortcut().textContent).toBe(label);
            shortcut().focus();
            shortcut().click();
            expect(shortcut()).toBeNull();
            const selected = () => m.content.querySelector(`[data-market-control="scope:${scope}"]`);
            expect(selected().getAttribute('aria-busy')).toBe('true');
            expect(selected().getAttribute('aria-pressed')).toBe('true');
            expect(m.window.document.activeElement).toBe(selected());
            expect(m.listCalls).toHaveLength(2);
            expect(m.listCalls[1].city).toBe(scope === 'city' ? cityCode : undefined);
            expect(m.listCalls[1].bbox).toBeUndefined();
            finish({ propertyOffers: [] });
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(selected().hasAttribute('aria-busy')).toBe(false);
            expect(m.window.document.activeElement).toBe(selected());
            expect(shortcut()).toBeNull();
        });

    it('does not offer expansion for a failed area query', async () => {
        const m = bootPropertyMarket({ listImpl: () => { throw new Error('Offline'); } });
        await m.window.PropertyMarket.load();
        expect(m.content.querySelector('.property-market__status').textContent).toBe('Offline');
        expect(m.content.querySelector('[data-market-control="expand-scope"]')).toBeNull();
    });

    it('keeps the shortcut out of a populated map area', async () => {
        const m = bootPropertyMarket({ listImpl: () => ({ propertyOffers: [{ cid: 'one', status: 'open',
            content: { city: 'zg', direction: 'sell', asset: { kind: 'parcel', id: '1' }, price: '5', currency: 'USDC' } }] }) });
        await m.window.PropertyMarket.load();
        expect(m.content.querySelectorAll('.property-market__row')).toHaveLength(1);
        expect(m.content.querySelector('[data-market-control="expand-scope"]')).toBeNull();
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
