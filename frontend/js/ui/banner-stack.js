// The one home for persistent notices (design-language.md, Messages): a parcel or building source that failed,
// another tab holding this city, the explore banner. They mount in one stack under the top row of
// controls that reads as one card, each banner a section of it; the notices (js/ui-helpers.js)
// move below it through --cb-banner-stack-height, set on the map container as the stack grows
// and shrinks.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__BannerStack = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const STACK_ID = 'cb-banner-stack';
    const GAP_PX = 8;
    let observed = null;

    function host() {
        const doc = root.document;
        return doc ? (doc.getElementById('map-container') || doc.body) : null;
    }

    // A banner can stay mounted while CSS hides it (body.ground-fallback-open hides the parcel source
    // warning, body.parcel-estimate-open the explore banner). A card with no section showing kept its
    // border, a line under the top row on phones, so the card is hidden whenever none shows.
    function hasShownSection(stack) {
        const style = typeof root.getComputedStyle === 'function' ? root.getComputedStyle.bind(root) : null;
        return Array.from(stack.children || []).some(child => !child.hidden && (!style || style(child).display !== 'none'));
    }

    function measure() {
        const doc = root.document;
        const stack = doc && doc.getElementById(STACK_ID);
        if (!stack) return;
        const shown = hasShownSection(stack);
        // Only on a change: the stack's own MutationObserver would otherwise call back forever.
        if (stack.hidden !== !shown) stack.hidden = !shown;
        const target = host();
        if (!target || !target.style || typeof target.style.setProperty !== 'function') return;
        const height = (shown && typeof stack.getBoundingClientRect === 'function')
            ? Math.round(stack.getBoundingClientRect().height) : 0;
        target.style.setProperty('--cb-banner-stack-height', height > 0 ? `${height + GAP_PX}px` : '0px');
    }

    function ensure() {
        const doc = root.document;
        if (!doc) return null;
        let stack = doc.getElementById(STACK_ID);
        if (!stack) {
            const target = host();
            if (!target) return null;
            stack = doc.createElement('div');
            stack.id = STACK_ID;
            stack.className = 'cb-banner-stack';
            stack.hidden = true;
            target.appendChild(stack);
        }
        if (observed !== stack) {
            observed = stack;
            try {
                if (typeof root.ResizeObserver === 'function') new root.ResizeObserver(measure).observe(stack);
                if (typeof root.MutationObserver === 'function') {
                    new root.MutationObserver(measure).observe(stack, { childList: true, subtree: true, attributes: true });
                    // The body classes that hide a banner change outside the stack.
                    if (doc.body) new root.MutationObserver(measure).observe(doc.body, { attributes: true, attributeFilter: ['class'] });
                }
            } catch (_) { /* no observers here: measured on mount only */ }
        }
        return stack;
    }

    function mount(el) {
        const stack = ensure();
        if (!stack || !el) return null;
        stack.appendChild(el);
        measure();
        return stack;
    }

    return Object.freeze({ STACK_ID, ensure, mount, measure });
});
