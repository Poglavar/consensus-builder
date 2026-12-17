// Run the same pure layout planner (the shared interior-viewer planner) in one worker with its bounded generated-result cache.
const version = self.location.search;
importScripts(...['../vendor/turf-6.5.0-polygon-clipping-0.15.7/turf.min.js', '../vendor/interior-viewer/interior-geometry.js', 'building-floor-plans.js', '../vendor/interior-viewer/interior-planner.js'].map(path => path + version));
const cache = new Map();
// Generated estimates use reusable layouts and the map expands one open storey at a time.
const generator = {
    ...self.__defaultFloorPlans,
    planDefaultFloorPlans: (input, options) => self.__defaultFloorPlans.planDefaultFloorPlans(input, {
        ...options, validate: plans => self.__buildingFloorPlans.validateFloorPlans(plans, { detailPerLayout: true })
    })
};
self.onmessage = ({ data: { id, feature, context } }) => {
    try {
        const result = self.__defaultFloorPlanContext.planBuilding(feature,
            { ...context, cache, turf: self.turf, generator });
        self.postMessage({ id, result });
    } catch (error) {
        self.postMessage({ id, error: { name: error.name, message: error.message } });
    }
};
