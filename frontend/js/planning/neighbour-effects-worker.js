// Runs the neighbour effects assessment (neighbour-effects.js) off the page's thread: a dense street
// takes most of a second, which would stall drawing. One message in ({ id, input }), one out.
importScripts('neighbour-effects.js' + self.location.search);
self.onmessage = ({ data }) => {
    // `task`: 'assess' (the default), 'noSky' (the rooms of one plot measured on demand) or
    // 'gardenDay' (one plot's garden through the garden guide's day, for playing it).
    const task = ['noSky', 'gardenDay'].includes(data.task) ? data.task : 'assess';
    try { self.postMessage({ id: data.id, result: self.NeighbourEffects[task](data.input) }); }
    catch (error) { self.postMessage({ id: data.id, error: error && error.message ? error.message : String(error) }); }
};
