// The click stack panel (click-stack.md): one right-docked column of sections for everything under
// a map click. Each section is a one-line row; the expanded one hosts its action view — the
// existing planning inspector, proposal card or parcel info panel is moved into it while it is
// expanded and put back when it is not. Ordering and choices come from click-stack-model.js.
(function (global) {
    'use strict';

    const doc = global.document;
    const model = global.__clickStackModel;
    const PANEL_ID = 'click-stack';
    // The existing panels a section shows when expanded, first visible wins.
    const HOSTS = Object.freeze({
        designs: ['proposal-details-panel'],
        built: ['planning-inspector'],
        permittedArea: ['planning-inspector'], permitted: ['planning-inspector'],
        selection: ['parcel-info-panel'],
        formed: ['parcel-info-panel'],
        parcels: ['parcel-info-panel']
    });
    const HOSTABLE = ['proposal-details-panel', 'planning-inspector', 'parcel-info-panel'];
    // Right-dock panels the stack never hosts: when one opens, the stack steps aside.
    const DOCKED_ELSEWHERE = ['block-info-panel', 'road-info-panel', 'road-analysis-panel'];
    // Sections whose object has a shape on the map, so the Focus button can bring it into view.
    // A parcel layout's panel has Input parcels and Output parcels tabs of its own, so its section skips them.
    const PANEL_RELATIONS = new Set(['designParcels', 'formedParcels', 'affectsParcels']);
    const FRAMEABLE = new Set(['agreements', 'plans', 'designs', 'built', 'permittedArea', 'permitted', 'formed', 'parcels', 'selection']);
    const ICONS = Object.freeze({ agreements: 'fas cb-icon-agreement', plans: 'fas cb-icon-plan', designs: 'fas cb-icon-design', built: 'fas fa-building',
        permittedArea: 'fas fa-draw-polygon', permitted: 'fas fa-cube', formed: 'fas fa-vector-square', parcels: 'fas fa-border-all', selection: 'fas fa-object-group', ground: 'fas fa-seedling' });

    // With the Permitted layer off, permitted massing and zoning outlines are context only: the
    // parcel or building under them opens first and they stay one row away (click-stack-model.js).
    const backgroundKinds = () => (global.PlanningViews?.getPolicy?.()?.permitted === 'off' ? ['permitted', 'permittedArea'] : []);
    const buildStack = (hits, options = {}) => model.buildClickStack(hits, { ...options, background: backgroundKinds() });
    const relationsFor = (kind, instance) => model.contextFor(kind, instance, state.hits)
        .filter(group => kind !== 'designs' || instance?.proposal?.goal !== 'parcel-layout' || !PANEL_RELATIONS.has(group.relation));

    const state = { el: null, stack: null, frameRequest: null, keepView: false, latlng: null, hits: null, hosted: null, expanding: false, lastClick: null, observing: false, memberships: null, membershipVersion: 0, membershipDesign: null , baseHits: null, derived: {} };

    // A key with a dot is a full key shared with the rest of the app; a bare one is clickStack's own.
    function t(key, fallback, params = {}) {
        const full = key.includes('.') ? key : `clickStack.${key}`;
        const value = global.i18n?.t?.(full, params);
        if (typeof value === 'string' && value && value !== full) return value;
        return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }
    const log = (...args) => console.info(`[${new Date().toISOString()}] [ClickStack]`, ...args);

    function blocked(options) {
        try { return global.__mapEditLock ? global.__mapEditLock.blocksSelection(options) : false; } catch (_) { return false; }
    }

    // ── hosting existing panels ───────────────────────────────────────────────────────────────

    function isShown(el) {
        if (!el) return false;
        return el.id === 'planning-inspector' ? !el.hidden : el.classList.contains('visible');
    }

    function isDockOccupied() {
        return DOCKED_ELSEWHERE.some(id => isShown(doc.getElementById(id))) || (!!global.AgreementPanel?.isOpen?.() && !doc.getElementById('agreement-panel')?.classList.contains('is-hosted'));
    }

    function host(slot, id) {
        const el = doc.getElementById(id);
        if (!el || state.hosted?.el === el) return;
        unhost({ hide: false });
        state.hosted = { el, parent: el.parentNode, next: el.nextSibling };
        el.classList.add('is-hosted');
        slot.appendChild(el);
        if (id === 'parcel-info-panel') {
            // The section's row folds and the stack closes, so the panel's − and × are hidden there
            // (css/map.css) and it is never left minimized. Point-specific proposals have their
            // own Designs section; a selected set keeps Proposals to list designs on all its land.
            global.ParcelsUIParcelPanel?.setParcelInfoPanelMinimized?.(el, false);
            const selected = model.selectedInstance(state.stack, state.stack.selectedKind);
            if (state.stack.selectedKind === 'parcels' && selected?.live === false) global.switchParcelTab?.(null, 'measurements-tab');
            else if (state.stack?.expanded !== 'selection' && el.querySelector('[data-parcel-tab-id="proposals-tab"][aria-selected="true"]')) global.switchParcelTab?.(null, 'propose-tab');
        }
        // A design's panel has no − in the stack either: it is never left minimized there.
        if (id === 'proposal-details-panel' && el.classList.contains('is-minimized')) global.toggleProposalDetailsPanelMinimized?.();
    }

    // Puts the hosted panel back where it lives; hide also closes it (the section collapsed or the
    // stack closed), which its own hide function does with the right cleanup.
    function unhost({ hide = true } = {}) {
        const hosted = state.hosted;
        if (!hosted) return;
        if (hosted.el.id === 'parcel-info-panel') global.multiParcelSelection?.clearInfoListHighlight?.();
        state.hosted = null;
        hosted.el.classList.remove('is-hosted');
        hosted.el.querySelector('.click-stack__actions--parcel')?.remove();
        hosted.el.querySelector('.parcel-site-action')?.remove();
        if (hosted.parent) hosted.parent.insertBefore(hosted.el, hosted.next && hosted.next.parentNode === hosted.parent ? hosted.next : null);
        if (!hide) return;
        if (hosted.el.id === 'planning-inspector') global.PlanningViews?.select(null);
        else if (hosted.el.id === 'proposal-details-panel') global.hideProposalDetailsPanel?.(true);
        else if (hosted.el.id === 'parcel-info-panel') global.hideParcelInfoPanel?.();
    }

    // A panel the stack did not open (a list, a route, an editor) takes the dock: the stack steps
    // aside. A hosted panel closing itself collapses its section.
    function observePanels() {
        if (state.observing || typeof global.MutationObserver !== 'function') return;
        state.observing = true;
        const observer = new global.MutationObserver(mutations => {
            if (state.expanding) return;
            if (!isOpen()) {
                // A docked panel may have made the stack step aside. When that panel closes,
                // restore the selected-parcels stack; while it remains open, syncSelection's
                // guard keeps the two surfaces from reopening each other.
                const dockChanged = mutations?.some(mutation => [...DOCKED_ELSEWHERE, 'agreement-panel'].some(id => doc.getElementById(id) === mutation.target));
                if (dockChanged && !isDockOccupied()) syncSelection();
                return;
            }
            // The agreement panel (an agreement's Details) is a full dock of its own.
            if (global.AgreementPanel?.isOpen?.() && !doc.getElementById('agreement-panel')?.classList.contains('is-hosted')) { close({ keepPanels: true }); return; }
            const expanded = state.stack?.expanded;
            // The expanded section's view moved on inside its own kind (a design's summary opened
            // its full card): the section hosts the new panel.
            const own = (HOSTS[expanded] || []).map(id => doc.getElementById(id)).find(isShown);
            if (own && own !== state.hosted?.el) { host(bodyOf(expanded), own.id); return; }
            // An outsider is checked before a closed hosted panel: opening one often closes ours,
            // and collapsing then would run our panel's cleanup over the panel that just opened.
            const outsider = [...HOSTABLE, ...DOCKED_ELSEWHERE].map(id => doc.getElementById(id))
                .find(el => el && isShown(el) && !el.classList.contains('is-hosted'));
            if (outsider) { close({ keepPanels: true }); return; }
            if (state.hosted && !isShown(state.hosted.el)) collapse();
        });
        [...HOSTABLE, ...DOCKED_ELSEWHERE, 'agreement-panel'].forEach(id => {
            const el = doc.getElementById(id);
            if (el) observer.observe(el, { attributes: true, attributeFilter: ['class', 'hidden'] });
        });
        // The 3D view and the map's own sheets (tools, layers) take the screen: the 2D stack closes.
        new global.MutationObserver(() => {
            const body = doc.body.classList;
            if (body.contains('three-mode-active') || body.contains('map-sheet-open') || body.contains('on-map-editing')) {
                if (isOpen()) close({ keepSelection: true });
            } else if ((global.multiParcelSelection?.isActive || global.multiParcelSelection?.selectedParcels?.size) && !isOpen()) syncSelection();
        }).observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    }

    // ── the element ───────────────────────────────────────────────────────────────────────────

    function ensureElement() {
        if (state.el && doc.body.contains(state.el)) return state.el;
        const el = doc.createElement('aside');
        el.id = PANEL_ID;
        el.className = 'click-stack right-dock-panel right-screen-panel';
        el.hidden = true;
        el.addEventListener('click', onPanelClick);
        el.addEventListener('change', onPanelChange);
        el.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            if (state.stack?.topRef === 'selection:current') dismissSelection();
            else close();
        });
        // A related item outlines its own object; a pressed one is framed when out of view.
        state.preview = global.ClickStackRelations?.bindPreview(el, {
            show: (kind, id, { pinned }) => {
                const instance = global.ClickStackRelations.relatedInstance(state.stack, kind, id, model.selectedInstance);
                const features = global.ClickStackHits.featuresFor?.(kind, instance) || [];
                global.highlightFeaturesForInspection?.(features, focusStyle(kind));
                if (pinned) { global.ClickStackNavigation?.showMap(el); frameFeatures(features); }
            },
            restore: () => {
                if (state.stack) highlightSection(state.stack.selectedKind, model.selectedInstance(state.stack, state.stack.selectedKind));
            }
        });
        (doc.getElementById('map-container') || doc.body).appendChild(el);
        state.el = el;
        return el;
    }

    function button(className, text, data = {}) {
        const node = doc.createElement('button');
        node.type = 'button';
        node.className = className;
        if (text !== undefined) node.textContent = text;
        Object.entries(data).forEach(([key, value]) => { node.dataset[key] = value; });
        return node;
    }

    // As people read it (proposal-parcel-identity.js _parcelIdLabel): a formed piece as its root
    // parcel and number, not its runtime id with the producing design's CID in it.
    function parcelReference(instance) {
        return global._parcelIdLabel(global.ParcelMenuModel?.displayParcelId?.(instance?.feature?.properties || {}, instance?.id) || instance?.id || '');
    }

    function copyLinkButton(kind) {
        const link = button('btn btn-quiet btn-icon click-stack__copy-link', undefined, { action: 'copy-link', kind });
        const label = t('planningViews.compare.copyLink', 'Copy link');
        link.title = label;
        link.setAttribute('aria-label', label);
        const icon = doc.createElement('i');
        icon.className = 'fas fa-link';
        icon.setAttribute('aria-hidden', 'true');
        link.appendChild(icon);
        return link;
    }

    function focusButton(kind) {
        const focus = button('btn btn-quiet btn-icon click-stack__focus', undefined, { action: 'focus', kind });
        const label = t('modal.roadWidth.polygonError.showOnMap', 'Show on map');
        focus.title = label;
        focus.setAttribute('aria-label', label);
        const icon = doc.createElement('i');
        icon.className = 'fas fa-crosshairs';
        icon.setAttribute('aria-hidden', 'true');
        focus.appendChild(icon);
        return focus;
    }

    function rowTitle(section) {
        const instance = section.instances[section.selectedIndex];
        switch (section.kind) {
            case 'selection': return t('selectedParcels.count', 'Selected parcels ({{count}})', { count: section.count });
            case 'agreements': return t('designMemberships.agreements', 'Agreements');
            case 'plans': return t('designMemberships.plan', 'Plan');
            case 'designs': return section.count > 1 ? t('designs', 'Designs ({{count}})', { count: section.count }) : t('proposalDrafts.tabs.design', 'Design');
            case 'built': return section.count > 1 ? t('buildings', 'Buildings ({{count}})', { count: section.count }) : t('building', 'Building');
            case 'permittedArea':
            case 'permitted': return model.permittedTitle(section, t);
            case 'formed': return section.multi ? t('formedMany', 'Formed parcels ({{count}})', { count: section.count }) : t('formed', 'Formed parcel');
            case 'parcels': return section.count > 1 ? t('parcels', 'Parcels ({{count}})', { count: section.count })
                : t('parcel', 'Cadastral parcel');
            case 'ground': {
                const text = global.GroundMenuModel?.describeGround(global.GroundMenu?.factsAt(state.latlng)?.kind) || {};
                return text.titleKey ? global.i18n.t(text.titleKey) : t('groundMenu.title.noCadastre', 'Open ground');
            }
            default: return instance?.label || '';
        }
    }

    function rowDetail(section) {
        const instance = section.instances[section.selectedIndex];
        if (!instance) return '';
        if (section.kind === 'selection') return instance.area === null ? '' : global.CbFormat.formatArea(instance.area);
        if (section.kind === 'built' && instance.demolition) {
            const by = instance.demolition.proposalKey || instance.demolition.proposalId;
            const design = by ? global.proposalStorage?.getProposal?.(by) : null;
            const { key, fallback } = model.builtOutcomeLabel(instance.demolition, !!design);
            return design ? t(key, fallback, { design: design.title || by }) : t(key, fallback);
        }
        if (section.kind === 'ground') return '';
        if (section.kind === 'parcels' || section.kind === 'formed') return parcelReference(instance);
        if (section.kind === 'permittedArea' && state.stack.expanded !== section.kind) return global.ClickStackRelations.zoneLabel(instance, global);
        return instance.label || '';
    }

    function render({ keepBody = null } = {}) {
        if (!keepBody) global.AgreementPanel?.release?.(state.el);
        const el = ensureElement();
        const keptFocus = keepBody?.contains(doc.activeElement) ? doc.activeElement : null;
        const restoreCriticFocus = global.ClickStackNavigation?.rememberCriticFocus?.(el);
        const { stack } = state;
        global.SelectionAddress?.write(global.SelectionAddress.selectionOf(stack, model.selectedInstance));
        // The hosted panel goes home (still open) before the old bodies are dropped; the section
        // that expands next hosts it again.
        if (state.hosted && !keepBody) unhost({ hide: false });
        global.ClickStackNavigation?.release(el, keepBody);
        el.textContent = '';
        el.setAttribute('aria-label', stack.topRef === 'selection:current'
            ? t('selectedParcels.label', 'Selected parcels') : t('title', 'At this spot'));
        const list = doc.createElement('div');
        list.className = 'click-stack__sections';
        model.visibleSections(stack).forEach(section => {
            const expanded = stack.expanded === section.kind;
            const wrap = doc.createElement('section');
            wrap.className = 'click-stack__section';
            wrap.dataset.kind = section.kind;
            wrap.classList.toggle('is-expanded', expanded);
            wrap.classList.toggle('is-selected', stack.selectedKind === section.kind);
            wrap.classList.toggle('is-fact', !section.expandable);
            const instance = section.instances[section.selectedIndex];
            const card = doc.createElement('div');
            card.className = 'click-stack__card';
            card.id = `click-stack-${section.kind}-card`;
            const row = button('click-stack__row', undefined, { action: 'row', kind: section.kind });
            row.disabled = !section.expandable;
            if (section.expandable) {
                row.setAttribute('aria-expanded', String(expanded));
                row.setAttribute('aria-controls', `click-stack-${section.kind}-content`);
            }
            const icon = doc.createElement('i');
            icon.className = ICONS[section.kind] || 'fas fa-circle';
            icon.setAttribute('aria-hidden', 'true');
            const name = doc.createElement('span');
            name.id = `click-stack-${section.kind}-label`;
            name.className = 'click-stack__row-title';
            wrap.setAttribute('aria-labelledby', name.id);
            // The selector counts the collection; the card always describes one selected item.
            name.textContent = rowTitle(section.multi ? { ...section, multi: false, count: 1 } : section);
            const selectorSection = model.sectionForSelector(stack, section);
            if (selectorSection.multi && (section.kind !== 'designs' || expanded)) name.textContent += ` (${section.count})`;
            const detail = doc.createElement('span');
            detail.className = 'click-stack__row-detail';
            detail.textContent = rowDetail(section);
            row.append(icon, name);
            if (section.kind === 'designs' && expanded) {
                const pill = global.ClickStackRelations?.renderDesignType(instance, doc, global);
                if (pill) row.appendChild(pill);
            }
            row.appendChild(detail);
            if (section.expandable) {
                const chevron = doc.createElement('i');
                chevron.className = 'click-stack__chevron fas fa-chevron-down';
                chevron.setAttribute('aria-hidden', 'true');
                row.appendChild(chevron);
            }
            const heading = doc.createElement('h2');
            heading.className = 'click-stack__heading';
            heading.appendChild(row);
            if (expanded && global.SelectionAddress?.LINKABLE?.has(section.kind)) heading.appendChild(copyLinkButton(section.kind));
            if (expanded && FRAMEABLE.has(section.kind)) heading.appendChild(focusButton(section.kind));
            card.appendChild(heading);
            if (expanded) {
                // A kept body keeps its classes too: its content added them (click-stack__plan,
                // click-stack__agreement) and the layout of that content depends on them.
                const body = keepBody || doc.createElement('div');
                body.classList.add('click-stack__body');
                body.id = `click-stack-${section.kind}-content`;
                body.setAttribute('role', 'region');
                body.setAttribute('aria-labelledby', name.id);
                if (keepBody) global.ClickStackRelations?.updateSelector(selectorSection, body, global, state.hits?.plans);
                else {
                    const selector = global.ClickStackRelations?.renderSelector(selectorSection, doc, global, state.hits?.plans);
                    if (selector) body.appendChild(selector);
                }
                card.appendChild(body);
            } else if (section.expandable) {
                const body = doc.createElement('div');
                body.id = `click-stack-${section.kind}-content`;
                body.hidden = true;
                card.appendChild(body);
            }
            wrap.appendChild(card);
            list.appendChild(wrap);
        });
        el.appendChild(list);
        const dismiss = () => (state.stack?.topRef === 'selection:current' ? dismissSelection() : close());
        global.ClickStackNavigation?.frame(el, stack, ICONS, rowTitle, expand, dismiss);
        if (keepBody) global.ClickStackNavigation?.content(keepBody, stack.expanded, model.selectedInstance(stack, stack.expanded)?.id);
        // Moving the same panel into a refreshed stack detaches and blurs its active control.
        if (keptFocus?.isConnected && doc.activeElement === doc.body) keptFocus.focus({ preventScroll: true });
        syncAgreements();
        if (restoreCriticFocus) queueMicrotask(restoreCriticFocus);
    }

    function syncAgreements() {
        if (!isOpen() || !global.DesignMemberships?.createAgreementScope) return;
        if (!state.agreementScope) state.agreementScope = global.DesignMemberships.createAgreementScope(global, {
            getPlan: () => state.stack && model.selectedInstance(state.stack, 'plans'),
            getAgreement: () => state.hits?.agreementContext,
            onChange(rows, group) {
                if (!isOpen()) return;
                state.agreementGroup = group;
                const previous = state.stack;
                const selected = Object.fromEntries(previous.sections.map(section => [section.kind, section.instances[section.selectedIndex].id]));
                state.hits.agreements = rows;
                const next = buildStack(state.hits, { selected });
                const has = kind => next.sections.some(section => section.kind === kind);
                const expanded = has(previous.expanded) ? previous.expanded : previous.expanded === 'agreements' ? 'plans' : null;
                state.stack = { ...next, expanded, selectedKind: has(previous.selectedKind) ? previous.selectedKind : 'plans', topRef: previous.topRef };
                const sameAgreement = expanded === 'agreements' && model.selectedInstance(previous, 'agreements')?.id === model.selectedInstance(state.stack, 'agreements')?.id;
                const keepBody = expanded && (expanded !== 'agreements' || sameAgreement) ? bodyOf(expanded) : null;
                render({ keepBody }); if (!keepBody && expanded) activate(expanded);
                if (expanded === 'plans') global.ClickStackNavigation?.agreements(bodyOf('plans'), rows, group);
                if (keepBody && expanded === 'agreements') global.DesignMemberships.updateAgreementGroup(keepBody, group, global);
            }
        });
        state.agreementScope.sync();
    }

    function bodyOf(kind) {
        return state.el?.querySelector(`.click-stack__section[data-kind="${kind}"] .click-stack__body`) || null;
    }

    // ── section bodies ────────────────────────────────────────────────────────────────────────

    // The main action of a section: what a person most often came to the spot to do.
    const MAIN_COMMANDS = new Set(['ground.drawSite']);

    function renderCommands(body, surface, context, className) {
        const translate = key => global.i18n?.t?.(key) || key;
        const actions = doc.createElement('div');
        actions.className = `cb-actions click-stack__actions ${className || ''}`;
        global.UiCommands.commandsFor(surface, context).forEach(entry => {
            const node = button(MAIN_COMMANDS.has(entry.id) ? 'btn btn-primary' : 'btn', undefined, { command: entry.id });
            const icon = doc.createElement('i');
            icon.className = entry.icon;
            icon.setAttribute('aria-hidden', 'true');
            const label = doc.createElement('span');
            label.textContent = global.UiCommands.labelOf(entry, translate);
            node.append(icon, label);
            actions.appendChild(node);
        });
        if (actions.childElementCount) body.appendChild(actions);
        return actions;
    }

    function withoutCameraMoves(run) {
        const previous = global.suppressCameraMoves;
        global.suppressCameraMoves = true;
        try { return run(); } finally { global.suppressCameraMoves = previous; }
    }

    function focusStyle(kind) {
        return global.MapHighlight.style({ weight: 3, className: 'click-stack-map-focus',
            ...(kind === 'selection' ? { fillOpacity: 0.32 } : {}) });
    }

    // A section opened from a list or link asks for its object to be framed; the request waits
    // here until the object's shape is known (a plan's member geometry arrives after it opens).
    function highlightSection(kind, instance) {
        state.preview?.reset();
        const features = global.ClickStackHits.featuresFor?.(kind, instance) || [];
        global.highlightFeaturesForInspection?.(features, focusStyle(kind));
        if (state.frameRequest === kind && features.length) {
            state.frameRequest = null;
            frameFeatures(features);
        }
    }

    // Brings an object into the part of the map the stack leaves visible. A scene click never
    // moves the camera; the Focus button always frames (always: true); an object opened from a
    // list or link is framed only when it is out of view or too small to make out (click-stack.md).
    function frameFeatures(features, { always = false } = {}) {
        const map = global.map;
        if (!features.length || !map || doc.body.classList.contains('three-mode-active')) return false;
        const bounds = global.L.geoJSON({ type: 'FeatureCollection', features }).getBounds();
        if (!bounds.isValid()) return false;
        const rect = isOpen() && !state.el.classList.contains('is-folded') ? state.el.getBoundingClientRect() : null;
        const viewport = { width: global.innerWidth, height: global.innerHeight };
        if (!always) {
            const pad = global.proposalPanelFitPadding(rect, viewport, 16);
            const size = map.getSize();
            const northWest = map.latLngToContainerPoint(bounds.getNorthWest());
            const southEast = map.latLngToContainerPoint(bounds.getSouthEast());
            const box = { left: northWest.x, top: northWest.y, right: southEast.x, bottom: southEast.y };
            const view = { left: pad.paddingTopLeft[0], top: pad.paddingTopLeft[1],
                right: size.x - pad.paddingBottomRight[0], bottom: size.y - pad.paddingBottomRight[1] };
            if (!model.framingNeeded(box, view)) return false;
        }
        const { paddingTopLeft, paddingBottomRight } = global.proposalPanelFitPadding(rect, viewport, 48);
        log(`framing ${features.length} shape(s)${always ? ' (Focus)' : ''}`);
        map.fitBounds(bounds, { paddingTopLeft, paddingBottomRight, maxZoom: 19 });
        return true;
    }

    function focusSection(kind) {
        global.ClickStackNavigation?.showMap(state.el);
        const instance = model.selectedInstance(state.stack, kind);
        const features = global.ClickStackHits.featuresFor?.(kind, instance) || [];
        if (!features.length) {
            global.updateStatus?.(t('focusUnavailable', 'This has no shape on the map yet.'));
            return;
        }
        global.highlightFeaturesForInspection?.(features, focusStyle(kind));
        frameFeatures(features, { always: true });
    }

    // Selects what the expanded section shows (with its map highlight) and hosts its panel.
    function activate(kind) {
        const section = state.stack.sections.find(item => item.kind === kind);
        const instance = section ? section.instances[section.selectedIndex] : null;
        const body = bodyOf(kind);
        if (!instance || !body) return;
        state.expanding = true;
        try {
            global.clearProposalHoverLayers?.();
            global.highlightFeaturesForInspection?.([]);
            if (kind !== 'designs' && kind !== 'selection') {
                global.clearProposalHighlights?.();
                global.ProposalSelection?.clear?.();
            }
            if (kind === 'agreements') {
                unhost();
                state.agreementReady = global.DesignMemberships.mountAgreement(body, instance, global, { group: state.agreementGroup,
                    onFocus: item => { if (isOpen() && state.stack.selectedKind === 'agreements' && model.selectedInstance(state.stack, 'agreements')?.id === item.id) highlightSection('agreements', item); } });
            } else if (kind === 'plans') {
                unhost();
                const version = state.membershipVersion;
                const mount = () => {
                    if (body.isConnected) global.DesignMemberships.mountSection(body, kind, instance, state.memberships, global, {
                        hits: state.hits, onFocus: item => {
                            if (state.membershipVersion === version && state.stack?.selectedKind === kind
                                && model.selectedInstance(state.stack, kind)?.id === item.id) highlightSection(kind, item);
                        }
                    });
                };
                if (global.DesignMemberships) mount();
                else global.ensureOptionalTool('designMemberships').then(mount).catch(error => global.showStyledAlert(error.message));
            }
            if (kind === 'designs') {
                body.querySelector('.click-stack__actions--design')?.remove();
                const actions = global.ClickStackRelations.renderDesignActions(instance, doc, global);
                const selector = body.querySelector('.click-stack__selector-wrap');
                body.insertBefore(actions, selector ? selector.nextSibling : body.firstChild);
                // Flat holders and offers for a published building design (building-ownership.js).
                if (!instance.serverId) {
                    global.BuildingOwnership?.mountDesign(body, instance);
                    global.DesignStats?.mount(body, instance.proposal || global.proposalStorage?.getProposal?.(instance.id));
                }
            }
            if (kind === 'designs' && instance.serverId) {
                openPublishedDesign(instance);
            } else if (kind === 'designs') {
                selectDesign(instance.id);
            } else if (kind === 'built') {
                host(body, 'planning-inspector');
                global.PlanningViews.inspectBuilding(instance.feature, instance.id, { hosted: true });
            } else if (kind === 'permittedArea' || kind === 'permitted') {
                // Hosted before it is drawn, so its first render leaves the title to the row.
                host(body, 'planning-inspector');
                // A zone of the parcel away from the click can lie outside what the view draws.
                if ((instance.fromModeSwitch || instance.onParcel) && instance.item) global.PlanningViews.selectRecord(instance.item);
                else global.PlanningViews.selectAt(instance.id, state.latlng);
                const coverage = kind === 'permittedArea' && global.ClickStackRelations.renderCoverage(instance, doc, global);
                const inspector = doc.getElementById('planning-inspector');
                if (coverage) body.insertBefore(coverage, inspector?.parentNode === body ? inspector : null);
            } else if (kind === 'selection') {
                renderCommands(body, 'parcel-selection', global.UiCommands.createBrowserContext(global)).setAttribute('data-stack-persistent', '');
                if (section.count) global.multiParcelSelection.showSelectionInPanel();
                else {
                    unhost();
                    global.hideParcelInfoPanel?.();
                    const hint = doc.createElement('p');
                    hint.className = 'click-stack__facts';
                    hint.textContent = t('selectedParcels.empty', 'Click parcels to select them');
                    body.appendChild(hint);
                }
            } else if (kind === 'parcels' || kind === 'formed') {
                selectParcel(instance);
                // Only live ground takes new designs: an original a design has consumed is shown
                // for its record and history, and building happens on the pieces that replaced it.
                const facts = instance.live !== false && instance.feature ? global.ParcelMenu.factsFor(instance.id, instance.feature) : null;
                if (facts) renderCommands(body, 'parcel-menu', global.UiCommands.createBrowserContext(global, { parcel: facts }), 'click-stack__actions--parcel');
            } else if (kind === 'ground') {
                unhost();
                const facts = global.GroundMenu.factsAt(state.latlng);
                const text = global.GroundMenuModel.describeGround(facts.kind);
                const line = doc.createElement('p');
                line.className = 'click-stack__facts';
                line.setAttribute('data-stack-persistent', '');
                line.textContent = global.i18n.t(text.factsKey);
                body.appendChild(line);
                renderCommands(body, 'ground-menu', global.UiCommands.createBrowserContext(global, { ground: facts, parcel: null }));
            }
            const target = (HOSTS[kind] || []).find(id => isShown(doc.getElementById(id)));
            if (target) host(body, target);
            else if (HOSTS[kind]) unhost();
            if (target === 'parcel-info-panel') {
                const toolbar = doc.getElementById(target)?.querySelector('.parcel-context-actions');
                const actions = body.querySelector('.click-stack__actions--parcel');
                if (toolbar && actions?.children.length) toolbar.appendChild(actions);
                else actions?.remove();
            }
            if (kind !== 'plans') {
                for (const group of relationsFor(kind, instance)) body.appendChild(global.ClickStackRelations.renderGroup(group, doc, global));
            }
            if (kind === 'plans') global.ClickStackNavigation?.agreements(body, state.hits.agreements || [], state.agreementGroup);
            global.ClickStackNavigation?.content(body, kind, instance.id);
            if (!instance.serverId) highlightSection(kind, instance);
        } catch (error) {
            console.error(`[ClickStack] the ${kind} section could not open`, error);
        } finally {
            state.expanding = false;
        }
    }

    // The design's actions panel opens in the section directly (its Overview tab with the actions
    // below it), not the planning inspector's summary with a further "Proposal actions" button.
    function selectDesign(key) {
        global.selectAndHighlightProposal(key, null, false, true, false, { hosted: true, presentation: 'details' });
    }

    // A published proposal on the clicked parcel that this browser holds no copy of: imported first
    // (as the parcel's proposal list does), then shown in the section if it is still the one chosen.
    async function openPublishedDesign(instance) {
        let key, proposal;
        try {
            proposal = await global.DesignSync.importDesign(await global.DesignSync.fetchDesign(instance.serverId));
            key = global.getProposalKey(proposal) || proposal.proposalId;
        } catch (error) {
            console.error(`[${new Date().toISOString()}] [ClickStack] published proposal ${instance.serverId} could not be loaded`, error);
            global.updateStatus?.(t('modal.roadWidth.proposalList.downloadError', 'Failed to download proposal'));
            return;
        }
        if (!isOpen() || state.stack.selectedKind !== 'designs' || model.selectedInstance(state.stack, 'designs')?.id !== instance.id) return;
        state.expanding = true;
        try {
            if (state.stack.expanded === 'designs') {
                selectDesign(key);
                const target = HOSTS.designs.find(id => isShown(doc.getElementById(id)));
                const body = bodyOf('designs');
                if (target && body) host(body, target);
                global.BuildingOwnership?.mountDesign(body, { ...instance, id: key, proposal });
                global.DesignStats?.mount(body, proposal);
            } else global.selectAndHighlightProposal(key, null, false, false, true);
            highlightSection('designs', { ...instance, id: key });
        } finally {
            state.expanding = false;
        }
    }

    // Both the point hit and its neighbours subscribe to the same parcel. Give the
    // publication listener Set one callback per spot, still ignoring a late answer.
    const spotListeners = new WeakMap();
    function publicationListener(latlng) {
        if (!latlng) return publishedArrived;
        if (!spotListeners.has(latlng)) spotListeners.set(latlng, () => refreshSpot(latlng));
        return spotListeners.get(latlng);
    }

    // The published proposals of the clicked parcel arrived after the stack opened: the same spot is
    // shown again with them, keeping the chosen instances and the expanded section.
    function refreshSpot(latlng) {
        if (!isOpen() || state.latlng !== latlng) return;
        const hits = { ...global.ClickStackHits.hitsAt(latlng) };
        hits.agreements = state.hits?.agreements || [];
        if (state.memberships && state.stack.selectedKind !== 'built') {
            hits.plans = state.memberships.instances('plans', state.stack.selectedKind === 'plans');
            hits.designs = hits.designs.map(item => String(item.proposal?.proposalId) === state.memberships.proposalId
                ? { ...item, cid: state.memberships.revision } : item);
        }
        // A list can open a design that is not a geometry hit here.
        // A background lookup adds choices; it must not discard the object being inspected.
        const selectedKind = state.stack.selectedKind;
        const focused = model.selectedInstance(state.stack, selectedKind);
        if (focused && !(hits[selectedKind] || []).some(item => item.id === focused.id)) {
            hits[selectedKind] = [focused, ...(hits[selectedKind] || [])];
        }
        const selected = Object.fromEntries(state.stack.sections.map(section => [section.kind, section.instances[section.selectedIndex].id]));
        const next = buildStack(hits, { selected });
        const expanded = state.stack.expanded;
        state.hits = { ...hits };
        state.baseHits = { ...hits };
        state.derived = {};
        state.stack = expanded && next.sections.some(section => section.kind === expanded) ? model.expand(next, expanded)
            : { ...next, expanded: null, selectedKind: next.sections.some(section => section.kind === selectedKind) ? selectedKind : next.selectedKind };
        if (state.stack.selectedKind) absorbNeighbours(state.stack.selectedKind);
        // Updating the available designs need not select the same parcel again. Keep
        // its active tab, outstanding offers request and keyboard focus together.
        const parcel = (expanded === 'parcels' || expanded === 'formed') && state.stack.expanded === expanded
            && model.selectedInstance(state.stack, expanded);
        const keepBody = parcel && selectedKind === expanded && parcel.id === focused?.id
            && parcel.live === focused.live && state.hosted?.el.id === 'parcel-info-panel' ? bodyOf(expanded) : null;
        render({ keepBody });
        if (!keepBody && state.stack.expanded) activate(state.stack.expanded);
    }

    function selectParcel(instance) {
        if (instance.live !== false && global.LiveParcelFabric?.get?.(instance.id)) {
            withoutCameraMoves(() => global.ParcelsUISelection.selectParcelFromStack(instance.id));
        } else {
            // A consumed cadastral parcel: its panel opens from the registry.
            global.__claimsUi?.openBaseParcel?.(instance.id);
        }
    }

    // Multi-selection has no single click point. Its section replaces the point's parcel view
    // while picking or retaining selected land. The active mode also has an empty state.
    function dismissSelection() {
        const multi = global.multiParcelSelection;
        if (multi?.isActive) multi.finish();
        else global.cancelMultiParcelSelection();
    }

    function syncSelection() {
        const multi = global.multiParcelSelection;
        const wasSelection = state.stack?.topRef === 'selection:current';
        if (!multi?.isActive && !multi?.selectedParcels?.size) {
            if (wasSelection) close({ keepSelection: true });
            return;
        }
        const body = doc.body.classList;
        if (body.contains('three-mode-active') || body.contains('map-sheet-open') || body.contains('on-map-editing')
            || isDockOccupied()) return;
        const summary = model.summarizeSelection(Array.from(multi.selectedParcels), {
            featureFor: id => global.LiveParcelFabric?.get(String(id)),
            areaOf: feature => global.turf.area(feature)
        });
        const stack = model.buildSelectionStack(summary, { expanded: !wasSelection || state.stack.expanded === 'selection' });
        if (!wasSelection) show(stack, null, {});
        else {
            state.stack = stack;
            render();
            if (stack.expanded) activate('selection');
        }
    }

    // ── state changes ─────────────────────────────────────────────────────────────────────────

    function expand(kind) {
        if (!state.stack) return;
        if (!state.hosted && state.stack.selectedKind !== kind) {
            if (['parcels', 'formed'].includes(state.stack.selectedKind)) global.hideParcelInfoPanel?.();
            if (['built', 'permittedArea', 'permitted'].includes(state.stack.selectedKind)) global.PlanningViews?.select(null);
        }
        // Another section takes over: the old one's panel closes. Within one section (a strip
        // choice) the panel stays open and is hosted again for the new instance.
        if (state.hosted && state.stack.expanded !== kind) unhost();
        absorbNeighbours(kind);
        state.stack = model.expand(state.stack, kind);
        render();
        activate(state.stack.expanded);
        if (kind === 'designs' || kind === 'built') syncMemberships();
    }

    // The stack is built from the selected object outward (click-stack.md "Neighbours"): whatever
    // opened it, the selected object's own references add what stands above and below it, so a
    // design reached through a plan still shows its land, and a parcel its designs and buildings.
    function absorbNeighbours(kind, { force = false } = {}) {
        const instance = state.stack && model.selectedInstance(state.stack, kind);
        if (!instance) return;
        const previous = state.derived[kind];
        if (previous && previous.id === instance.id && !force) return;
        let hits = state.hits;
        if (previous) {
            // Another instance of this kind: the old one's neighbours make way for the new one's.
            delete state.derived[kind];
            hits = global.ClickStackNeighbours.withoutInstances(hits, previous.added, protectedInstances());
        }
        const result = global.ClickStackHits.withNeighbours(hits, kind, instance, { onPublished: publicationListener(state.latlng) });
        state.derived[kind] = { id: instance.id, added: result.added };
        if (result.hits === state.hits) return;
        state.hits = result.hits;
        const selected = Object.fromEntries(state.stack.sections.map(section => [section.kind, section.instances[section.selectedIndex].id]));
        const next = buildStack(state.hits, { selected });
        state.stack = { ...next, expanded: state.stack.expanded, selectedKind: state.stack.selectedKind, topRef: state.stack.topRef };
    }

    // What a replaced selection never takes away: what the stack arrived with and what the other
    // selections derived.
    function protectedInstances() {
        const protect = {};
        const add = (kind, id) => { (protect[kind] ||= []).push(String(id)); };
        for (const [kind, list] of Object.entries(state.baseHits || {})) {
            if (Array.isArray(list)) list.forEach(item => { if (item?.id != null) add(kind, item.id); });
        }
        for (const entry of Object.values(state.derived)) {
            for (const [kind, ids] of Object.entries(entry.added || {})) ids.forEach(id => add(kind, id));
        }
        return protect;
    }

    // A parcel's published proposals arrived after its neighbours were read.
    function publishedArrived() {
        if (!isOpen() || state.latlng) return;
        const before = state.stack;
        absorbNeighbours(state.stack.selectedKind, { force: true });
        if (state.stack !== before) render({ keepBody: bodyOf(state.stack.expanded) });
    }

    // The zoning under the parcel was read or changed, or its buildings loaded, after the stack opened.
    function groundFactsArrived() {
        if (!isOpen() || state.expanding || !['parcels', 'formed', 'built'].includes(state.stack.selectedKind)) return;
        const signature = () => JSON.stringify([(state.hits.permittedArea || []).map(item => [item.id, item.coverage]), (state.hits.built || []).map(item => item.id)]);
        const before = signature();
        absorbNeighbours(state.stack.selectedKind, { force: true });
        if (signature() !== before) render({ keepBody: bodyOf(state.stack.expanded) });
    }

    // The expanded section's header clicked again: everything collapses to rows.
    function collapse() {
        if (!state.stack) return;
        const panel = state.hosted?.el;
        unhost({ hide: false });
        if (panel?.id === 'planning-inspector') panel.hidden = true;
        else if (panel) panel.classList.remove('visible');
        state.stack = { ...state.stack, expanded: null };
        render();
        highlightSection(state.stack.selectedKind, model.selectedInstance(state.stack, state.stack.selectedKind));
    }

    // frame: the stack was opened from a list or link, not a scene click (see frameFeatures).
    // keepNextView: a reload reopening its selection keeps the view in its address (?at=), so the
    // next stack opened is not framed (selection-address.js).
    function keepNextView(keep = true) { state.keepView = keep; }

    function show(stack, latlng, hits, { frame = false } = {}) {
        observePanels();
        // A fresh hit inventory must receive its plan's agreements even if the CID is unchanged.
        state.agreementScope?.dispose(); state.agreementScope = null;
        state.frameRequest = frame && !state.keepView ? stack.selectedKind : null;
        state.keepView = false;
        ensureElement().classList.remove('is-folded');
        state.expanding = true;
        try {
            // Panels another surface opened step aside; the stack is now what describes the map.
            unhost();
            if (doc.getElementById('proposal-details-panel')?.classList.contains('visible')) global.hideProposalDetailsPanel?.(true);
            if (doc.getElementById('parcel-info-panel')?.classList.contains('visible')) global.hideParcelInfoPanel?.();
            if (global.PlanningViews?.isInspecting?.()) global.PlanningViews.select(null);
            if (global.AgreementPanel?.isOpen?.()) global.AgreementPanel.close();
        } finally { state.expanding = false; }
        state.stack = stack;
        state.latlng = latlng;
        state.hits = { ...hits };
        state.baseHits = { ...hits };
        state.derived = {};
        if (stack.selectedKind) absorbNeighbours(stack.selectedKind);

        render();
        const el = ensureElement();
        el.hidden = false;
        el.classList.add('visible');
        doc.body.classList.add('click-stack-open');
        if (stack.expanded) activate(stack.expanded);
        else highlightSection(stack.selectedKind, model.selectedInstance(stack, stack.selectedKind));
        syncMemberships(true); syncAgreements();
        global.AppFunnel?.inspect(stack.selectedKind);
    }

    function close({ keepPanels = false, keepSelection = false } = {}) {
        if (!isOpen()) return;
        global.AgreementPanel?.release?.(state.el);
        if (keepPanels) {
            // Another surface took a hostable panel: release ours without closing theirs.
            if (state.hosted) unhost({ hide: false });
        } else if (keepSelection) {
            // A map sheet or the 3D view takes the screen: the panel goes out of sight, but what
            // was selected stays selected, so the sheet's tools (Detect block, isolation) act on it.
            const hosted = state.hosted?.el;
            if (hosted) {
                unhost({ hide: false });
                if (hosted.id === 'planning-inspector') hosted.hidden = true;
                else hosted.classList.remove('visible');
            }
        } else {
            global.SelectionAddress?.write(null);
            unhost();
            if (['parcels', 'formed'].includes(state.stack?.selectedKind)) global.hideParcelInfoPanel?.();
            if (['built', 'permittedArea', 'permitted'].includes(state.stack?.selectedKind)) global.PlanningViews?.select(null);
            global.ProposalSelection?.clear?.();
            global.hideProposalDetailsPanel?.(true);
        }
        global.clearProposalHoverLayers?.();
        global.highlightFeaturesForInspection?.([]);
        // A plan's effects on its neighbours, coloured on the map from its Stats and analysis page.
        global.NeighbourEffectsAdvisor?.clear();
        state.memberships?.dispose();
        state.agreementScope?.dispose(); state.agreementScope = null;
        state.memberships = null;
        state.membershipDesign = null;
        state.membershipVersion++;
        state.stack = null;
        state.frameRequest = null;
        state.hits = null;
        state.baseHits = null;
        state.derived = {};
        state.latlng = null;
        global.ClickStackNavigation?.release(state.el);
        global.ClickStackNavigation?.showMap(state.el);
        state.el.hidden = true;
        state.el.textContent = '';
        state.el.classList.remove('is-folded');
        state.el.classList.remove('visible');
        doc.body.classList.remove('click-stack-open');
    }

    // Before / after needs the map: the stack folds to its rows. The expanded section keeps its
    // panel hosted (hidden), so the comparison it started keeps running; a row click unfolds.
    function fold() {
        if (isOpen()) {
            global.ClickStackNavigation?.showMap(state.el);
            state.el.classList.add('is-folded');
        }
    }

    function isOpen() {
        return !!(state.el && !state.el.hidden);
    }

    // ── input ─────────────────────────────────────────────────────────────────────────────────

    function onPanelClick(event) {
        const target = event.target.closest('[data-action], [data-command]');
        if (!target || !state.el.contains(target)) return;
        if (target.dataset.command) {
            const parcel = state.stack && model.selectedInstance(state.stack, state.stack.expanded === 'formed' ? 'formed' : 'parcels');
            const facts = state.stack?.expanded === 'ground'
                ? { ground: global.GroundMenu.factsAt(state.latlng), parcel: null }
                : { parcel: parcel ? global.ParcelMenu.factsFor(parcel.id, parcel.feature) : null };
            global.UiCommands.runCommand(target.dataset.command, global.UiCommands.createBrowserContext(global, facts));
            return;
        }
        const { action, kind, id } = target.dataset;
        if (action === 'row') {
            // A folded stack unfolds first: its open section's row shows that section again.
            if (state.el.classList.contains('is-folded')) {
                state.el.classList.remove('is-folded');
                if (state.stack.expanded === kind) return;
            }
            if (state.stack.expanded === kind) collapse(); else expand(kind);
        } else if (action === 'copy-link') {
            const instance = model.selectedInstance(state.stack, kind);
            global.SelectionAddress?.copyObjectLink?.(kind, instance, target);
        } else if (action === 'focus') {
            focusSection(kind);
        } else if (action === 'related') {
            const section = state.stack.sections.find(section => section.kind === kind);
            if (section?.instances.some(instance => instance.id === id)) {
                state.stack = model.selectInstance(state.stack, kind, id);
                state.frameRequest = kind;
                expand(kind);
            } else if (kind === 'designs') {
                const related = model.selectedInstance(state.stack, state.stack.selectedKind)?.members?.find(item => item.id === id);
                if (related?.serverId) {
                    global.DesignSync.fetchDesign(related.serverId).then(row => global.DesignSync.importDesign(row))
                        .then(proposal => showDesign(proposal.proposalId)).catch(error => global.showStyledAlert(error.message));
                } else showDesign(id);
            }
            state.el.querySelector(`.click-stack__section[data-kind="${kind}"]`)?.scrollIntoView?.({ block: 'nearest' });

        }
    }

    function onPanelChange(event) {
        const target = event.target;
        if (target.dataset.action !== 'instance') return;
        state.stack = model.selectInstance(state.stack, target.dataset.kind, target.value);
        expand(target.dataset.kind);
    }

    function syncMemberships(force = false) {
        if (!global.loadDesignMemberships) return;
        const design = model.selectedInstance(state.stack, 'designs');
        const proposal = global.proposalStorage?.getProposal?.(design?.id) || design?.proposal;
        if (!proposal || state.stack.selectedKind === 'built') {
            state.memberships?.dispose(); state.memberships = null; state.membershipDesign = null;
            state.membershipVersion++;
            return;
        }
        const key = `${design.id}:${global.DesignRecord?.cidOf(proposal) || global.DesignSync?.publishedCid(proposal) || ''}`;
        if (!force && state.membershipDesign === key) return;
        state.memberships?.dispose();
        state.memberships = null;
        state.membershipDesign = key;
        const version = ++state.membershipVersion;
        global.loadDesignMemberships(proposal, session => {
            if (!isOpen() || version !== state.membershipVersion) return;
            const current = model.selectedInstance(state.stack, 'designs');
            const currentProposal = global.proposalStorage?.getProposal?.(current?.id) || current?.proposal;
            if (current?.id !== design.id || (global.DesignRecord?.cidOf(currentProposal) || global.DesignSync?.publishedCid(currentProposal) || null) !== session.revision) {
                session.dispose();
                syncMemberships(true);
                return;
            }
            state.memberships = session;
            const selected = Object.fromEntries(state.stack.sections.map(section => [section.kind, section.instances[section.selectedIndex].id]));
            const previous = state.stack;
            state.hits = { ...state.hits, plans: Array.from(new Map([...session.instances('plans', previous.selectedKind === 'plans'), ...(state.hits.planContext ? [state.hits.planContext] : [])].map(item => [item.id, item])).values()) };
            // Annotate only the exact inspected revision for relationship matching.
            state.hits.designs = state.hits.designs.map(item => item.id === design.id ? { ...item, cid: session.cid || session.revision } : item);
            const next = buildStack(state.hits, { selected });
            const has = kind => next.sections.some(section => section.kind === kind);
            state.stack = { ...next, expanded: previous.expanded && has(previous.expanded) ? previous.expanded : null,
                selectedKind: has(previous.selectedKind) ? previous.selectedKind : next.selectedKind, topRef: previous.topRef };
            const keepBody = previous.expanded !== 'plans' ? bodyOf(previous.expanded) : null;
            render({ keepBody });
            if (keepBody) {
                [...keepBody.children].filter(child => child.classList.contains('click-stack__choices')).forEach(child => child.remove());
                for (const group of relationsFor(previous.expanded, model.selectedInstance(state.stack, previous.expanded))) {
                    keepBody.appendChild(global.ClickStackRelations.renderGroup(group, doc, global));
                }
            } else if (state.stack.expanded) activate(state.stack.expanded);
        }).then(session => {
            if (version !== state.membershipVersion) session?.dispose();
        }).catch(error => console.error(`[${new Date().toISOString()}] [ClickStack] memberships could not load`, error));
    }

    // Every entry point (a route, list, editor or click) uses its view's Design section.
    function showDesign(key) {
        const proposal = global.getProposalByIdOrHash?.(key) || global.proposalStorage?.getProposal?.(key);
        if (!proposal) throw new Error(`ClickStack: proposal ${key} is not stored`);
        const designKey = String(global.getProposalKey?.(proposal) || proposal.proposalId);
        if (doc.body.classList.contains('three-mode-active')) {
            return global.showThreeModeDesign(designKey);
        }
        const footprint = global.__planOrder?.footprintOf?.(proposal);
        const coordinates = footprint ? global.turf.pointOnFeature(footprint).geometry.coordinates : null;
        const latlng = coordinates ? global.L.latLng(coordinates[1], coordinates[0]) : null;
        const hits = latlng ? global.ClickStackHits.hitsAt(latlng, { onPublished: publicationListener(latlng) }) : { designs: [] };
        // The new design is the one shown, also where something else stands above it at that point.
        if (!hits.designs.some(design => String(design.id) === designKey)) {
            hits.designs.unshift({ id: designKey, label: String(proposal.title || proposal.name || designKey),
                createdAt: proposal.createdAt, proposal, goal: proposal.goal || '' });
        }
        const stack = model.expand(buildStack(hits, { selected: { designs: designKey } }), 'designs');
        state.lastClick = null;
        log(`placed ${designKey}: ${stack.sections.map(section => `${section.kind}×${section.count}`).join(' ')}`);
        // No click opened this spot, so the first click on the design is a new one (it selects what
        // it hits, such as a road's stretch), not "the same spot again", which would close the stack.
        show({ ...stack, topRef: null }, latlng, hits, { frame: true });
    }

    async function showPlan(plan, { designs = [], draft = false, frame = true } = {}) {
        if (!global.DesignMemberships) await global.ensureOptionalTool('designMemberships');
        const instance = { id: plan.cid, cid: plan.cid, content: plan.content, label: plan.content.title, draft, localDesigns: designs,
            createdAt: plan.createdAt, publishedAt: plan.publishedAt };
        Object.assign(instance, await global.DesignMemberships.inspect('plans', instance, global));
        // A plan with a construction schedule brings the build-out time control (js/buildout-clock.js).
        global.BuildoutClock?.show({ cid: plan.cid, content: plan.content });
        if (doc.body.classList.contains('three-mode-active')) return global.showThreeModePlan(instance);
        const hits = { plans: [instance], planContext: instance, designs: instance.members };
        const stack = model.expand(buildStack(hits, { selected: { plans: instance.id } }), 'plans');
        state.lastClick = null;
        show({ ...stack, topRef: null }, global.map.getCenter(), hits, { frame });
    }

    async function showAgreement(agreement, { readOnly = false, designs = [] } = {}) {
        if (!global.DesignMemberships) await global.ensureOptionalTool('designMemberships');
        global.MapShell?.closeSheets();
        const plan = { ...agreement.plan, id: agreement.plan.cid, label: agreement.plan.content.title,
            localDesigns: agreement.designs, draft: !agreement.published };
        const supplied = designs instanceof Map ? designs : new Map(designs.map(design => [String(design.proposalId), design]));
        plan.members = agreement.designs.flatMap(ref => {
            const proposal = supplied.get(String(ref.proposalId)) || global.proposalStorage.getProposal(ref.proposalId);
            return proposal ? [{ id: String(proposal.proposalId), label: proposal.title || ref.title, proposal, cid: ref.cid }] : [];
        });
        const instance = { id: readOnly ? agreement.published.cid : agreement.id, ...(readOnly ? {} : { localId: agreement.id }),
            cid: agreement.published?.cid, label: agreement.title || global.i18n.t('agreement.panel.untitled'), title: agreement.title,
            agreement, readOnly, designs, plan, onParcel: true };
        if (doc.body.classList.contains('three-mode-active')) return global.showThreeModePlan(plan, { agreement: instance });
        const hits = { plans: [plan], planContext: plan, agreements: [instance], agreementContext: instance, designs: plan.members };
        const stack = model.expand(buildStack(hits, { selected: { plans: plan.id, agreements: instance.id } }), 'agreements');
        state.lastClick = null; show({ ...stack, topRef: null }, global.map.getCenter(), hits, { frame: true });
        return state.agreementReady;
    }

    function restoreFocus() {
        if (isOpen()) highlightSection(state.stack.selectedKind, model.selectedInstance(state.stack, state.stack.selectedKind));
    }

    function showParcel(feature) {
        const id = String(global.LiveParcelFabric.featureId(feature));
        if (doc.body.classList.contains('three-mode-active')) return global.showThreeModeParcel(id);
        const [lng, lat] = global.turf.pointOnFeature(feature).geometry.coordinates;
        const latlng = global.L.latLng(lat, lng);
        const hits = global.ClickStackHits.hitsAt(latlng);
        const kind = hits.formed?.some(item => item.id === id) ? 'formed' : 'parcels';
        hits[kind] = hits[kind] || [];
        if (!hits[kind].some(item => item.id === id)) hits[kind].unshift({ id, feature,
            label: global.ClickStackHits.parcelLabel(id, feature), live: !!global.LiveParcelFabric.get(id) });
        const stack = model.expand(buildStack(hits, { selected: { [kind]: id } }), kind);
        state.lastClick = null;
        show({ ...stack, topRef: null }, latlng, hits, { frame: true });
    }

    function showBuilding(feature, key = null) {
        if (!feature?.geometry) return false;
        if (doc.body.classList.contains('three-mode-active')) return global.showThreeModeBuilding?.(feature, key) || false;
        const [lng, lat] = global.turf.pointOnFeature(feature).geometry.coordinates;
        const latlng = global.L.latLng(lat, lng);
        const hits = { ...global.ClickStackHits.hitsAt(latlng) };
        const id = String(key || global.buildingPoolFeatureKey?.(feature) || feature.id || 'built');
        hits.built = [...(hits.built || [])];
        const existing = hits.built.findIndex(item => String(item.id) === id);
        const supplied = { ...(existing >= 0 ? hits.built[existing] : {}), id, feature,
            label: global.ClickStackHits.buildingLabel(feature) };
        if (existing >= 0) hits.built[existing] = supplied;
        else hits.built.unshift(supplied);
        const stack = model.expand(buildStack(hits, { selected: { built: id } }), 'built');
        state.lastClick = null;
        show({ ...stack, topRef: null }, latlng, hits, { frame: true });
        return true;
    }

    function restoreHandoff({ kind, instance, plan, page, expanded, point }) {
        if (kind === 'selection') {
            syncSelection();
        } else {
            const feature = global.ClickStackHits.featuresFor(kind, instance).find(item => item?.geometry);
            const coordinates = feature && global.turf.pointOnFeature(feature).geometry.coordinates;
            const latlng = point || (coordinates ? global.L.latLng(coordinates[1], coordinates[0]) : global.map.getCenter());
            const hits = kind === 'plans' || kind === 'agreements'
                ? { plans: [plan || instance], planContext: plan || instance, designs: (plan || instance).members || [] }
                : global.ClickStackHits.hitsAt(latlng, { onPublished: publicationListener(latlng) });
            const restored = { ...instance, fromModeSwitch: true };
            hits[kind] = [restored, ...(hits[kind] || []).filter(item => item.id !== instance.id)];
            if (kind === 'agreements') hits.agreementContext = restored;
            const stack = buildStack(hits, { selected: { [kind]: instance.id } });
            if (!model.selectedInstance(stack, kind)) return false;
            state.lastClick = null;
            show({ ...stack, selectedKind: kind, expanded: expanded ? kind : null, topRef: null }, latlng, hits);
        }
        if (expanded && page) global.ClickStackNavigation?.selectPage(bodyOf(kind), page === 'measurements' ? 'parcel-measurements-tab' : page);
        if (!expanded && state.stack?.expanded === kind) collapse();
        return isOpen();
    }

    // A reload for a new release reopens the spot the person had open with the same instances
    // selected, leaving the map where the address put it. False until all of them are back there.
    // Also opens the stack on one chosen object, as a map shape's keyboard action does: the stack
    // at its point with that object selected, whatever lies above it.
    function resume(latlng, { selected, selectedKind, expanded, allowUrbanBlocks = false }) {
        if (!latlng || blocked({ allowUrbanBlocks })) return false;
        const hits = global.ClickStackHits.hitsAt(latlng, { onPublished: publicationListener(latlng) });
        let stack = buildStack(hits, { selected });
        if (!Object.entries(selected).every(([kind, id]) => model.selectedInstance(stack, kind)?.id === id)) return false;
        stack = expanded ? model.expand(stack, expanded) : { ...stack, expanded: null, selectedKind: selectedKind || stack.selectedKind };
        state.lastClick = null;
        show(stack, latlng, hits);
        return true;
    }

    // Every map click on the 2D map arrives here, whichever layer received it. One physical click
    // can reach several layers' handlers; only the first counts.
    function handleClick(latlng, { allowUrbanBlocks = false } = {}) {
        if (!latlng) return false;
        // A surface picking designs (js/map-pick.js) takes the topmost design and nothing else. It
        // holds the edit lock itself, so it is asked before the lock refuses the click.
        if (global.MapPick?.active()) {
            const top = global.__drillUi?.stackAt(latlng).find(entry => entry.kind === 'proposal');
            if (top) global.MapPick.pick(top.key);
            return true;
        }
        if (blocked({ allowUrbanBlocks })) return false;
        const now = Date.now();
        // One physical click reaching several layers' handlers arrives within a few milliseconds.
        if (state.lastClick && now - state.lastClick.at < 50
            && state.lastClick.lat === latlng.lat && state.lastClick.lng === latlng.lng) return true;
        const click = { at: now, lat: latlng.lat, lng: latlng.lng };
        state.lastClick = click;
        // Bubbling handlers run in this event turn. A second physical click, even a quick one,
        // must still toggle the selection; a 50 ms window alone swallowed fast deselections.
        global.setTimeout?.(() => { if (state.lastClick === click) state.lastClick = null; }, 0);
        // Manual parcel selection owns the click through buildings, permitted massing and designs.
        // Resolve current live ground, never a proposal's source cadastral reference. Keep this
        // after deduplication so a bubbling surface click cannot toggle the parcel twice.
        if (global.multiParcelSelection?.isActive) {
            const parcel = global.__drillUi?.stackAt(latlng).find(entry => entry.kind === 'parcel'
                && global.LiveParcelFabric?.get(entry.id));
            const layer = parcel && global.ParcelPresenter?.getLayer(parcel.id);
            if (layer) global.multiParcelSelection.toggleParcel(layer);
            return true;
        }
        // An ordinary map click replaces the retained selection with the new point context.
        if (global.multiParcelSelection?.selectedParcels?.size) global.multiParcelSelection.clearSelection();
        const hits = global.ClickStackHits.hitsAt(latlng, { onPublished: publicationListener(latlng) });
        const stack = buildStack(hits);
        const previous = isOpen() ? model.selectedInstance(state.stack, state.stack.selectedKind)?.ref : null;
        const next = model.selectedInstance(stack, stack.selectedKind)?.ref;
        const action = model.clickAction(previous || null, { ...stack, topRef: next || stack.topRef });
        log(`click ${latlng.lat.toFixed(6)},${latlng.lng.toFixed(6)}: ${stack.sections.map(section => `${section.kind}×${section.count}`).join(' ') || 'nothing'} → ${action}`);
        if (action === 'close') close();
        else if (action === 'open') show(stack, latlng, hits);
        else if (action === 'retain') {
            // A click always selects the topmost object under it: the retained stack opens that
            // object's section again when another one had been expanded.
            const topKind = stack.topRef ? stack.topRef.slice(0, stack.topRef.indexOf(':')) : null;
            if (topKind && state.stack.expanded !== topKind) expand(topKind);
        } else if (global.ParcelPresenter?.isVisible?.() !== false && global.GroundMenu?.factsAt(latlng)?.kind === 'not-loaded') {
            global.updateStatus?.(global.i18n.t('groundMenu.notLoaded'));
        }
        return true;
    }

    doc.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !isOpen()) return;
        if (global.isEditableTarget?.(event.target) || global.isAnyModalOpen?.()) return;
        event.preventDefault();
        if (state.stack?.topRef === 'selection:current') dismissSelection();
        else close();
    });
    doc.addEventListener('multi-parcel-selection-change', syncSelection);
    global.addEventListener('cityChanged', () => close());
    for (const name of ['planningzoneschange', 'planninggeometrychange', 'buildingsLayerUpdated']) global.addEventListener(name, groundFactsArrived);
    const relabel = () => { if (isOpen()) { const expanded = state.stack.expanded; render(); if (expanded) activate(expanded); } };
    global.addEventListener('i18n:translationsLoaded', relabel);

    // Selection owns the map focus, including while its details are collapsed.
    const holdsHighlight = () => isOpen() && !!state.stack?.selectedKind;
    global.ClickStack = Object.freeze({ handleClick, resume, showDesign, showPlan, showAgreement, showParcel, showBuilding, restoreHandoff, restoreFocus, keepNextView, isDriving: () => state.expanding, syncSelection, fold, close, isOpen, expand, collapse, holdsHighlight,
        current: () => state.stack, point: () => state.latlng });
})(window);
