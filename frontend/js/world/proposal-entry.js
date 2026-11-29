// The globe's and the landing feed's ways into the map: a design opens its selection/preview (never
// applied), an agreement its link (/agreements/<cid>: its designs applied and its panel open), and a
// bet its dialog (/bets/<agreement account>).
(function (global) {
    'use strict';
    let opening = false;
    function href(event) {
        const url = new URL(event.href, global.location.origin);
        const current = new URL(global.location.href);
        for (const key of ['lang', 'reduceMotion']) {
            if (current.searchParams.has(key)) url.searchParams.set(key, current.searchParams.get(key));
        }
        if (['localhost', '127.0.0.1'].includes(current.hostname) && current.searchParams.has('backend')) {
            url.searchParams.set('backend', current.searchParams.get('backend'));
        }
        const city = event.cityId && global.CityConfigManager.getCityConfig(event.cityId) ? event.cityId : 'explore';
        url.searchParams.set('city', city);
        return url.pathname + url.search;
    }
    // `arrive` ('latest' for a city pick on the globe) lands in 3D on the design (js/world/arrival.js);
    // it rides the city-switch reload as ?arrive= and is consumed on arrival.
    async function open(event, { fromUrl = false, arrive = null } = {}) {
        if (opening) return;
        opening = true;
        try {
            const manager = global.CityConfigManager;
            const target = href(event);
            // ?arrive= only rides the reload; the address bar never keeps it, so a reload does not dive again.
            const reloadUrl = new URL(target, global.location.origin);
            if (arrive) reloadUrl.searchParams.set('arrive', arrive);
            const city = new URL(target, global.location.origin).searchParams.get('city');
            if (city !== manager.getCurrentCityId()) {
                if (global.WorldView.isOpen()) {
                    global.WorldHandoff.store({ dataUrl: global.WorldView.captureHandoffFrame(), cityId: city, proposalId: event.proposalId });
                }
                // to the proposal's address in its city; the entry being left stays for Back
                const navigating = await manager.switchCity(city, { requireConfirmation: false, url: reloadUrl.href });
                if (!navigating) throw new Error('City navigation could not open');
                return;
            }
            // A published design is named by its CID (?design=<cid>): its local copy, when there is one.
            let proposal = global.getProposalByIdOrHash(event.proposalId) || global.DesignSync?.localCopyOf?.(event.proposalId) || null;
            if (!proposal) {
                try {
                    proposal = await global.importServerProposal(event.proposalId);
                } catch (error) {
                    // The record belongs to another city's store (the link's ?city= was stale, missing
                    // or unknown): open it there. A link opened from outside asks first.
                    if (error?.code !== 'proposal-in-other-city') throw error;
                    await global.openProposalInItsCity(event.proposalId, error.cityId, { ask: fromUrl });
                    return;
                }
            }
            // The local copy is preferred above: downloading must never reset its applied state.
            if (!fromUrl) global.history.pushState(null, '', target);
            // A reload of a selection (?design= with the view in ?at=) keeps the camera where it was.
            const keepView = fromUrl && global.SelectionAddress.keepsView();
            if (keepView) global.ClickStack.keepNextView();
            const opened = global.openProposalFromList(global.getProposalKey(proposal) || event.proposalId, { proposal, closeSheets: true, centerOnProposal: !keepView });
            if (!opened) throw new Error('Proposal selection could not open');
            // Selection normally opens a compact card; feed arrivals also need its Activity link.
            global.setProposalDetailsPanelMinimized(global.document.getElementById('proposal-details-panel'), false);
            global.WorldView.close();
            global.WorldEntry.finishNavigation();
            // The globe's cover (released in finally) stays over the 3D load.
            if (arrive) await global.WorldArrival.enter3D(proposal);
        } finally {
            if (fromUrl) { global.WorldHandoff.proposalReady(event.proposalId); global.ClickStack?.keepNextView(false); }
            opening = false;
        }
    }
    // An agreement in the feed opens its link in its city: here its panel opens over the map
    // (AgreementSync.handleAgreementRoute); another city reloads on the link, whose route opens it.
    async function openAgreement(event) {
        if (opening) return;
        opening = true;
        try {
            const target = href(event);
            const city = new URL(target, global.location.origin).searchParams.get('city');
            if (city !== global.CityConfigManager.getCurrentCityId()) {
                if (global.WorldView.isOpen()) {
                    global.WorldHandoff.store({ dataUrl: global.WorldView.captureHandoffFrame(), cityId: city });
                }
                const navigating = await global.CityConfigManager.switchCity(city, { requireConfirmation: false, url: new URL(target, global.location.origin).href });
                if (!navigating) throw new Error('City navigation could not open');
                return;
            }
            global.history.pushState(null, '', target);
            global.WorldView.close();
            global.WorldEntry.finishNavigation();
            await global.whenAppBooted();
            await global.AgreementSync.handleAgreementRoute(event.agreementCid);
        } finally {
            opening = false;
        }
    }
    // A bet in the feed opens that bet's own dialog over the map of its city; another city's bet
    // loads that city on the bet link (/bets/<agreement account>), which opens the dialog on arrival.
    async function openBet(event) {
        if (opening) return;
        opening = true;
        try {
            const target = href(event);
            const city = new URL(target, global.location.origin).searchParams.get('city');
            if (city !== global.CityConfigManager.getCurrentCityId()) {
                global.location.assign(target);
                return;
            }
            // The bet's address goes in first, as a proposal pick's does: landing reads it (the first-visit
            // intro stands aside for a bet link), and the dialog keeps it while open.
            global.history.pushState(null, '', target);
            global.WorldView.close();
            global.WorldEntry.finishNavigation();
            await global.whenAppBooted();
            const dialog = await global.openBetDialog({ account: event.agreementAccount, marketAddress: event.action?.marketAddress, title: event.subject });
            if (!dialog) throw new Error('Bet dialog could not open');
        } finally {
            opening = false;
        }
    }
    global.WorldProposalEntry = { href, open, openAgreement, openBet, isOpening: () => opening };
    // The address the page was opened with. The route runs at window `load`, which waits for the
    // basemap tiles: by then the reader may already have selected a design, and the selection
    // address (selection-address.js) has written that ?design= into the live address. Read live,
    // it would reopen the reader's own pick as a link arrival and reset what they were doing.
    const openedWith = global.location.search;
    // An X-ray address of a published design's building (?xrayBuilding=design::<cid>::…) shows its
    // interior, which is drawn only for an applied design. Its X-ray link (/designs/<cid>?xrayBuilding=)
    // applies it, and the address that link becomes (?design=, selection-address.js) applies it too in
    // a browser that has not yet: a shared X-ray address opens the same interior there.
    async function applyXrayDesign(cid) {
        const proposal = global.getProposalByIdOrHash(cid) || global.DesignSync?.localCopyOf?.(cid) || await global.importServerProposal(cid);
        if (global.isApplied(proposal)) return;
        if (!await global.applyProposalToMap(global.getProposalKey(proposal))) throw new Error(`The design ${cid} of the X-ray address could not be applied`);
    }
    async function fromUrl() {
        const params = new URLSearchParams(openedWith);
        const id = params.get('design');
        const xrayBuilding = params.get('xrayBuilding');
        if (!id && !xrayBuilding) return;
        const arrive = id && params.get('arrive');
        if (arrive) {
            // Consumed once: a reload of this URL reopens the design without diving again.
            params.delete('arrive');
            const live = new URLSearchParams(global.location.search);
            live.delete('arrive');
            global.history.replaceState(global.history.state, '', global.location.pathname + '?' + live);
        }
        try {
            await global.whenAppBooted();
            if (global.i18n.t('world.activity.title') === 'world.activity.title') {
                await new Promise(resolve => global.addEventListener('i18n:translationsLoaded', resolve, { once: true }));
            }
            // building-unit-links.js is one of the scripts the boot loads.
            const xrayDesign = global.BuildingUnitLinks.designCidOf(xrayBuilding);
            if (xrayDesign) await applyXrayDesign(xrayDesign);
            if (id) await open({ proposalId: id, cityId: global.CityConfigManager.getCurrentCityId(), href: '/?' + params }, { fromUrl: true, arrive });
        } catch (error) {
            console.warn('[world] Proposal route could not open', error);
            global.updateStatus(global.i18n.t('world.activity.openError'));
            if (id) global.WorldHandoff.proposalReady(id);
        }
    }
    // From DOMContentLoaded (it then waits for the app's boot), not window `load`, which also waits
    // for every basemap tile.
    if (global.document.readyState !== 'loading') fromUrl();
    else global.document.addEventListener('DOMContentLoaded', fromUrl, { once: true });
})(window);
