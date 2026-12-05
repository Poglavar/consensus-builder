// The model scene uses the canonical shared interior mesh module.
(function(root){
    const shared = root ? root.InteriorMeshes : require('../vendor/interior-viewer/interior-meshes.js');
    if (!shared) throw new Error('Shared interior module is unavailable.');
    const api = { ...shared, summarize(group) {
        const { floors, buildings, apartments, estimatedFloors } = shared.summarize(group);
        return { floors, buildings, apartments, estimatedFloors };
    } };
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__threeFloorPlans = api;
})(typeof window !== 'undefined' ? window : null);
