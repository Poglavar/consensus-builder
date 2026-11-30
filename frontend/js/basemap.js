(function (global) {
    'use strict';

    var MAPTILER_API_KEY = 'kps68PDVgfwEhLNACcHe';
    var BASEMAP_STORAGE_KEY = 'cb_base_map';
    var BASEMAPS = {
        openstreetmap: global.BrowserSources.basemap('openstreetmap'),
        maptiler: global.BrowserSources.basemap('maptiler', { apiKey: MAPTILER_API_KEY }),
        openfreemap: global.BrowserSources.basemap('openfreemap')
    };
    // The maps that draw buildings of their own, which a city's own building source then doubles
    // (basemap-offer.js offers the one that does not).
    var DRAWS_BUILDINGS = ['openstreetmap', 'maptiler'];

    var tileErrorTracker = {
        totalErrors: 0,
        lastErrorTime: null,
        errors: []
    };

    var currentBaseMapKey = null;
    var baseTileLayer = null;

    function imageryChoice() {
        var city = global.CityConfigManager?.getCurrentCityId?.();
        return city ? global.ParcelSourceSettings?.choiceForCity(city, global, 'imagery') : null;
    }

    function getStoredBasemapKey() {
        if (imageryChoice()) return 'imagery';
        try {
            if (typeof global.PersistentStorage !== 'undefined' && global.PersistentStorage && typeof global.PersistentStorage.getItem === 'function') {
                var stored = global.PersistentStorage.getItem(BASEMAP_STORAGE_KEY);
                if (stored && BASEMAPS[stored]) {
                    return stored;
                }
            }
        } catch (_) { }
        return 'openstreetmap';
    }

    function storeBasemapKey(key) {
        if (!BASEMAPS[key]) return;
        try {
            if (typeof global.PersistentStorage !== 'undefined' && global.PersistentStorage && typeof global.PersistentStorage.setItem === 'function') {
                global.PersistentStorage.setItem(BASEMAP_STORAGE_KEY, key);
            }
        } catch (_) { }
    }

    function syncBasemapSelector(key) {
        try {
            var select = document.getElementById('tile-source-select');
            if (select && select.value !== key) {
                select.value = key;
            }
        } catch (_) { }
    }

    // A vector basemap: an empty group at once, filled when its renderer and style (the optional
    // `vectorBasemap` group) and the current tile build (its TileJSON) have loaded. If any of them
    // fails, OpenStreetMap is shown instead and a notice says why.
    function buildVectorLayer(map, key, config) {
        var group = L.layerGroup([], { attribution: config.options.attribution });
        var ensure = global.ensureOptionalTool;
        var renderer = typeof ensure === 'function' ? ensure('vectorBasemap') : Promise.reject(new Error('Optional tool loader unavailable.'));
        var build = global.fetch(config.tilejson).then(function (response) {
            if (!response.ok) throw new Error('TileJSON HTTP ' + response.status);
            return response.json();
        });
        Promise.all([renderer, build]).then(function (results) {
            if (baseTileLayer !== group) return;
            var tiles = results[1] && Array.isArray(results[1].tiles) ? results[1].tiles[0] : null;
            if (typeof tiles !== 'string' || !tiles) throw new Error('No tile address in ' + config.tilejson);
            var P = global.protomapsL, style = global.BasemapVectorStyle;
            var css = global.getComputedStyle(global.document.documentElement);
            var palette = style.readPalette(function (name) { return css.getPropertyValue(name); });
            group.addLayer(P.leafletLayer({ url: tiles, maxDataZoom: config.maxDataZoom, maxZoom: 23, backgroundColor: palette.ground,
                paintRules: style.paintRules(P, palette), labelRules: style.labelRules(P, palette) }));
        }).catch(function (error) {
            console.error('[' + new Date().toISOString() + '] [basemap] ' + key + ' could not be loaded; showing OpenStreetMap', error);
            if (baseTileLayer !== group) return;
            var noticeKey = 'basemap.vectorUnavailable', translated = global.i18n?.t?.(noticeKey);
            global.showEphemeralMessage?.(translated && translated !== noticeKey ? translated
                : 'The map without buildings could not be loaded, so OpenStreetMap is shown.', 6000, 'warning');
            currentBaseMapKey = null;
            applyBasemap(map, 'openstreetmap');
        });
        return group;
    }

    function buildBasemapLayer(key, map) {
        var source = key === 'imagery' ? imageryChoice() : null;
        var config = BASEMAPS[key] || BASEMAPS.openstreetmap;
        if (!source && config.vector) return buildVectorLayer(map, key, config);
        var layer;
        if (source) {
            var options = { maxZoom: 23, maxNativeZoom: source.maxZoom ?? 22, minZoom: source.minZoom ?? 0,
                attribution: global.ImagerySource.escapeAttribution(source.attribution || source.name) };
            if (source.bounds) options.bounds = [[source.bounds[1], source.bounds[0]], [source.bounds[3], source.bounds[2]]];
            var base = String(global.getBackendBase()).replace(/\/+$/, '');
            layer = L.tileLayer('', options);
            layer.getTileUrl = function (coords) { return global.ImagerySource.tileUrl(base, source, coords); };
            var failed = false;
            layer.on('load', function () { if (!failed) global.ParcelSourceSettings.clearFailure(global, 'imagery'); });
            layer.on('tileerror', function () {
                failed = true;
                var key = 'imagerySources.unavailable', translated = global.i18n?.t?.(key);
                global.ParcelSourceSettings.reportFailure(global, translated && translated !== key ? translated : 'Imagery could not be loaded. Retry or choose another source.',
                    'imagery', function () {
                        return new Promise(function (resolve) {
                            function settle() { layer.off('load remove', settle); resolve(); }
                            layer.on('load remove', settle);
                            failed = false;
                            layer.redraw();
                            if (!layer.isLoading()) settle();
                        });
                    });
            });
        } else {
            // Overzoom reuses native tiles; vector detail stays crisp without finer tile requests.
            layer = L.tileLayer(config.url, { ...config.options, maxZoom: 23,
                maxNativeZoom: config.options.maxNativeZoom ?? config.options.maxZoom });
        }

        layer.on('add', function () {
            var container = layer.getContainer();
            var size = layer.getTileSize();
            container.classList.add('raster-basemap');
            container.style.setProperty('--raster-tile-width', size.x + 'px');
            container.style.setProperty('--raster-tile-height', size.y + 'px');
        });

        layer.on('tileerror', function (error) {
            var tile = error.tile;
            if (!tile) return;

            var tileCoords = null;
            if (error.coords) {
                tileCoords = error.coords;
            } else if (layer._tiles) {
                for (var k in layer._tiles) {
                    var cachedTile = layer._tiles[k];
                    if (cachedTile.el && cachedTile.el.src === tile.src) {
                        tileCoords = cachedTile.coords;
                        break;
                    }
                }
            }

            tileErrorTracker.totalErrors++;
            tileErrorTracker.lastErrorTime = Date.now();

            var errorInfo = {
                timestamp: new Date().toISOString(),
                tileUrl: tile.src || 'unknown',
                coords: tileCoords ? { x: tileCoords.x, y: tileCoords.y, z: tileCoords.z } : null,
                basemap: key
            };

            tileErrorTracker.errors.push(errorInfo);
            if (tileErrorTracker.errors.length > 50) {
                tileErrorTracker.errors.shift();
            }

            console.error('[Map Tile Error]', {
                message: 'Tile failed to load',
                url: errorInfo.tileUrl,
                coordinates: errorInfo.coords,
                basemap: errorInfo.basemap,
                totalErrors: tileErrorTracker.totalErrors,
                error: error
            });
        });

        return layer;
    }

    function applyBasemap(map, key) {
        if (!map) return null;
        var targetKey = key === 'imagery' && imageryChoice() ? 'imagery' : BASEMAPS[key] ? key : 'openstreetmap';
        if (currentBaseMapKey === targetKey && baseTileLayer && map.hasLayer(baseTileLayer)) {
            return baseTileLayer;
        }
        if (baseTileLayer) {
            try {
                map.removeLayer(baseTileLayer);
                baseTileLayer.off();
            } catch (_) { }
        }

        tileErrorTracker.totalErrors = 0;
        tileErrorTracker.errors = [];

        global.ParcelSourceSettings?.clearFailure(global, 'imagery');
        baseTileLayer = buildBasemapLayer(targetKey, map);
        baseTileLayer.addTo(map);
        currentBaseMapKey = targetKey;
        storeBasemapKey(targetKey);
        syncBasemapSelector(targetKey);
        try { global.baseTileLayer = baseTileLayer; } catch (_) { }
        map.fire('basemapchange', { key: targetKey });
        // Also on the window, with the map, for modules that load before it exists (basemap-offer.js).
        global.dispatchEvent?.(new global.CustomEvent('basemapchange', { detail: { key: targetKey, map: map } }));
        return baseTileLayer;
    }

    function clearImageryChoice() {
        var city = global.CityConfigManager?.getCurrentCityId?.();
        try { (global.BrowserWorkspace?.storage || global.localStorage).removeItem(global.ParcelSourceSettings.storageKey(city, global, 'imagery')); } catch (_) {}
        var url = new URL(global.location.href);
        url.searchParams.delete('imagerySource');
        global.history.replaceState(global.history.state, '', url.href);
        document.querySelector('#tile-source-select option[value="imagery"]')?.remove();
    }

    function turnOffImagery() {
        clearImageryChoice();
        applyBasemap(global.map, getStoredBasemapKey());
    }

    function initBasemapSelector(map) {
        try {
            var select = document.getElementById('tile-source-select');
            if (!select) return;
            var source = imageryChoice();
            if (source) {
                var option = document.createElement('option'); option.value = 'imagery'; option.textContent = source.name; select.append(option);
            }
            var initialKey = getStoredBasemapKey();
            if (BASEMAPS[initialKey] || initialKey === 'imagery') {
                select.value = initialKey;
            }
            select.addEventListener('change', function () {
                var key = select.value;
                if (key !== 'imagery') clearImageryChoice();
                applyBasemap(map, key);
            });
        } catch (_) { }
    }

    function getTileLoadingStats() {
        return {
            totalErrors: tileErrorTracker.totalErrors,
            lastErrorTime: tileErrorTracker.lastErrorTime,
            recentErrors: tileErrorTracker.errors.slice(-10),
            hasRecentErrors: tileErrorTracker.lastErrorTime && (Date.now() - tileErrorTracker.lastErrorTime) < 60000
        };
    }

    global.BasemapManager = {
        BASEMAPS: BASEMAPS,
        // A small, user-requested crop for the non-commercial illustrative boundary estimator.
        satelliteTileUrl: function (tile) {
            return 'https://api.maptiler.com/tiles/satellite-v2/' + tile.z + '/' + tile.x + '/' + tile.y + '.jpg?key=' + MAPTILER_API_KEY;
        },
        applyBasemap: applyBasemap,
        turnOffImagery: turnOffImagery,
        initBasemapSelector: initBasemapSelector,
        getTileLoadingStats: getTileLoadingStats,
        getStoredBasemapKey: getStoredBasemapKey,
        getCurrentBasemapKey: function () { return currentBaseMapKey; },
        drawsBuildings: function (key) { return DRAWS_BUILDINGS.indexOf(key) !== -1; },
        getCurrentSource: function () { return currentBaseMapKey === 'imagery' ? imageryChoice() : null; },
        getCurrentAttribution: function () { return baseTileLayer?.options?.attribution || ''; },
        // 256px raster for thumbnail stitching (map-screenshot.js assumes 256px tiles).
        THUMBNAIL_TILE_URL: 'https://api.maptiler.com/maps/basic-v2/256/{z}/{x}/{y}.png?key=' + MAPTILER_API_KEY
    };
})(typeof window !== 'undefined' ? window : globalThis);
