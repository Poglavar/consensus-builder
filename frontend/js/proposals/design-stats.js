// Measurements of the selected design, independent of which layers the Map or Model draws.
(function (win) {
    'use strict';
    const contexts = new WeakMap();
    const pageSelector = '[data-design-stats]';
    const t = (key, params) => win.i18n.t(key, params);
    const featureFor = id => win.LiveParcelFabric.get(id) || win.CadastralParcelRepository.get(id);
    const visible = page => page.isConnected && !page.closest('[hidden], [data-stack-hidden]');

    async function designGround(proposal) {
        const ground = win.__siteStats.groundOf(proposal);
        const geometry = win.__siteBinding.siteOf(proposal, { turf: win.turf });
        const site = geometry ? win.turf.feature(geometry) : null;
        const missing = ground.parcelIds.filter(id => !featureFor(id));
        if (missing.length) {
            try { await win.CadastralParcelRepository.ensureIds(missing); }
            catch (error) { console.warn('[Design stats] Could not read the source parcels', error); }
        }
        const fabric = win.LiveParcelFabric;
        const produced = fabric.producedBy(proposal.proposalId).filter(piece => !win.__siteStats.isGroundPiece(piece));
        const parcels = produced.length ? produced : ground.parcelIds.map(featureFor).filter(Boolean);
        const pieces = produced.length || !site ? parcels : parcels.map(parcel =>
            win.__parcelArrangement.clipWith(win.turf, 'intersect', parcel, site, { site: 'design-stats' })).filter(Boolean);
        // The authored site supplies the full footprint when its bound parcels cannot all be read.
        const complete = produced.length > 0 || parcels.length === ground.parcelIds.length;
        return { ground, site, parcels, pieces, complete };
    }

    async function readPlanned(parcels) {
        const planning = win.PlanningViews;
        if (!parcels.length || !planning.getSource()) return null;
        const height = win.MeasurementComparison.floorHeightM;
        const figures = await Promise.all(parcels.map(async parcel => {
            const item = await planning.readParcelMassing(parcel, win.LiveParcelFabric.featureId(parcel));
            return win.ParcelMeasurements.permittedMetrics(item, height);
        }));
        if (figures.some(item => !item)) return null;
        const volume = figures.reduce((total, item) => total + item.volume, 0);
        const extra = figures.reduce((total, item) => total + (item.conditional?.volume || 0), 0);
        const conditions = [...new Set(figures.map(item => item.conditional?.condition).filter(Boolean))];
        return { volume, floorArea: volume / height, conditional: extra > 0
            ? { volume: extra, floorArea: extra / height, condition: conditions.join('; ') } : null };
    }

    async function measure({ proposal, layoutNote }) {
        const { ground, site, parcels, pieces, complete } = await designGround(proposal);
        const measureSite = site && (win.ProposalGain.needsSiteMetrics(ground) || !complete || !pieces.length);
        const box = measureSite ? win.turf.bbox(site) : pieces.length ? win.turf.bbox(win.turf.featureCollection(pieces)) : null;
        const [built, planned] = await Promise.all([
            box ? win.ParcelMeasurements.readBuildings(box).catch(error => {
                console.warn('[Design stats] Could not read existing buildings', error);
                return null;
            }) : null,
            complete ? readPlanned(parcels).catch(error => {
                console.warn('[Design stats] Could not read permitted massing', error);
                return null;
            }) : null
        ]);
        const current = (win.proposedBuildings || []).filter(item => String(item.properties?.proposalId) === String(proposal.proposalId));
        const authored = current.length ? current : win.collectProposalBuildingFeatures({ ...proposal, geometry: { ...proposal.geometry } });
        const measurePiece = piece => win.ProposalGain.computeParcelMetrics(piece, built, authored, {
            floorHeightM: win.MeasurementComparison.floorHeightM, turf: win.turf,
            footprintOf: win.ParcelMeasurements.footprint, heightOf: win.estimateBuildingHeightMeters
        });
        const summary = win.ProposalGain.summarizeProposalGround({
            parcelMetrics: complete ? pieces.map(measurePiece) : [], siteMetrics: measureSite ? measurePiece(site) : null,
            ground: measureSite && ground.hasBinding ? { ...ground, partial: true } : ground
        });
        const metrics = {
            built: built && summary && (complete || measureSite) ? { volume: summary.builtVolume, floorArea: summary.builtFloorArea } : null,
            planned,
            proposed: summary?.proposedFloorArea > 0 ? { volume: summary.proposedVolume, floorArea: summary.proposedFloorArea } : null
        };
        if (!metrics.built) {
            for (const plot of [...(summary?.plots || []), ...(summary?.parcelFloorAreas?.plots || [])]) plot.builtFloorArea = null;
            if (summary?.parcelFloorAreas) summary.parcelFloorAreas.built = null;
        }
        const location = win.EconomicSources.locationOf(site || pieces);
        return { ground, summary, metrics, location, note: layoutNote?.() };
    }

    function render(page, result) {
        const { ground, summary, metrics, location, note } = result;
        const active = page.ownerDocument.activeElement;
        const focusedId = page.contains(active) ? active.id : null;
        const costsOpen = page.querySelector('details')?.open;
        const paragraph = text => {
            const line = page.ownerDocument.createElement('p');
            line.className = 'parcel-panel-subnote';
            line.textContent = text;
            return line;
        };
        const format = value => win.CbFormat.formatNumber(value, { maxFractionDigits: 0 });
        const lines = [];
        if (ground.siteM2 !== null) lines.push(paragraph(t('groundStats.siteAreaValue', { area: format(ground.siteM2) })));
        lines.push(paragraph(ground.hasBinding ? `${t('threeMode.proposalPanel.parcelsLabel')}: ${ground.parcelCount}` : t('groundStats.noParcels')));
        if (ground.partial) lines.push(paragraph(t('groundStats.openGroundValue', { area: format(ground.openGroundM2) })));
        if (note) lines.push(paragraph(note));
        const comparison = win.MeasurementComparison;
        page.innerHTML = `${comparison.html(metrics, { location })}<div class="parcel-panel-avg" data-role="avg-gain"></div>`;
        page.prepend(...lines);
        comparison.wire(page, { metrics, location, plots: summary?.plots || [],
            parcelCount: summary?.parcelCount, parcelFloorAreas: summary?.parcelFloorAreas });
        if (costsOpen) page.querySelector('details')?.setAttribute('open', '');
        if (focusedId) [...page.querySelectorAll('input[id]')].find(input => input.id === focusedId)?.focus({ preventScroll: true });
    }

    function opened(body) {
        const page = body?.querySelector(pageSelector);
        const context = contexts.get(page);
        if (!context || !visible(page) || context.request) return;
        const source = win.PlanningViews;
        const key = JSON.stringify([source.getSource(), source.getScenario()]);
        if (context.key === key) return;
        context.key = key;
        if (!page.firstElementChild) {
            const status = page.ownerDocument.createElement('p');
            status.className = 'parcel-panel-subnote';
            status.setAttribute('role', 'status');
            status.textContent = t('common.busy.loading');
            page.append(status);
        }
        const request = measure(context);
        context.request = request;
        request.then(result => {
            if (page.isConnected && context.key === key) render(page, result);
        }).catch(error => {
            console.warn('[Design stats] Could not measure the design', error);
            if (page.isConnected && context.key === key) page.textContent = t('panel.parcel.measurements.unavailable');
        }).finally(() => {
            context.request = null;
            if (context.key !== key) opened(body);
        });
    }

    function mount(body, proposal, { layoutNote } = {}) {
        if (!body || !proposal) return;
        body.querySelector(pageSelector)?.remove();
        const page = body.ownerDocument.createElement('section');
        page.className = 'three-mode-parcel-panel';
        page.dataset.designStats = '';
        page.dataset.stackPageKey = 'stats';
        page.dataset.stackPageLabel = t('threeMode.parcelPanel.stats');
        contexts.set(page, { proposal, layoutNote });
        body.append(page);
        body.querySelector('[data-design-market]')?.remove();
        const market = body.ownerDocument.createElement('section');
        market.dataset.designMarket = '';
        market.dataset.stackPageKey = 'market-cost';
        market.dataset.stackPageLabel = t('designMarket.title');
        contexts.set(market, { proposal });
        body.append(market);
    }

    function openMarket(body, control) {
        const page = body.querySelector('[data-design-market]');
        const context = contexts.get(page);
        if (!context || context.started) return;
        context.started = true;
        const status = page.ownerDocument.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = t('common.busy.loading');
        page.replaceChildren(status);
        win.BusyControl.track(control, async () => {
            await win.ensureOptionalTool('designMarket');
            const data = await win.DesignMarket.read(context.proposal);
            if (page.isConnected) win.DesignMarketUI.render(page, data, context.proposal, retry);
        }).catch(error => {
            console.warn('[Design market] Could not measure the design', error);
            if (!page.isConnected) return;
            status.setAttribute('role', 'alert');
            status.textContent = t('designMarket.error');
            const button = page.ownerDocument.createElement('button');
            button.type = 'button';
            button.className = 'btn';
            button.textContent = t('sourceSystem.retry');
            button.addEventListener('click', retry);
            page.append(button);
        });
        function retry() {
            context.started = false;
            control.focus();
            openMarket(body, control);
        }
    }

    function refresh(force) {
        for (const page of win.document.querySelectorAll(pageSelector)) {
            const context = contexts.get(page);
            if (force && context) context.key = null;
            opened(page.closest('.click-stack__body'));
        }
    }

    win.addEventListener('planninggeometrychange', () => refresh(false));
    win.addEventListener('proposedBuildingsUpdated', () => refresh(true));
    win.document.addEventListener('building-layers-changed', () => refresh(true));
    win.DesignStats = { mount, opened, openMarket };
})(window);
