// The light planes of one checked building drawn on the map: a street code's planes (planning/
// street-code.js planeDrawings, from the very planes and massing the check judged), shown for the
// building picked in the agreement editor's code check. On the 2D map: each plane's base lines,
// dashed, and the building's ground where it pierces a plane, red (orange where it does unless its
// existing volume, of unknown height, was that high: the verdict is then not known). The 3D model
// view draws the planes as see-through surfaces rising from their bases, with the pierced part red
// (three-mode.js syncLightPlanes3D); it reads current() and is told by the `lightPlanesChanged` event.
(function (root) {
    'use strict';
    let shown = null, layer = null;

    // One building's planes: { key, label, planes } as planeDrawings gives them, or null.
    const current = () => shown;
    const shownKey = () => shown?.key ?? null;

    function draw2D() {
        layer?.remove();
        layer = null;
        const map = root.map;
        if (!shown || !map || !root.L) return;
        const parts = [];
        for (const plane of shown.planes) {
            const pierced = plane.breaches.length > 0;
            if (plane.lines.length) {
                parts.push(root.L.polyline(plane.lines.map(line => line.map(([lng, lat]) => [lat, lng])),
                    { className: `light-plane-base${pierced ? ' light-plane-base--pierced' : ''}`, interactive: false }));
            }
            // The building's ground under each point through the plane: a square of the check's step.
            const half = plane.stepM / 2;
            const squares = rows => rows.map(({ at: [lng, lat] }) => {
                const dLat = half / 110540, dLng = half / (111320 * Math.cos(lat * Math.PI / 180));
                return [[lat - dLat, lng - dLng], [lat - dLat, lng + dLng], [lat + dLat, lng + dLng], [lat + dLat, lng - dLng]];
            });
            if (pierced) parts.push(root.L.polygon(squares(plane.breaches), { className: 'light-plane-breach', interactive: false }));
            if (plane.uncertain.length) parts.push(root.L.polygon(squares(plane.uncertain), { className: 'light-plane-breach light-plane-breach--uncertain', interactive: false }));
        }
        layer = root.L.layerGroup(parts).addTo(map);
        // The 2D map moves only when the drawing is out of view; the 3D view frames it itself.
        const bounds = parts.length ? root.L.featureGroup(parts).getBounds() : null;
        if (bounds?.isValid() && !root.document?.body?.classList.contains('three-mode-active') && !map.getBounds().contains(bounds)) map.panTo(bounds.getCenter());
    }

    /**
     * Shows the light planes of a checked building (StreetCode.check's `outcome.buildings[i]`) under
     * the street code `set`, replacing any shown. `key` names the building for the toggle; `label`
     * says which building it is. Answers the drawn planes.
     */
    function show(set, building, { key, label = '' } = {}) {
        const started = performance.now();
        const planes = root.StreetCode.planeDrawings(set, building);
        shown = { key, label, planes };
        const count = rows => planes.reduce((sum, plane) => sum + plane[rows].length, 0);
        console.log(`[${new Date().toISOString()}] [light-planes] ${label || key}: ${planes.length} planes drawn, ${count('breaches')} points through them, ${count('uncertain')} through them unless kept, ${Math.round(performance.now() - started)} ms`);
        draw2D();
        root.dispatchEvent?.(new CustomEvent('lightPlanesChanged', { detail: { reveal: true } }));
        return planes;
    }
    function clear() {
        if (!shown && !layer) return;
        shown = null;
        draw2D();
        root.dispatchEvent?.(new CustomEvent('lightPlanesChanged', { detail: { reveal: false } }));
    }

    root.LightPlaneView = { show, clear, current, shownKey };
})(window);
