// Reverse navigation for one exact design revision, combining local agreement drafts with public memberships.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) {
        root.DesignMemberships = api;
        root.loadDesignMemberships = async (proposal, onChange) => api.createSession(proposal, root, onChange);
    }
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const PAGE_SIZE = 5;
    const aboutApi = win => win.RecordAbout || (typeof require === 'function' ? require('./record-about.js') : null);

    function localAgreements(planCid, agreements, publishedCidOf) {
        return agreements.filter(agreement => agreement.plan?.cid === planCid).map(agreement => ({
            cid: publishedCidOf(agreement), localId: agreement.id, title: agreement.title,
            draft: !publishedCidOf(agreement), agreement
        }));
    }

    function localPlans(proposalId, designCid, agreements) {
        return mergeRows(agreements.filter(agreement => agreement.plan && (designCid
            ? agreement.plan.content.designCids.includes(designCid)
            : agreement.designs.some(design => String(design.proposalId) === String(proposalId))))
            .map(agreement => ({ ...agreement.plan, title: agreement.plan.content.title,
                draft: !agreement.published, localDesigns: agreement.designs })));
    }

    function mergeRows(...lists) {
        const rows = new Map();
        for (const row of lists.flat()) {
            const key = row.cid ? `cid:${row.cid}` : `local:${row.localId}`;
            rows.set(key, { ...rows.get(key), ...row });
        }
        return [...rows.values()];
    }

    function membershipLink(kind, cid, win) {
        const link = kind === 'plans' ? win.NamedPlans.link(cid) : win.AgreementSync.agreementLink(cid);
        const url = new URL(link, win.location.href);
        const backend = new URLSearchParams(win.location.search).get('backend');
        if (backend) url.searchParams.set('backend', backend);
        return url.href;
    }

    async function fetchPage({ fetch, backend, kind, designCid, planCid, offset = 0, limit = PAGE_SIZE, signal }) {
        const query = new URLSearchParams({ ...(planCid ? { plan: planCid } : { design: designCid }), limit: String(limit), offset: String(offset) });
        const response = await fetch(`${backend}/${kind}?${query}`, { signal });
        if (!response.ok) throw new Error(`Membership lookup returned HTTP ${response.status}`);
        const page = await response.json();
        if (!Array.isArray(page[kind]) || typeof page.hasMore !== 'boolean'
            || page[kind].some(row => !row || typeof row.cid !== 'string'))
            throw new Error('Invalid membership list');
        if (planCid && page[kind].some(row => row.planCid !== planCid))
            throw new Error('The agreement list contains a different plan revision.');
        if (page.hasMore && (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset))
            throw new Error('Invalid membership pagination');
        return { items: page[kind], nextOffset: page.hasMore ? page.nextOffset : null };
    }

    function translator(win) {
        return key => win.i18n?.t(`designMemberships.${key}`) || key;
    }

    // A selection owns one lookup session; folding or changing sections does not restart requests.
    // The stack receives data, not an independent panel nested inside a design's action view.
    function createSession(proposal, win, onChange = () => {}) {
        const t = translator(win);
        const controller = new AbortController();
        const backend = win.resolveBackendBaseUrl().replace(/\/$/, '');
        const cid = win.DesignSync.publishedCid(proposal);
        const local = localPlans(proposal.proposalId, cid, win.AgreementStore.list());
        const revision = win.DesignRecord?.cidOf(proposal) || cid;
        // A connected owner's committed design edit advances the local plan revision before
        // exact-CID membership is read. Published plans and the server's accepted plan stay fixed.
        win.SharedPlanSession?.captureLocalRevision?.();
        const saved = (win.NamedPlans.list?.() || []).filter(plan => plan.content.designCids.includes(revision))
            .map(plan => ({ ...plan, title: plan.content.title, draft: Array.isArray(plan.designs) && !plan.published }));
        const knownPlan = win.NamedPlans.current;
        const groups = {
            plans: { items: mergeRows(local, saved, cid && knownPlan?.content.designCids.includes(cid)
                ? [{ cid: knownPlan.cid, title: knownPlan.content.title, content: knownPlan.content,
                    designCids: knownPlan.content.designCids, publishedAt: knownPlan.publishedAt, draft: false }] : []) }
        };
        // Read from the chain alone (chain/read-source.js), the index is not asked: the plans are
        // this browser's and those behind minted agreements that name this exact revision
        // (ChainReader.catalog); an empty list says that unminted plans are on our server only.
        const fromIndex = win.ReadSource.reads('server');
        const exact = revision || cid;
        for (const group of Object.values(groups)) Object.assign(group, { nextOffset: cid && fromIndex ? 0 : null,
            loading: fromIndex ? !!cid : !!exact, error: false, chainOnly: !fromIndex });
        const detailCache = new Map();
        const notify = () => { if (!controller.signal.aborted) onChange(session); };
        const session = { groups, cid, revision, proposalId: String(proposal.proposalId),
            dispose: () => controller.abort(), load,
            instances(kind, keepEmpty = false) {
                const state = groups[kind];
                const items = state.items.map(row => ({ ...row, id: String(row.localId || row.cid), label: row.title || String(row.cid || row.localId),
                    membershipDesignCid: cid || revision, onParcel: true }));
                if (!items.length && (state.loading || state.error || keepEmpty)) items.push({ id: `membership-${kind}`, membershipPlaceholder: true, onParcel: true,
                    label: state.chainOnly && !state.loading && !state.error ? win.i18n.t('readSource.chainListsMinted') : t(state.loading ? 'loading' : state.error ? 'failed' : 'empty') });
                return items;
            },
            details(kind, instance) {
                const key = `${kind}:${instance.id}`;
                if (!detailCache.has(key)) detailCache.set(key, inspect(kind, instance, win).catch(error => { detailCache.delete(key); throw error; }));
                return detailCache.get(key);
            }
        };
        async function load(kind) {
            const state = groups[kind];
            const wasLoading = state.loading;
            state.loading = true; state.error = false;
            if (!wasLoading) notify();
            try {
                if (!fromIndex) {
                    const found = await win.ChainReader.catalog();
                    if (controller.signal.aborted) return;
                    state.items = mergeRows(state.items, found.plans.filter(plan => plan.content.designCids.includes(exact)).map(plan => ({
                        cid: plan.cid, title: plan.content.title, content: plan.content, designCids: plan.content.designCids, draft: false, readFrom: 'chain' })));
                    return;
                }
                const page = await fetchPage({ fetch: win.fetch.bind(win), backend, kind, designCid: cid,
                    offset: state.nextOffset || 0, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
                if (controller.signal.aborted) return;
                state.items = mergeRows(state.items, page.items.map(row => ({ ...row, draft: false })));
                state.nextOffset = page.nextOffset;
            } catch (error) {
                if (controller.signal.aborted) return;
                state.error = true;
                win.console.warn(`[${new Date().toISOString()}] [DesignMemberships] ${kind} lookup failed`, error);
            } finally { state.loading = false; notify(); }
        }
        session.ready = Promise.resolve().then(() => {
            notify();
            return (fromIndex ? cid : exact) ? Promise.all(Object.keys(groups).map(load)) : undefined;
        });
        return session;
    }

    // Reading a parent never imports or applies its designs. Published geometry is verified and
    // converted in memory; full-plan loading remains an explicit navigation action.
    async function inspect(kind, instance, win) {
        if (kind !== 'plans') throw new Error('Only plans have spatial stack sections.');
        const row = instance.content ? instance : await win.NamedPlans.fetchPlan(instance.cid);
        const { content } = row;
        const snapshot = win.PlanWorkspace ? await win.PlanWorkspace.resolve({ ...instance, content,
            ...(!instance.draft ? { published: true, publishedAt: row.publishedAt } : {}) }) : null;
        const refs = content.designCids.map(cid => ({ cid }));
        const localOf = cid => {
            const published = win.DesignSync.localCopyOf(cid);
            if (published) return published;
            const carriedIndex = snapshot?.content.designCids.indexOf(cid) ?? -1;
            const ref = instance.localDesigns?.find(ref => ref.cid === cid)
                || (carriedIndex >= 0 ? { proposalId: snapshot.memberIds[carriedIndex] } : null);
            const draft = ref ? win.proposalStorage.getProposal(ref.proposalId) : null;
            // A saved plan names a revision; an edited record under the same local id is not it.
            return draft && win.DesignRecord.cidOf(draft) === cid ? draft : null;
        };
        const carried = new Map((snapshot?.designs || []).map(member => [member.cid, member]));
        const missing = refs.filter(ref => !localOf(ref.cid) && !carried.has(ref.cid)).map(ref => ref.cid);
        const downloaded = missing.length ? await win.DesignSync.fetchDesigns(missing) : { rows: new Map(), missing: [] };
        if (downloaded.missing.length) throw new Error(translator(win)('geometryUnavailable'));
        const members = refs.map(ref => {
            const local = localOf(ref.cid);
            const proposal = local || (ref.cid ? win.DesignSync.localDesignFromRow(carried.get(ref.cid) || downloaded.rows.get(ref.cid), { apiBase: win.resolveBackendBaseUrl() }) : null);
            if (!proposal) throw new Error(translator(win)('geometryUnavailable'));
            return { id: String(local?.proposalId || ref.cid), cid: ref.cid, ...(local ? {} : { serverId: ref.cid }), label: proposal.title || proposal.name || ref.cid, proposal };
        });
        const features = members.flatMap(member => {
            if (win.collectProposalFeatureSets) return win.collectProposalFeatureSets(member.proposal, { includeBuildingGeometry: true }).primaryFeatures;
            const footprint = win.__planOrder?.footprintOf(member.proposal);
            return footprint ? [footprint] : [];
        });
        const timestamp = snapshot?.createdAt ? { createdAt: snapshot.createdAt } : {};
        const publishedAt = row.publishedAt || snapshot?.publishedAt;
        return { content, members, features, ...timestamp, ...(publishedAt ? { publishedAt } : {}), designCids: refs.map(ref => ref.cid).filter(Boolean),
            designIds: members.filter(member => !member.serverId).map(member => member.id) };
    }

    // Sharing reads exact member revisions in memory; it never applies or imports a plan just to
    // prepare its checkboxes. The same entry point serves 2D, model 3D and Google 3D sections.
    async function sharePlan(instance, win, session = null) {
        const data = session ? await session.details('plans', instance) : await inspect('plans', instance, win);
        win.ClickStack?.close();
        win.ThreeClickStack?.close();
        return win.shareAppliedProposals({ plan: { cid: instance.cid, content: data.content },
            members: data.members.map(member => member.proposal) });
    }

    // Agreements belong to the selected exact plan, not to independently picked geometry.
    function createAgreementScope(win, { getPlan, getAgreement = () => null, onChange }) {
        let plan = null, generation = 0, items = [], offset = null, loading = false, failed = false, controller = null;
        const locals = () => {
            if (!plan) return [];
            const pinned = getAgreement();
            return mergeRows(localAgreements(plan.cid, win.AgreementStore.list(), row => row.published?.cid || null),
                pinned?.readOnly && pinned.plan?.cid === plan.cid ? [pinned] : []);
        };
        const notify = () => {
            const version = generation;
            queueMicrotask(() => {
                if (version !== generation) return;
                const rows = mergeRows(items, locals()).map(row => ({ ...row, id: String(row.localId || row.cid),
                    label: row.title || translator(win)('agreement'), createdAt: row.createdAt || row.agreement?.createdAt,
                    plan, onParcel: true }));
                if (!rows.length && plan && (loading || failed)) rows.push({ id: `agreements:${plan.cid}`, plan,
                    label: translator(win)(failed ? 'failed' : 'loading'), membershipPlaceholder: true, onParcel: true });
                onChange(rows, { loading, failed, more: offset !== null, load, plan });
            });
        };
        async function load() {
            if (!plan || loading || offset === null) return;
            const version = generation;
            loading = true; failed = false;
            if (!items.length && !locals().length) notify();
            try {
                if (offset === 'chain') {
                    // Every agreement on the plan in one chain read (no pages).
                    const found = await win.ChainReader.agreementsOfPlan(plan.cid);
                    if (version !== generation) return;
                    items = mergeRows(items, found.rows); offset = null;
                    return;
                }
                const page = await fetchPage({ fetch: win.fetch.bind(win), backend: win.resolveBackendBaseUrl().replace(/\/$/, ''),
                    kind: 'agreements', planCid: plan.cid, offset, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
                if (version !== generation) return;
                items = mergeRows(items, page.items); offset = page.nextOffset;
            } catch (error) {
                if (version !== generation || controller.signal.aborted) return;
                failed = true;
                win.console.warn(`[${new Date().toISOString()}] [DesignMemberships] plan agreements lookup failed`, error);
            } finally { if (version === generation) { loading = false; notify(); } }
        }
        const unsubscribe = win.AgreementStore.subscribe?.(notify);
        return {
            sync() {
                const selected = getPlan();
                if ((selected?.cid || null) === (plan?.cid || null)) return;
                controller?.abort(); generation++; plan = selected?.membershipPlaceholder ? null : selected;
                // The index's agreements on the plan when our server is read, the chain's when it alone
                // is (ChainReader.agreementsOfPlan; chain/read-source.js).
                items = []; loading = false; failed = false;
                offset = plan && !plan.draft ? (win.ReadSource.reads('server') ? 0 : 'chain') : null;
                controller = new AbortController(); notify();
                if (offset !== null) return load();
            },
            dispose() { controller?.abort(); generation++; unsubscribe?.(); }
        };
    }

    function mountAgreement(host, instance, win, { onFocus = () => {}, group = {} } = {}) {
        const doc = host.ownerDocument, t = translator(win);
        host.classList.add('click-stack__agreement');
        const slot = doc.createElement('div'); slot.className = 'click-stack__agreement-properties'; host.appendChild(slot);
        if (!instance.localId && !instance.readOnly && !instance.membershipPlaceholder) {
            const loading = doc.createElement('p'); loading.className = 'agreement-hint'; loading.setAttribute('role', 'status'); loading.textContent = t('loading'); slot.appendChild(loading);
        }
        const ready = !instance.membershipPlaceholder ? win.AgreementPanel.mount(slot, instance).catch(error => {
            if (!host.isConnected) return;
            const notice = doc.createElement('p'); notice.className = 'agreement-alert'; notice.textContent = error.message;
            slot.replaceChildren(notice);
        }) : Promise.resolve(null);
        updateAgreementGroup(host, group, win);
        if (instance.membershipPlaceholder) return ready;
        inspect('plans', instance.plan, win).then(data => {
            if (!host.isConnected) return;
            Object.assign(instance, { features: data.features }); onFocus(instance);
        }).catch(error => win.console.warn(`[${new Date().toISOString()}] [DesignMemberships] agreement extent unavailable`, error));
        return ready;
    }

    function updateAgreementGroup(host, group, win) {
        host.querySelector('.click-stack__agreement-more')?.remove();
        if (!group.failed && !group.more) return;
        const more = host.ownerDocument.createElement('button'); more.type = 'button'; more.className = 'btn click-stack__agreement-more';
        more.textContent = translator(win)(group.failed ? 'retry' : 'more'); more.disabled = group.loading;
        more.addEventListener('click', () => win.BusyControl.track(more, group.load)); host.appendChild(more);
    }

    function mountSection(host, kind, instance, session, win, { onFocus = () => {}, hits = {} } = {}) {
        const t = translator(win), doc = host.ownerDocument;
        const node = (tag, className, text) => {
            const element = doc.createElement(tag);
            element.className = className;
            if (text !== undefined) element.textContent = text;
            return element;
        };
        const action = (text, run) => {
            const button = node('button', 'btn', text); button.type = 'button';
            button.addEventListener('click', run); return button;
        };
        host.classList.add('click-stack__plan');
        if (!instance.membershipPlaceholder) {
            // A plan has no Info tab: its status and revision close its Actions, the revision copied on a click.
            const onActions = element => {
                element.dataset.stackPageKey = 'actions';
                element.dataset.stackPageLabel = win.i18n.t('clickStackNavigation.actions');
                return element;
            };
            const summary = onActions(node('p', 'click-stack__facts click-stack__summary',
                `${instance.draft ? t('draft') : win.i18n.t('proposals.share.panel.published')} · ${t('revision')}: `));
            const copyHint = win.i18n.t('common.copyToClipboard');
            const cid = node('button', 'cb-link click-stack__revision', instance.cid);
            cid.type = 'button'; cid.title = `${copyHint}: ${instance.cid}`;
            cid.setAttribute('aria-label', `${copyHint}: ${t('revision')} ${instance.cid}`);
            cid.addEventListener('click', async () => {
                if (!(await win.copyTextWithFeedback(instance.cid))) win.showEphemeralMessage(win.i18n.t('chat.copyFailed'), 3000, 'error');
            });
            summary.appendChild(cid);
            const actions = node('div', 'cb-actions click-stack__actions');
            const share = action(t('sharePlan'), async () => {
                try { await win.BusyControl.track(share, () => sharePlan(instance, win, session)); }
                catch (error) { win.showStyledAlert(error.message); }
            });
            share.className = 'btn btn-primary click-stack__share-plan';
            const shareIcon = node('i', 'fas fa-share-alt');
            shareIcon.setAttribute('aria-hidden', 'true');
            share.replaceChildren(shareIcon, node('span', '', t('sharePlan')));
            actions.appendChild(share);
            // A plan opened from a copied address is only previewed; applying it is one click here.
            const planRow = () => win.NamedPlans.list().find(row => row.cid === instance.cid)
                || { cid: instance.cid, content: instance.content, published: !instance.draft };
            const analysis = win.PlanAnalysisControls || require('./ui/plan-analysis-controls.js');
            const analysisPage = node('div', 'click-stack__plan-analysis');
            analysisPage.dataset.stackPageKey = 'stats-analysis';
            analysisPage.dataset.stackPageLabel = win.i18n.t('clickStackNavigation.statsAnalysis');
            analysisPage.dataset.planCid = instance.cid;
            const getPlan = async () => ({ ...(instance.content ? planRow() : await win.NamedPlans.fetchPlan(instance.cid)),
                ...(!instance.draft ? { published: true } : {}) });
            // A link that asks for this plan's Plan stats or a comparison with it opens once it is here.
            win.StatsLink?.planShown(instance.cid, getPlan, instance);
            // Plan stats and Effects on neighbours are a row of standard half-width buttons; the effects
            // read out below them at full width (css/click-stack-navigation.css).
            const analysisActions = node('div', 'cb-actions click-stack__plan-analysis-actions');
            analysisActions.append(analysis.stats(win, doc, getPlan, instance), analysis.effects(win, doc, getPlan, { title: instance.title || instance.content?.title || '' }));
            analysisActions.querySelectorAll('.btn-sm').forEach(button => button.classList.remove('btn-sm'));
            analysisPage.append(analysisActions, analysis.critics(win, doc, getPlan, {
                open: true,
                returnTo: async (plan, critic) => {
                    await win.ClickStack.showPlan(plan, { designs: instance.localDesigns, draft: !!instance.draft, frame: false });
                    const page = doc.querySelector(':is(#click-stack.visible, #three-click-stack.visible) [data-stack-page-key="stats-analysis"]');
                    win.ClickStackNavigation?.selectPage(page?.closest('.click-stack__body'), 'stats-analysis');
                    page?.querySelector(`[data-critic-control="${critic}"]`)?.focus();
                }
            }));
            // Set for a plan below; run once the card's other actions are in place.
            let syncMapActions = null;
            if (kind === 'plans') {
                // Apply while a member is off the map, Unapply while one is on it: each is there
                // only when it has something to do, also after the other one (or a notice's Undo) ran.
                // Either one opens the row, in the same place, with Share after it.
                let applyPlan = null, unapplyPlan = null, shown = null;
                syncMapActions = () => {
                    // A plan the membership lookup found arrives as a row (cid, title): its designs are
                    // known once its content comes with the card's details (load below), which syncs again.
                    if (!instance.content) return;
                    // A button doing its work stays as it is; it syncs when the work has landed.
                    if (win.BusyControl.isBusy(applyPlan) || win.BusyControl.isBusy(unapplyPlan)) return;
                    const needsApply = !win.PlanWorkspace.appliedMembers(planRow());
                    const standingCount = win.PlanWorkspace.standingMembers(planRow()).length;
                    if (shown === `${needsApply}:${standingCount > 0}`) return;
                    shown = `${needsApply}:${standingCount > 0}`;
                    if (applyPlan) applyPlan.remove();
                    if (unapplyPlan) unapplyPlan.remove();
                    applyPlan = unapplyPlan = null;
                    if (needsApply) {
                        applyPlan = action(win.i18n.t('panel.proposal.actions.apply'), async () => {
                            if (win.BusyControl.isBusy(applyPlan)) return;
                            try {
                                const result = await win.BusyControl.track(applyPlan, () => win.PlanWorkspace.applyFromUi(planRow(), {
                                    returnFocus: applyPlan
                                }));
                                syncMapActions();
                                if (!result.blocked) onFocus(instance);
                            } catch (error) { win.showStyledAlert(error.message); }
                        });
                        applyPlan.className = 'btn click-stack__apply-plan';
                        share.before(applyPlan);
                    }
                    if (standingCount) {
                        // All the plan's designs come off the map in one change, after one question;
                        // the notice names what came off and offers Undo (layer-render.js).
                        unapplyPlan = action(win.i18n.t('panel.proposal.actions.remove'), async () => {
                            const ids = win.PlanWorkspace.standingMembers(planRow()).map(record => String(record.proposalId));
                            const title = instance.content.title || instance.label || '';
                            if (!await win.CbDialog.confirm(win.i18n.t('designMemberships.unapplyPlanConfirm', { count: ids.length, title }), {
                                okText: win.i18n.t('panel.proposal.actions.remove'), cancelText: win.i18n.t('common.cancel') })) return;
                            try { await win.BusyControl.track(unapplyPlan, () => win.unapplyDesignsFromMap(ids, { label: title })); }
                            catch (error) { win.showStyledAlert(error.message); }
                            syncMapActions();
                        });
                        unapplyPlan.className = 'btn click-stack__unapply-plan';
                        share.before(unapplyPlan);
                    }
                };
            }
            const createAgreementFor = (electorate = 'owners') => {
                let trigger;
                trigger = action(electorate === 'investors' ? win.i18n.t('agreement.funding.title') : t('createAgreement'), async () => {
                    try {
                        let selectedPlan;
                        await win.BusyControl.track(trigger, async () => {
                            const data = session ? await session.details(kind, instance) : await inspect(kind, instance, win);
                            selectedPlan = win.NamedPlans.remember({ cid: instance.cid, content: data.content }, data.members.map(member => member.id));
                        });
                        // Created: the stack moves to its Agreements section with the new agreement; closed
                        // without saving: the plan stays as it was.
                        const saved = await win.AgreementDialog.open({ plan: selectedPlan, electorate, preserveContext: true });
                        if (saved?.id) await win.ClickStack.showAgreement(win.AgreementStore.get(saved.id) || saved);
                        else onFocus(instance);
                    } catch (error) { win.showStyledAlert(error.message); }
                });
                return trigger;
            };
            const createAgreement = createAgreementFor();
            createAgreement.className = 'btn click-stack__create-agreement';
            actions.appendChild(createAgreement);
            const createCrowdfunding = createAgreementFor('investors');
            createCrowdfunding.className = 'btn click-stack__create-crowdfunding';
            actions.appendChild(createCrowdfunding);
            // Construction windows of the members: a new plan revision (docs/buildout-timeline.md).
            const editSchedule = (focus = null) => win.BusyControl.track(scheduleButton,
                () => win.PlanDialog.schedule({ cid: instance.cid, content: instance.content }, { focus, members: instance.localDesigns || [] }))
                .catch(error => win.showStyledAlert(error.message));
            const scheduleButton = action(win.i18n.t('planDialog.schedule'), () => editSchedule());
            scheduleButton.className = 'btn click-stack__schedule-plan';
            const collaborate = action(win.i18n.t('sharedPlan.collaborate'), async () => {
                try {
                    await win.BusyControl.track(collaborate, async () => {
                        const data = session ? await session.details(kind, instance) : await inspect(kind, instance, win);
                        const saved = win.NamedPlans.remember({ cid: instance.cid, content: data.content }, data.members.map(member => member.id));
                        await win.PlanDialog.collaborate(saved);
                    });
                } catch (error) { win.showStyledAlert(error.message); }
            });
            collaborate.className = 'btn click-stack__collaborate-plan';
            actions.appendChild(collaborate);
            actions.appendChild(scheduleButton);
            const download = action(win.i18n.t('common.download'), () => win.BusyControl.track(download,
                () => win.PlanFileUI.plan({ cid: instance.cid, content: instance.content }, instance.localDesigns || []))
                .catch(error => win.showStyledAlert(error.message)));
            download.className = 'btn click-stack__download-plan';
            actions.appendChild(download);
            if (syncMapActions) {
                syncMapActions();
                // The applied set changes elsewhere too (a design unapplied in its own card, Undo).
                const unsubscribe = win.LiveParcelFabric?.subscribe?.(() => {
                    if (!host.isConnected) { if (typeof unsubscribe === 'function') unsubscribe(); return; }
                    syncMapActions();
                });
            }
            host.appendChild(actions);
            host.appendChild(analysisPage);
            // The plan's timeline follows its Schedule button in Actions.
            const strip = onActions(node('div', 'click-stack__schedule'));
            // The plan's schedule shows once its content is known: at once for a saved plan, after the
            // details load for one the membership lookup found.
            const renderSchedule = () => {
                strip.replaceChildren();
                strip.hidden = !(instance.content?.schedule && win.PlanDialog?.scheduleStrip);
                if (instance.content?.schedule && win.PlanDialog?.scheduleStrip) {
                    const titles = new Map((instance.localDesigns || []).flatMap(record => {
                        try { return [[win.DesignRecord.cidOf(record), record.title]]; } catch (_) { return []; }
                    }));
                    strip.appendChild(win.PlanDialog.scheduleStrip(instance.content, { titles, onPick: editSchedule }));
                }
            };
            renderSchedule();
            host.appendChild(strip);
            host.appendChild(summary);
            const details = node('div', 'click-stack__membership-details');
            host.appendChild(details);
            // A reader's summary opens Actions once the designs are read: their descriptions and the
            // codes the plan claims (record-about.js); a plan with nothing to say has none.
            let about = null;
            const renderAbout = data => {
                const html = aboutApi(win)?.aboutHtml(aboutApi(win).aboutOf({ designs: data.members.map(member => member.proposal), plan: { cid: instance.cid, content: data.content } }), (key, fallback, params) => {
                    const value = win.i18n.t(key, params);
                    return value && value !== key ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (params && name in params ? String(params[name]) : match));
                }) || '';
                about?.remove(); about = null;
                if (!html) return;
                about = onActions(node('div', 'click-stack__about'));
                about.innerHTML = html;
                actions.before(about);
            };
            const load = async () => {
                details.replaceChildren(node('p', 'click-stack__facts', t('loading')));
                try {
                    const data = session ? await session.details(kind, instance) : await inspect(kind, instance, win);
                    if (!host.isConnected) return;
                    Object.assign(instance, data);
                    if (kind === 'plans') { syncMapActions?.(); renderSchedule(); renderAbout(data); }
                    onFocus(instance);
                    details.replaceChildren();
                    details.appendChild(win.ClickStackRelations.renderGroup({ kind: 'designs', relation: 'includedDesigns', instances: data.members, count: data.members.length }, doc, win));
                } catch (error) {
                    if (!host.isConnected) return;
                    const message = node('p', 'click-stack__facts', t('geometryUnavailable'));
                    message.setAttribute('role', 'status');
                    details.replaceChildren(message, action(t('retry'), load));
                    win.console.warn(`[${new Date().toISOString()}] [DesignMemberships] ${kind} inspection failed`, error);
                }
            };
            load();
        }
        const group = session?.groups[kind];
        if (!group) return;
        if (group.loading) host.appendChild(node('p', 'click-stack__facts', t('loading')));
        if (instance.membershipPlaceholder && !group.loading && !group.error) host.appendChild(node('p', 'click-stack__facts', t('empty')));
        if (group.error) {
            const message = node('p', 'click-stack__facts', t('failed')); message.setAttribute('role', 'status');
            host.append(message, action(t('retry'), () => session.load(kind)));
        } else if (!group.loading && group.nextOffset !== null) host.appendChild(action(t('more'), () => session.load(kind)));
    }

    return { localAgreements, localPlans, createAgreementScope, mountAgreement, updateAgreementGroup, mergeRows, membershipLink, fetchPage, createSession, inspect,
        sharePlan, mountSection };
});
