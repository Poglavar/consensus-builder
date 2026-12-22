// The same Plan stats and named critics for Lists and the map's plan inspector.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PlanAnalysisControls = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    function button(win, doc, label, run, className = '') {
        const el = doc.createElement('button');
        el.type = 'button';
        el.className = `btn btn-sm ${className}`;
        el.textContent = label;
        el.disabled = !run;
        if (run) el.addEventListener('click', () => {
            if (win.BusyControl.isBusy(el)) return;
            win.BusyControl.track(el, run).catch(error => win.showStyledAlert(error.message));
        });
        return el;
    }

    function stats(win, doc, getPlan, summary) {
        const control = button(win, doc, win.i18n.t('sidebar.proposals.planStats.modalTitle'),
            () => win.showPlanStatsModal(summary, { readPlan: getPlan, returnFocus: control }));
        const icon = doc.createElement('i');
        icon.className = 'fas fa-chart-pie';
        icon.setAttribute('aria-hidden', 'true');
        control.prepend(icon);
        return control;
    }

    // A design as Compare designs and Effects measure it: its one-member plan, placed at its site.
    function designPlan(win, record) {
        const site = win.__siteBinding.siteOf(record);
        const [lng, lat] = win.turf.centroid(site.type === 'Feature' ? site : win.turf.feature(site)).geometry.coordinates;
        return win.PlanComposition.ofDesign(record, [lat, lng]);
    }

    // Cached neighbour-effects results per plan + guides + city so revisiting or toggling 2D/3D is instant.
    const EFFECTS_CACHE_LIMIT = 16;
    const effectsCache = new Map();
    function effectsCacheKey(win, plan, mergedGuides) {
        const content = plan?.content || plan || {};
        const city = win.CityConfigManager?.getCurrentCityId?.() || '';
        const id = plan?.cid || content.cid || content.id || '';
        const members = Array.isArray(content.members)
            ? content.members.map(member => {
                if (typeof member === 'string') return member;
                const mid = member?.cid || member?.proposalId || member?.id || '';
                const local = !member?.cid && mid ? win.proposalStorage?.getProposal?.(mid) : null;
                const stamp = local?.updatedAt || local?.timestamp || member?.updatedAt || member?.revision || '';
                return `${mid}:${stamp}`;
            }).sort()
            : [];
        if (!id && !members.some(entry => entry !== ':')) return null;
        const custom = win.NeighbourEffectsAdvisor?.customGuidesKey?.() || '';
        return JSON.stringify({ city, id, members, updated: plan?.updatedAt || content.updatedAt || '', guides: mergedGuides, custom });
    }
    function rememberEffects(key, result) {
        if (!key || !result || !['affected', 'clear', 'none'].includes(result.status)) return;
        effectsCache.delete(key);
        effectsCache.set(key, result);
        if (effectsCache.size > EFFECTS_CACHE_LIMIT) effectsCache.delete(effectsCache.keys().next().value);
    }
    function clearEffectsCache() { effectsCache.clear(); }

    // Effects on neighbours of a plan (getPlan) into `section`: its new buildings against the
    // neighbouring plots (planning/effects-advisor.js), listed there and coloured on the map. Answers
    // the assessment (the agreement editor adds its plots as affected parcels), or undefined when a
    // newer one replaced it.
    // Any street code the plan claims adds its own neighbour guides (Strong Suburbs' 30° boundary);
    // `guides` overrides those, and `multipleBasisPoints` overrides the boundary compensation
    // multiple used by the per-plot payout estimator. Pass `force: true` to bypass the cache.
    async function runEffects(win, getPlan, section, { guides = null, multipleBasisPoints = null, force = false } = {}) {
        const advisor = win.NeighbourEffectsAdvisor;
        const plan = await getPlan();
        const codeGuides = Object.assign({}, ...(win.StreetCode?.claimedCodes(plan?.content || plan) || []).map(set => set.neighbourGuides || {}));
        const mergedGuides = { ...codeGuides, ...(guides || {}) };
        if (mergedGuides.boundary && Number.isFinite(multipleBasisPoints) && multipleBasisPoints > 0) {
            mergedGuides.boundary = { ...mergedGuides.boundary, multipleBasisPoints };
        }
        const key = effectsCacheKey(win, plan, mergedGuides);
        if (!force && key && effectsCache.has(key)) {
            const cached = effectsCache.get(key);
            rememberEffects(key, cached);
            advisor.render(section, cached);
            advisor.show(win.map, cached);
            return cached;
        }
        advisor.render(section, null);
        const prepared = await win.PlanAnalysis.prepare(plan, {});
        const buildings = win.__planDecision.permittedBuildings(prepared.records);
        const result = await new Promise(resolve => advisor.assess({ buildings, ...(Object.keys(mergedGuides).length ? { guides: mergedGuides } : {}) }, resolve));
        if (!result) return undefined;
        rememberEffects(key, result);
        advisor.render(section, result);
        advisor.show(win.map, result);
        return result;
    }

    // Standalone persistent panel for Effects on neighbours, kept outside the click stack so
    // clicking around the map or switching between 2D and 3D does not close it.
    let effectsPanelSession = null;
    function closeEffectsPanel(win) {
        const current = effectsPanelSession;
        if (!current) return;
        effectsPanelSession = null;
        current.unregister?.();
        current.panel.remove?.();
        win?.NeighbourEffectsAdvisor?.setOpen?.(false);
        win?.NeighbourEffectsAdvisor?.clear?.();
        if (current.returnFocus?.isConnected) current.returnFocus.focus?.({ preventScroll: true });
    }
    function openEffectsPanel(win, doc, { title = '', getPlan, guides = null, multipleBasisPoints = null, force = false, returnFocus = null } = {}) {
        let session = effectsPanelSession;
        if (!session || session.panel.isConnected === false) {
            const panel = doc.createElement('section');
            panel.id = 'neighbour-effects-panel';
            panel.className = 'neighbour-effects-panel right-screen-panel';
            panel.setAttribute('role', 'region');
            panel.setAttribute('aria-labelledby', 'neighbour-effects-panel-title');
            const header = doc.createElement('header');
            header.className = 'panel-header neighbour-effects-panel__header';
            const heading = doc.createElement('div');
            heading.className = 'neighbour-effects-panel__heading';
            const h2 = doc.createElement('h2');
            h2.id = 'neighbour-effects-panel-title';
            h2.textContent = win.i18n.t('neighbourEffects.title');
            const subtitle = doc.createElement('p');
            subtitle.className = 'neighbour-effects-panel__subtitle';
            heading.append(h2, subtitle);
            const actions = doc.createElement('div');
            actions.className = 'neighbour-effects-panel__actions';
            const refresh = doc.createElement('button');
            refresh.type = 'button';
            refresh.className = 'btn btn-sm';
            refresh.dataset.neighbourEffectsAction = 'refresh';
            const refreshIcon = doc.createElement('i');
            refreshIcon.className = 'fas fa-rotate-right';
            refreshIcon.setAttribute('aria-hidden', 'true');
            refresh.append(refreshIcon, ' ', win.i18n.t('agreement.minted.refresh'));
            const closeBtn = doc.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'close-circle-btn';
            closeBtn.dataset.neighbourEffectsAction = 'close';
            const closeLabel = win.i18n.t('modal.common.close');
            closeBtn.setAttribute('aria-label', closeLabel);
            closeBtn.title = closeLabel;
            closeBtn.textContent = '×';
            actions.append(refresh, closeBtn);
            header.append(heading, actions);
            const body = doc.createElement('div');
            body.className = 'panel-body neighbour-effects-panel__body';
            const section = doc.createElement('section');
            section.className = 'neighbour-effects';
            section.dataset.neighbourEffectsBody = '';
            section.setAttribute('role', 'status');
            section.setAttribute('aria-live', 'polite');
            body.append(section);
            panel.append(header, body);
            doc.body.append(panel);
            const unregister = win.ModalEscape?.register?.(panel, () => closeEffectsPanel(win)) || null;
            session = { panel, subtitle, section, refresh, closeBtn, unregister, current: null, returnFocus: null };
            refresh.addEventListener('click', () => {
                if (!session.current || win.BusyControl?.isBusy?.(refresh)) return;
                const { getPlan: read, guides: g, multipleBasisPoints: mult } = session.current;
                const work = runEffects(win, read, section, { guides: g, multipleBasisPoints: mult, force: true })
                    .catch(error => win.showStyledAlert?.(error.message));
                win.BusyControl?.track?.(refresh, work);
            });
            closeBtn.addEventListener('click', () => closeEffectsPanel(win));
            effectsPanelSession = session;
            win.MapShell?.closeSheets?.();
            win.ClickStack?.close?.();
            win.NeighbourEffectsAdvisor?.setOpen?.(true);
        }
        session.current = { getPlan, guides, multipleBasisPoints };
        if (returnFocus) session.returnFocus = returnFocus;
        session.subtitle.textContent = title || '';
        session.subtitle.hidden = !title;
        return runEffects(win, getPlan, session.section, { guides, multipleBasisPoints, force });
    }

    // The Effects on neighbours button, for a plan or a design's one-member plan. Opens the
    // standalone persistent panel when mounted in a document with body (falls back inline in stubs).
    function effects(win, doc, getPlan, { title = '' } = {}) {
        const wrapper = doc.createElement('div');
        wrapper.className = 'plan-effects';
        const section = doc.createElement('section');
        section.className = 'neighbour-effects';
        section.setAttribute('role', 'status');
        section.setAttribute('aria-live', 'polite');
        section.hidden = true;
        const control = button(win, doc, win.i18n.t('neighbourEffects.title'), () => (doc.body
            ? openEffectsPanel(win, doc, { title, getPlan, returnFocus: control })
            : runEffects(win, getPlan, section)));
        // Shown wherever neighbour guides apply (rule-set guides or general clear-sky guides).
        wrapper.hidden = !(win.NeighbourEffectsAdvisor?.applies?.());
        win.NeighbourEffectsAdvisor?.guidesFor?.().then(guides => { wrapper.hidden = !guides; }, () => {});
        const icon = doc.createElement('i');
        icon.className = 'fas fa-sun';
        icon.setAttribute('aria-hidden', 'true');
        control.prepend(icon);
        wrapper.append(control, section);
        return wrapper;
    }

    async function restoreCriticOrigin(win, doc, { plan, row, returnTo, mode }, critic) {
        if (mode && mode !== '2d') await win.requestMapMode(mode);
        if (returnTo) return returnTo(plan, critic);
        if (!row) return;
        if (!win.MapShell.isOpen('proposals-sheet')) win.MapShell.openSheet('proposals-sheet');
        const picker = doc.querySelector(`#plan-list-host [data-list-id="${win.CSS.escape(row)}"] .lists-critics`);
        if (picker) {
            picker.open = true;
            picker.querySelector(`[data-critic-control="${critic}"]`)?.focus();
        }
    }

    let pickerCount = 0;
    function critics(win, doc, getPlan, { open = false, row = null, returnTo = null } = {}) {
        const pickerId = ++pickerCount;
        const picker = doc.createElement('details');
        picker.className = 'lists-critics';
        picker.open = open;
        const summary = doc.createElement('summary');
        summary.textContent = win.i18n.t('lists.critics.choose');
        summary.dataset.criticControl = 'choose';
        const choices = doc.createElement('div');
        choices.className = 'lists-critics__choices';
        for (const [id, image, run] of [
            ['rooster', 'grain-rooster-critic.png', async () => win.summonUrbanistRooster(await getPlan(), row, returnTo)],
            ['cat', 'critic-cat.webp', async () => win.SquareCritic.open(await getPlan(), row, returnTo)],
            ['beaver', 'critic-beaver.webp', async () => win.BeaverCritic.open(await getPlan(), row, returnTo)],
            ['dog', 'critic-dog.webp', async () => win.DogCritic.open(await getPlan(), row, returnTo)],
            ['hare', 'critic-hare.webp', async () => win.HareCritic.open(await getPlan(), row, returnTo)],
            ['owl', 'critic-owl.webp'],
            ['crow', 'critic-crow.webp']
        ]) {
            const choice = button(win, doc, '', run, 'lists-critics__choice');
            choice.dataset.criticControl = id;
            const portrait = doc.createElement('img');
            portrait.className = 'lists-critics__portrait';
            portrait.src = `/images/${image}`;
            portrait.alt = '';
            portrait.width = 40;
            portrait.height = 40;
            portrait.loading = 'lazy';
            const label = doc.createElement('span');
            label.className = 'lists-critics__label';
            const name = doc.createElement('strong');
            name.textContent = id === 'rooster' ? win.i18n.t('sidebar.proposals.grainScore.buttonLabel')
                : win.i18n.t(`lists.critics.${id}.name`);
            const axis = doc.createElement('small');
            axis.textContent = win.i18n.t(`lists.critics.${id}.axis`);
            label.append(name, axis);
            if (!run) {
                const hint = doc.createElement('small');
                hint.id = `critic-${pickerId}-${id}-hint`;
                hint.className = 'lists-critics__hint';
                hint.textContent = win.i18n.t('lists.critics.comingSoon');
                choice.setAttribute('aria-label', `${name.textContent} ${axis.textContent}`);
                choice.setAttribute('aria-describedby', hint.id);
                label.append(hint);
            }
            choice.append(portrait, label);
            if (run && (win.__mapModeState?.desired || '2d') !== '2d') {
                const gate = win.MapShell.gateMapAction(choice, { label: `${name.textContent} ${axis.textContent}`, run });
                delete choice.dataset.criticControl;
                gate.lastElementChild.dataset.criticControl = id;
                choices.append(gate);
            } else choices.append(choice);
        }
        picker.append(summary, choices);
        return picker;
    }

    return { stats, effects, runEffects, openEffectsPanel, closeEffectsPanel, clearEffectsCache, designPlan, critics, restoreCriticOrigin };
});
