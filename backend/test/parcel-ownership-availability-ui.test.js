// Protect unavailable-source ownership UI without breaking simulated game ownership.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const ownershipTypeSource = readFileSync(
    new URL('../../frontend/js/parcels/ownership-type.js', import.meta.url),
    'utf8'
);
const source = readFileSync(
    new URL('../../frontend/js/parcels/ownership-ui.js', import.meta.url),
    'utf8'
);
// The page loads shared-utils.js (escapeHtml) before the parcel UI; owner names are escaped with it.
const sharedUtilsSource = readFileSync(
    new URL('../../frontend/js/shared-utils.js', import.meta.url),
    'utf8'
);

function loadOwnershipUi({ ownership = false, gameRunning = false } = {}) {
    const target = { innerHTML: '' };
    const scope = {
        console,
        fetch: vi.fn(),
        tParcel: (key, _params, fallback) => ({
            'common.unknownOwner': 'Unknown owner',
            'common.unknown': 'Unknown'
        }[key] || fallback || key),
        formatPercentValue: value => `${value}%`,
        formatSharePercent: value => value,
        gameState: { isRunning: gameRunning },
        getCurrentDataSource: () => 'api.urbangametheory.xyz',
        CityConfigManager: { getCurrentCityConfig: () => ({ parcels: { ownership } }) }
    };
    scope.window = scope;
    const context = createContext(scope);
    runInContext(sharedUtilsSource, context);
    runInContext(ownershipTypeSource, context);
    runInContext(source, context);
    return { ui: scope.ParcelsOwnershipUi, target, scope };
}

describe('geometry-only parcel ownership UI', () => {
    it('skips public lookup and placeholder owners for geometry-only parcels', async () => {
        const { ui, target, scope } = loadOwnershipUi();

        expect(ui.shouldUseRealParcelOwners()).toBe(false);
        expect(ui.mapOwnerRecordsToSlots('GEOM-1')).toEqual([]);
        expect(ui.getParcelOwnerSlots('GEOM-1')).toEqual([]);
        expect(await ui.getRealParcelOwners('GEOM-1')).toEqual([]);
        expect(await ui.fetchOwnerDataForParcel('GEOM-1')).toEqual({ owners: [], slots: [] });
        expect(await ui.ensureParcelOwnerSlots('GEOM-1')).toEqual([]);

        expect(ui.publicOwnershipSource('GEOM-1')).toBeNull();
        expect(target.innerHTML).toBe('');
        expect(scope.fetch).not.toHaveBeenCalled();
    });

    it('keeps an adapter-provided canonical ownerType in the rendered badge', async () => {
        const { ui, target, scope } = loadOwnershipUi({ ownership: true });
        scope.getBackendBase = () => 'http://backend.test';
        scope.__parcelOwnershipRequest = {
            parcelSourceIdFor: () => 'parcel-nyc',
            ownershipRequestPath: () => '/parcel-ownership/parcel-nyc/US-NY-1',
            ownersFromOwnershipRecord: record => record.owners
        };
        scope.fetch.mockResolvedValue({
            ok: true,
            json: async () => ({
                contract: 'parcel-ownership/1',
                attribution: 'NYC tax roll',
                observedAt: '2024',
                owners: [
                    { name: 'Acme Holdings LLC', ownerType: 'company', shareText: '1/3', sharePercent: 33.3333 },
                    { name: 'Company without share', ownerType: 'company', shareText: null, sharePercent: null },
                    { name: 'Zero share', ownerType: 'private individual', shareText: '0/1', sharePercent: 0 }
                ]
            })
        });

        const source = ui.publicOwnershipSource('US-NY-1');
        expect(source.label).toContain('New York State Tax Parcels');
        await ui.mountPublicOwners(target, 'US-NY-1', source.id);

        expect(target.innerHTML).toContain('ownership-type-company');
        expect(target.innerHTML).toContain('Owners</span> (2)');
        expect(target.innerHTML).toContain(source.label);
        expect(target.innerHTML).not.toContain('NYC tax roll');
        expect(target.innerHTML).toContain('Source observed · 2024');
        expect(target.innerHTML).toContain('1/3');
        expect(target.innerHTML).toContain('Share unavailable');
        expect(target.innerHTML).not.toContain('33.3333%');
        expect(target.innerHTML).not.toContain('Zero share');
    });

    it('says "No owner data" when a source with ownership answers with no owners, instead of inventing a single owner', async () => {
        const { ui, target, scope } = loadOwnershipUi({ ownership: true });
        scope.tParcel = (key, _params, fallback) => ({ 'common.unknown': 'Unknown' }[key] || fallback || key);
        scope.getBackendBase = () => 'http://backend.test';
        scope.__parcelOwnershipRequest = {
            parcelSourceIdFor: () => 'parcel-bg',
            ownershipRequestPath: (sourceId, parcelId) => `/parcel-ownership/${sourceId}/${parcelId}`,
            ownersFromOwnershipRecord: record => record.owners
        };
        scope.fetch.mockResolvedValue({ ok: true, json: async () => ({ contract: 'parcel-ownership/1', owners: [] }) });

        expect(await ui.getRealParcelOwners('SR-703648-1119/1')).toEqual([]);
        await ui.mountPublicOwners(target, 'SR-703648-1119/2', 'parcel-bg');
        expect(target.innerHTML).toContain('No owner data');
        expect(target.innerHTML).not.toMatch(/Single owner|100%/);
        expect(target.innerHTML).not.toContain('Owners</span> (');
        expect(scope.fetch).toHaveBeenCalledWith('http://backend.test/parcel-ownership/parcel-bg/SR-703648-1119/1', expect.anything());
    });

    it('translates its strings through the page i18n when no tParcel helper exists (the app defines none)', async () => {
        const { ui, target, scope } = loadOwnershipUi({ ownership: true });
        delete scope.tParcel;
        scope.i18n = { t: key => ({ 'panel.parcel.owner.noData': 'Nema podataka o vlasnicima' }[key] || key) };
        scope.getBackendBase = () => 'http://backend.test';
        scope.__parcelOwnershipRequest = { ownershipRequestPath: () => '/parcel-ownership/oss-wfs/HR-1' };
        scope.fetch.mockResolvedValue({ ok: false, status: 404 });

        await ui.mountPublicOwners(target, 'HR-1', 'oss-wfs');

        expect(target.innerHTML).toContain('Nema podataka o vlasnicima');
    });

    it('keeps simulated owner slots available in game mode when the city source has no ownership data', async () => {
        const { ui, scope } = loadOwnershipUi({ ownership: false, gameRunning: true });

        expect(ui.shouldUseRealParcelOwners()).toBe(false);
        expect(ui.getParcelOwnerSlots('GEOM-1')).toEqual([expect.objectContaining({
            displayName: 'Single owner',
            shareText: '100%',
            type: 'unknown',
            placeholder: true
        })]);
        const data = await ui.fetchOwnerDataForParcel('GEOM-1');
        expect(data.owners).toEqual([]);
        expect(data.slots).toHaveLength(1);
        expect(await ui.ensureParcelOwnerSlots('GEOM-1')).toHaveLength(1);
        expect(scope.fetch).not.toHaveBeenCalled();
    });
});
