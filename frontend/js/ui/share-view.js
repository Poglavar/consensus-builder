// The button beside Layers that copies a link to the view as it stands: place, camera, display
// settings, facades and selection, with the designs on the map (MapShare.viewLink). The address says
// the same while a plan or vote link is open; the button also names designs applied without one.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root?.document) {
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', () => api.install(root), { once: true });
        else api.install(root);
    }
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    function install(win) {
        const button = win.document.getElementById('share-view-button');
        if (!button) return;
        button.addEventListener('click', async () => {
            const { href, unpublished } = win.MapShare.viewLink(win);
            const copied = await win.copyTextWithFeedback(href);
            // Designs that exist only in this browser are in no link until their own Share publishes them.
            if (copied && unpublished) {
                const key = 'mapSearch.sharing.local', translated = win.i18n?.t(key);
                win.showEphemeralMessage(translated && translated !== key ? translated
                    : 'Local changes — use Share to include them in a link.', 6000, 'warning');
            }
        });
    }
    return { install };
});
