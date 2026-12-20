// A city's land price zones are read on demand. The adapter returns economic observations on
// WGS84 polygons. A missing observation leaves a gap, never a zero or a scenario assumption.
(function (root, factory) {
    const api = factory(root?.SourceRuntime || require('./source-runtime.js'), root?.EconomicSources || require('./economic-sources.js'));
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.LandValueSources = api;
})(typeof window === 'undefined' ? null : window, function (runtime, economics) {
    'use strict';
    const source = runtime.source('land-values', 'ppv-land', {
        id: 'zagreb-ppv', name: 'Grad Zagreb · Plan približnih vrijednosti (PPV)',
        url: 'https://zagreb.lol/api/ppv/blocks?metric=land&slot=1'
    });
    function ppv(data, config) {
        if (data?.type !== 'FeatureCollection' || data.metric !== 'land' || data.slot !== 1
            || !Array.isArray(data.features) || data.partial || data.truncated) throw new Error('Invalid land layer');
        const features = [];
        for (const { id, geometry, properties } of data.features) {
            if (!(properties?.value > 0) || !['Polygon', 'MultiPolygon'].includes(geometry?.type)) continue;
            const [rate] = economics.adapters['rate-table']({ ...config, adapter: 'rate-table', version: 1,
                rates: [{ metric: 'land', unit: 'm2-land', basis: 'market', amount: properties.value, currency: 'EUR',
                    asOf: properties.effective_date?.slice(0, 10), scope: properties.block_name }] });
            features.push({ type: 'Feature', id, geometry, properties: rate });
        }
        return { type: 'FeatureCollection', features };
    }
    const registry = runtime.createRegistry({
        abstraction: 'land-values', runtime: 'browser', required: ['zones'], sources: [source],
        adapters: { 'ppv-land': { custom: false, create: (config, { fetchImpl = fetch }) => ({
            async zones() {
                // One city layer, independent of the selected parcel, design or map view.
                const response = await fetchImpl(config.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
                if (!response.ok) throw new Error('Land layer HTTP ' + response.status);
                return ppv(await response.json(), config);
            }
        }) } }
    });
    const layers = new Map();
    function load(city, fetchImpl = fetch) {
        const id = city?.landValues?.source;
        if (!id) return Promise.resolve(null);
        if (!layers.has(id)) {
            const request = registry.open(id, { fetchImpl }).zones().catch(error => { layers.delete(id); throw error; });
            layers.set(id, request);
        }
        return layers.get(id);
    }
    return Object.freeze({ registry, load });
});
