// The browser's height surveys (buildings/height-survey.js): data/height-surveys.json read once at
// load, one measurer for the session (so a building is measured once), and the uses the app has:
// filling the heights a relative rule term needs and those of the existing buildings a Block design
// redraws (Based on existing buildings), measuring the building a card shows, and the 3D model
// view's buildings, nearest first. Whether heights come from a survey at all is the Built
// layer's Heights choice (planning/scene.js existingHeights).
(function (root) {
    'use strict';
    const log = message => console.warn(`[${new Date().toISOString()}] [height-survey] ${message}`);
    let surveys = null, measurer = null;
    const resolvedHeights = new Map();
    const recordResults = results => {
        if (!results) return;
        const changed = [];
        for (const [id, result] of results) {
            if (typeof result?.heightM === 'number' && Number.isFinite(result.heightM) && result.heightM > 0) {
                const key = String(id);
                if (resolvedHeights.get(key) !== result.heightM) {
                    resolvedHeights.set(key, result.heightM);
                    changed.push(key);
                }
            }
        }
        if (changed.length && typeof root.dispatchEvent === 'function' && typeof root.CustomEvent === 'function') {
            root.dispatchEvent(new root.CustomEvent('heightSurveyUpdated', { detail: { keys: changed } }));
        }
    };
    const loading = fetch('data/height-surveys.json', { cache: 'no-cache' })
        .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
        .then(config => { surveys = config.surveys || []; return surveys; })
        .catch(error => { console.error(`[${new Date().toISOString()}] [height-survey] data/height-surveys.json could not be read; no heights are measured`, error); surveys = []; return surveys; });
    async function instance() {
        await loading;
        measurer ??= root.HeightSurvey.createMeasurer({ surveys, proj4: root.proj4, log });
        return measurer;
    }
    const firstPoint = geometry => (geometry?.type === 'Polygon' ? geometry.coordinates[0]?.[0] : geometry?.type === 'MultiPolygon' ? geometry.coordinates[0]?.[0]?.[0] : null);
    // The survey covering a building, or null (also while the configuration is still loading).
    function surveyFor(feature) {
        const point = firstPoint(feature?.geometry);
        return point && surveys ? root.HeightSurvey.surveyAt(surveys, point) : null;
    }
    // Records (map building features) with a survey's measured height wherever a survey gives one.
    async function fillHeights(records, { idOf, signal } = {}) {
        const out = await root.HeightSurvey.withSurveyedHeights(await instance(), records, { idOf, signal });
        const results = new Map();
        (out || []).forEach((record, index) => {
            const props = record?.properties || record;
            if (props?.height_survey && Number.isFinite(props.height_m)) {
                const key = String(idOf?.(record) ?? record.id ?? props.id ?? `record-${index}`);
                results.set(key, { heightM: props.height_m });
            }
        });
        recordResults(results);
        return out;
    }
    // The survey covering a [lng, lat] point, or null (also while loading).
    const surveyAtPoint = point => point && surveys ? root.HeightSurvey.surveyAt(surveys, point) : null;
    // Whether the chosen heights (Buildings and massing → Built → Heights) are a survey's.
    const usesSurvey = () => (root.PlanningViews?.getState?.()?.existingHeights || 'survey') === 'survey';
    // Synchronous lookup of a building's LiDAR-surveyed height (metres) when survey heights are active.
    const peekHeight = id => (id != null && usesSurvey() ? (resolvedHeights.get(String(id)) ?? null) : null);
    // Many buildings ([{ id, geometry }]) measured from `around` ([lng, lat]) outwards: a `coreM` square
    // first, then four strips; `onWindow(results)` gets each window's answers as they land.
    async function measureAround(buildings, { around, onWindow, signal, coreM = 250 } = {}) {
        const results = await (await instance()).measure(buildings, {
            around, signal, coreM,
            onWindow: windowResults => {
                recordResults(windowResults);
                onWindow?.(windowResults);
            }
        });
        recordResults(results);
        return results;
    }
    // One building's result ({ heightM, ... } or { rejection }).
    async function measureOne(feature, id) {
        const results = await (await instance()).measure([{ id: String(id), geometry: feature.geometry }]);
        recordResults(results);
        return results.get(String(id));
    }
    root.HeightSurveyClient = { surveyFor, surveyAtPoint, usesSurvey, peekHeight, fillHeights, measureOne, measureAround, ready: loading };
})(window);
