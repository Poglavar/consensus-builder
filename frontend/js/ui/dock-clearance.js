// Keep global navigation stationary; fit the inspection column around visible bottom controls.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root?.document) {
        root.DockClearance = api;
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', () => api.install(root), { once: true });
        else api.install(root);
    }
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    function bottomInset({ width, height, dockWidth, dockGap, gap, obstacles }) {
        const left = width - dockGap - dockWidth;
        return Math.ceil(obstacles.reduce((inset, rect) => {
            if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.top >= height) return inset;
            if (rect.right + gap <= left || rect.left - gap >= width - dockGap) return inset;
            return Math.max(inset, height - rect.top + gap);
        }, dockGap));
    }

    function install(win) {
        const doc = win.document, body = doc.body, variables = doc.documentElement.style;
        const navigation = doc.getElementById('map-shell-bottom-right');
        const feedback = doc.getElementById('map-feedback-stack');
        if (!navigation || !feedback) return;
        let observedCorner = null, lastCornerHeight = -1, pendingFrame = null;
        const update = () => {
            pendingFrame = null;
            if (win.innerWidth < 768) { variables.removeProperty('--right-dock-clearance'); return; }
            const style = win.getComputedStyle(body);
            const corner = doc.querySelector('.leaflet-bottom.leaflet-right');
            if (corner && corner !== observedCorner) {
                observedCorner = corner;
                lastCornerHeight = -1;
                resize.observe(corner);
                // Watch only control additions/removals in the corner — never subtree attribute
                // mutations, which fire on every zoom/pan frame as Leaflet's scale bar updates width.
                mutation.observe(corner, { childList: true });
            }
            const cornerControls = corner ? Array.from(corner.children) : [];
            const obstacles = [navigation, ...feedback.children, ...cornerControls].flatMap(element => {
                if (element.hidden) return [];
                const computed = win.getComputedStyle(element);
                if (computed.display === 'none' || computed.visibility === 'hidden' || element.classList.contains('is-idle')) return [];
                return [element.getBoundingClientRect()];
            });
            const value = `${bottomInset({ width: win.innerWidth, height: win.innerHeight,
                dockWidth: parseFloat(style.getPropertyValue('--right-dock-width')),
                dockGap: parseFloat(style.getPropertyValue('--right-dock-gap')),
                gap: parseFloat(style.getPropertyValue('--map-shell-gap')), obstacles })}px`;
            if (variables.getPropertyValue('--right-dock-clearance') !== value) variables.setProperty('--right-dock-clearance', value);
        };
        const scheduleUpdate = () => {
            if (pendingFrame !== null) return;
            if (typeof win.requestAnimationFrame === 'function') pendingFrame = win.requestAnimationFrame(update);
            else update();
        };
        const resize = new win.ResizeObserver(entries => {
            // Scale-bar width changes during continuous zoom/pan do not change bottom clearance.
            const onlyCornerWidth = observedCorner && entries.length > 0 && entries.every(entry =>
                entry.target === observedCorner && Math.round(entry.contentRect.height) === lastCornerHeight);
            if (onlyCornerWidth) return;
            const cornerEntry = observedCorner && entries.find(entry => entry.target === observedCorner);
            if (cornerEntry) lastCornerHeight = Math.round(cornerEntry.contentRect.height);
            scheduleUpdate();
        });
        resize.observe(navigation); resize.observe(feedback);
        // The app updates its viewport height after window resize; controls can move without
        // changing their own sizes. Recheck once their containing map has actually resized.
        const map = doc.getElementById('map-container');
        if (map) resize.observe(map);
        const mutation = new win.MutationObserver(scheduleUpdate);
        mutation.observe(navigation, { attributes: true, childList: true, subtree: true, characterData: true });
        mutation.observe(feedback, { attributes: true, childList: true, subtree: true, characterData: true });
        mutation.observe(body, { attributes: true, attributeFilter: ['class'] });
        win.addEventListener('resize', scheduleUpdate);
        if (typeof win.whenAppBooted === 'function') win.whenAppBooted().then(scheduleUpdate);
        doc.fonts?.ready.then(scheduleUpdate);
        update();
    }

    return { bottomInset, install };
});
