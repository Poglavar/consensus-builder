(function (win, doc) {
    'use strict';
    // Loaded on the chat sheet's first open; the transcript outlives other sheets closing it.
    const transcript = win.__chatTranscript, context = win.__chatContext, persona = win.__chatPersona;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    // Hippodamus's face: the mood shown on the sheet (data-hippodamus-mood), the last turn's reaction
    // until its animation ends, and the pointer his eyes follow.
    let moodHost = null, reaction = null, portraitSource = null, faceCount = 0, gazePoint = null, gazeFrame = 0;
    const t = (key, values) => win.i18n?.t?.(key, values) || key;
    let host, scroller, greetingText, tipsTitle, tipList, tipButtons = [], tipKeys = '', messages, status, agreementStatus, agreementLink, total, input, sendButton, stopButton, turnRequest = null, undoButton, newButton, conversationCopyButton, state = transcript.initial(), lastSynced = null, turnBaseRow = null, turnBaseCaptured = false, resetAfterTurn = false, operation = false;
    const records = () => win.proposalStorage?.getAllProposals?.() || win.proposals || win.currentProposals || [];
    const currentCity = () => win.CityConfigManager?.getCurrentCityId?.() || win.currentCityId || win.currentCity;
    const activeEditor = () => {
        const kind = win.OnMapEditor?.getOwner?.();
        return kind === 'parcel-layout' ? win.getParcelLayoutEditorContext?.() || { kind } : kind ? { kind } : null;
    };
    let turnHasEditor = false;
    const editorBlocksChanges = () => turnHasEditor || !!activeEditor();
    function clearConversationState() {
        lastSynced = null; turnBaseRow = null; turnBaseCaptured = false;
        dispatch({ type: 'reset' });
    }
    function dispatch(action) { state = transcript.reduce(state, action); render(); }
    function formatCost(value) { return win.CbFormat?.formatMoney?.(+value || 0, 'USD', { minFractionDigits: 4, maxFractionDigits: 4 }) || `$${(+value || 0).toFixed(4)}`; }
    function node(tag, cls, text) { const el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; }
    function currentAppliedRow(view) {
        const all = records();
        const row = context.currentPlanRow({ records: all, lastSynced, view, title: t('chat.planTitle'),
            cidOf: record => win.DesignRecord.cidOf(record), isApplied: record => win.isApplied?.(record) ?? record.applied === true,
            compose: (...args) => win.PlanComposition.create(...args) });
        if (!row) return null;
        const applied = new Map();
        all.forEach(record => { try { if (win.isApplied?.(record) ?? record.applied === true) applied.set(win.DesignRecord.cidOf(record), record); } catch (_) { /* ignore incomplete local records */ } });
        return { ...row, memberIds: row.designs.map((member, index) => {
            const record = applied.get(member.cid);
            if (record?.proposalId != null) return String(record.proposalId);
            const oldIndex = lastSynced?.designs?.findIndex(item => item.cid === member.cid) ?? -1;
            return oldIndex >= 0 ? lastSynced.memberIds?.[oldIndex] || `shared-plan-${member.cid}` : row.memberIds?.[index] || `shared-plan-${member.cid}`;
        }) };
    }
    function appliedMembersMatch(row) {
        const current = currentAppliedRow(win.MapShare?.capture?.(win));
        const wanted = (row?.content?.designCids || []).map(String).sort();
        const actual = (current?.content?.designCids || []).map(String).sort();
        return wanted.length === actual.length && wanted.every((cid, index) => cid === actual[index]);
    }
    function actionButton(key, cls, action) {
        const button = node('button', cls, t(key)); button.type = 'button';
        button.addEventListener('click', () => win.BusyControl.track(button, action).catch(showError)); return button;
    }
    function copyButton(key, readText) {
        const button = node('button', 'btn btn-quiet btn-sm chat-copy-button'); button.type = 'button';
        button.setAttribute('aria-label', t(key)); button.title = t(key);
        const icon = node('i', 'fas fa-copy'); icon.setAttribute('aria-hidden', 'true'); button.append(icon);
        button.addEventListener('click', () => win.BusyControl.track(button, async () => {
            const copied = await win.copyTextWithFeedback?.(readText());
            status.textContent = copied ? '' : t('chat.copyFailed');
        }).catch(() => { status.textContent = t('chat.copyFailed'); }));
        return button;
    }
    function serializeConversation() {
        return transcript.serializeConversation(state, { you: t('chat.roles.you'), agent: t('chat.roles.agent'), options: t('chat.optionsLabel') });
    }
    function buildContext(forceArtifact = false) {
        const city = currentCity();
        const stack = win.ClickStack?.current?.();
        const instance = stack && win.__clickStackModel?.selectedInstance?.(stack, stack.selectedKind);
        const selected = win.selectedProposal || instance?.proposal || instance?.record || instance?.localRecord
            || (instance?.id ? win.proposalStorage?.getProposal?.(instance.id) : null);
        const parcelSourceId = win.DesignSync?.parcelSourceIdOf?.(city);
        const view = win.MapShare?.capture?.(win);
        const row = currentAppliedRow(view);
        if (state.pending) { turnBaseRow = row; turnBaseCaptured = true; }
        const applied = records().filter(record => { try { return win.isApplied(record); } catch (_) { return false; } });
        const build = context.buildContext({ city, parcelSourceId, title: t('chat.planTitle'),
            view, records: records(), lastSynced, selected,
            selectedBuildingIndex: selected?.selectedBuildingIndex ?? selected?.buildingIndex ?? selected?.properties?.buildingIndex,
            cidOf: record => win.DesignRecord.cidOf(record), isApplied: record => win.isApplied?.(record) ?? record.applied === true,
            compose: (...args) => win.PlanComposition.create(...args), artifactOf: row => win.SharedPlanSession.artifactOf(row),
            stack, stackModel: win.__clickStackModel, selectedParcels: win.multiParcelSelection?.selectedParcels || win.selectedParcelIds });
        if (forceArtifact) {
            const row = context.currentPlanRow({ records: applied, lastSynced, view, title: t('chat.planTitle'),
                cidOf: record => win.DesignRecord.cidOf(record), isApplied: record => win.isApplied?.(record) ?? record.applied === true,
                compose: (...args) => win.PlanComposition.create(...args) });
            if (row) { build.planCid = row.cid; build.planArtifact = { ...win.SharedPlanSession.artifactOf(row), cid: row.cid }; }
        }
        build.selection = { ...build.selection, ...win.ChatNavigation?.capture?.() };
        const mapContext = win.ChatNavigation?.mapContext?.();
        if (mapContext) {
            build.mapContext = mapContext;
            if (mapContext.parcelSourceId) build.parcelSourceId = mapContext.parcelSourceId;
        }
        const editor = activeEditor();
        if (editor) build.activeEditor = editor;
        return build;
    }
    // The suggestions under his greeting; rebuilt only when the moment calls for another set. Choosing
    // one fills the composer without sending it.
    function showSuggestions(keys) {
        if (keys.join() === tipKeys) return;
        tipKeys = keys.join();
        const hadFocus = tipButtons.includes(doc.activeElement);
        tipButtons = keys.map(key => {
            const button = node('button', 'btn btn-quiet chat-tip', t(key)); button.type = 'button'; button.dataset.chatTipKey = key;
            button.addEventListener('click', () => {
                input.value = t(key);
                input.focus();
                input.setSelectionRange(input.value.length, input.value.length);
            });
            return button;
        });
        tipList.replaceChildren(...tipButtons);
        if (hadFocus) tipButtons[0]?.focus({ preventScroll: true });
    }
    function mount(root) {
        if (!root) return;
        if (host === root) { render(); return; }
        host = root; root.replaceChildren();
        moodHost = root.closest('.chat-sheet') || root;
        moodHost.addEventListener('animationend', event => {
            if (event.animationName !== 'hippodamus-react-show' || !reaction) return;
            reaction = null; showMood();
        });
        // Hippodamus opens the conversation: his portrait, his question and what to ask him, at the
        // top of the scrolling transcript so it stays reachable above the messages.
        const greeting = node('section', 'chat-greeting');
        const portrait = node('span', 'chat-greeting__portrait cb-avatar-hippodamus'); portrait.setAttribute('aria-hidden', 'true');
        const bubble = node('div', 'chat-greeting__bubble');
        greetingText = node('p', 'chat-greeting__question', t('chat.greeting'));
        tipsTitle = node('p', 'chat-greeting__kicker', t('chat.tips.title')); tipsTitle.id = 'chat-tips-title';
        tipList = node('div', 'chat-tips'); tipList.setAttribute('role', 'group'); tipList.setAttribute('aria-labelledby', tipsTitle.id);
        tipButtons = []; tipKeys = '';
        bubble.append(greetingText, tipsTitle, tipList); greeting.append(portrait, bubble);
        livenPortrait(portrait, 'chat-greeting__face').catch(error => win.console?.warn(`[${new Date().toISOString()}] [chat] Hippodamus stays a still portrait:`, error));
        scroller = node('div', 'chat-transcript');
        messages = node('div', 'chat-log'); messages.setAttribute('role', 'log'); messages.setAttribute('aria-live', 'polite'); messages.setAttribute('aria-label', t('chat.title'));
        status = node('div', 'chat-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
        agreementStatus = node('p', 'chat-agreement-status'); agreementStatus.setAttribute('role', 'status'); agreementStatus.setAttribute('aria-live', 'polite');
        agreementLink = node('a', 'btn btn-quiet btn-sm chat-agreement-link', t('chat.reviewAgreement')); agreementLink.target = '_blank'; agreementLink.rel = 'noopener noreferrer'; agreementLink.hidden = true;
        total = node('p', 'chat-cost');
        const controls = node('div', 'chat-controls');
        undoButton = actionButton('chat.undo', 'btn btn-quiet btn-sm', undo);
        conversationCopyButton = copyButton('chat.copyConversation', serializeConversation);
        newButton = actionButton('chat.newConversation', 'btn btn-quiet btn-sm', reset); controls.append(undoButton, conversationCopyButton, newButton);
        const composer = node('div', 'chat-composer'); input = node('textarea', 'chat-input'); input.rows = 2; input.enterKeyHint = 'send'; input.placeholder = t('chat.placeholder'); input.setAttribute('aria-label', t('chat.placeholder'));
        sendButton = actionButton('chat.send', 'btn btn-primary btn-sm', () => send(input.value));
        input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); win.BusyControl.track(sendButton, () => send(input.value)).catch(showError); } });
        stopButton = node('button', 'btn btn-quiet btn-sm chat-stop-button'); stopButton.type = 'button'; stopButton.hidden = true;
        stopButton.setAttribute('aria-label', t('chat.stop')); stopButton.title = t('chat.stop');
        const stopIcon = node('i', 'fas fa-stop'); stopIcon.setAttribute('aria-hidden', 'true'); stopButton.append(stopIcon);
        stopButton.addEventListener('click', () => win.BusyControl.track(stopButton, stop).catch(showError));
        composer.append(input, stopButton, sendButton); scroller.append(greeting, messages);
        root.append(scroller, status, agreementStatus, agreementLink, total, composer, controls);
        const saved = win.ChatClient.conversation(); if (saved) dispatch({ type: 'conversation', conversation: saved }); else render();
    }
    // The greeting's portrait is the artwork inlined, so chat-panel.css can move his eyes, brows and
    // mouth; with reduced motion it stays the still image. Each copy gets its own clip id, as ids must
    // be unique in the page.
    async function livenPortrait(target, cls) {
        if (win.__reducedMotion) return;
        portraitSource ||= win.fetch(new URL('assets/avatars/hippodamus.svg', doc.baseURI)).then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status} for the portrait`);
            return response.text();
        });
        const text = (await portraitSource).replaceAll('hippodamus-disc', `hippodamus-disc-${++faceCount}`);
        const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
        if (svg.localName !== 'svg') throw new Error('The portrait is not an SVG document.');
        svg.setAttribute('focusable', 'false'); svg.classList.add('hippodamus-live', cls);
        target.replaceChildren(doc.importNode(svg, true)); target.classList.add('is-animated');
        if (faceCount === 1) doc.addEventListener('pointermove', followPointer, { passive: true });
    }
    function followPointer(event) {
        gazePoint = { x: event.clientX, y: event.clientY };
        if (!gazeFrame) gazeFrame = win.requestAnimationFrame(lookAtPointer);
    }
    // Once a frame at most, and only while the sheet is open: turn each live face's pupils toward the pointer.
    function lookAtPointer() {
        gazeFrame = 0;
        if (!moodHost || moodHost.hidden) return;
        moodHost.querySelectorAll('.hippodamus-live').forEach(face => {
            const box = face.getBoundingClientRect(); if (!box.width) return;
            const look = persona.gaze({ x: box.left + box.width / 2, y: box.top + box.height * 0.42 }, gazePoint);
            face.style.setProperty('--hippodamus-look-x', look.x.toFixed(2));
            face.style.setProperty('--hippodamus-look-y', look.y.toFixed(2));
        });
    }
    function showMood() {
        if (moodHost) moodHost.dataset.hippodamusMood = persona.mood({ pending: !!state.pending || operation, reaction });
    }
    // While a turn runs, the pending reply shows him sketching a street grid instead of a "Working…" line.
    function workingSketch() {
        const sketch = node('p', 'chat-working');
        const svg = doc.createElementNS(SVG_NS, 'svg'); svg.setAttribute('class', 'chat-working__sketch');
        svg.setAttribute('viewBox', '0 0 48 32'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
        const block = doc.createElementNS(SVG_NS, 'rect'); block.setAttribute('class', 'chat-working__block');
        [['x', 13], ['y', 10], ['width', 10], ['height', 12]].forEach(([name, value]) => block.setAttribute(name, value));
        svg.append(block);
        ['M2 9H46', 'M2 23H46', 'M12 2V30', 'M24 2V30', 'M36 2V30'].forEach(d => {
            const street = doc.createElementNS(SVG_NS, 'path'); street.setAttribute('class', 'chat-working__street');
            street.setAttribute('d', d); street.setAttribute('pathLength', '1'); svg.append(street);
        });
        sketch.append(svg, node('span', 'chat-working__label', t('chat.working')));
        return sketch;
    }
    function showError(error) { reaction = 'frown'; dispatch({ type: 'turn:failed', code: error?.code || 'stream_error', status: error?.status }); }
    async function send(text) {
        const value = String(text || '').trim(); if (!value || operation) return;
        turnHasEditor = !!activeEditor();
        reaction = null; operation = true; render();
        input.value = ''; input.disabled = true;
        try {
            if (state.conversation && state.conversation.city !== currentCity()) clearConversationState();
            let conv = state.conversation || win.ChatClient.conversation();
            const startConversation = async () => {
                conv = await win.ChatClient.start(win.i18n?.getLanguage?.() || win.i18n?.language || 'en', currentCity());
                dispatch({ type: 'conversation', conversation: conv });
            };
            if (!conv) await startConversation();
            dispatch({ type: 'turn:start', text: value }); let planEvent = null, navigation = Promise.resolve(), navigationError = null;
            const turnKey = win.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
            const sendTurn = includeArtifact => {
                turnRequest = { id: conv.id, controller: new AbortController() };
                return win.ChatClient.turn(conv.id, { text: value,
                    language: win.i18n?.getLanguage?.() || 'en', turnKey, context: buildContext(includeArtifact) },
                    { signal: turnRequest.controller.signal, onEvent(event) {
                        if (['plan', 'view', 'selection'].includes(event.name) && editorBlocksChanges()) return;
                        if (event.name === 'plan') planEvent = event;
                        if (['view', 'selection'].includes(event.name)) navigation = navigation.then(async () => {
                            if (!navigationError && !editorBlocksChanges()) await win.ChatNavigation.apply(event);
                        }).catch(error => { navigationError = error; });
                        dispatch({ type: 'event', event });
                    } });
            };
            try { await sendTurn(false); }
            catch (error) {
                if (error.status === 409 && error.code === 'conversation_city_mismatch') {
                    // A rejected city context has made no model call. Start here and retry this
                    // message once; syncing the rejected conversation would resurrect its old map.
                    clearConversationState();
                    await startConversation();
                    dispatch({ type: 'turn:start', text: value });
                    await sendTurn(false);
                } else {
                    if (error.status !== 409 || !['plan_artifact_required', 'plan_reference_expired'].includes(error.code)) throw error;
                    await sendTurn(true);
                }
            }
            await navigation;
            if (navigationError) throw Object.assign(new Error('The map command could not be completed.'), { code: 'map_command_failed', cause: navigationError });
            if (planEvent) await applyPlan(planEvent);
        } catch (error) {
            const mapCommandFailed = error?.code === 'map_command_failed';
            if (error?.code !== 'conversation_city_mismatch' && state.conversation?.city === currentCity() && win.ChatClient.sync) {
                try {
                    const synced = await win.ChatClient.sync(state.conversation.id);
                    if (synced.city !== currentCity()) throw new Error('The conversation belongs to another city.');
                    dispatch({ type: 'conversation:sync', conversation: synced });
                    if (!editorBlocksChanges() && !mapCommandFailed && turnBaseCaptured && appliedMembersMatch(turnBaseRow) && synced.plan?.cid !== lastSynced?.cid) {
                        await applyPlan(synced.plan ? { draftRef: synced.plan.draftRef, cid: synced.plan.cid } : { draftRef: null, cid: null });
                    }
                } catch (_) { /* retain the stream error */ }
            }
            showError(error);
        }
        finally {
            operation = false; turnRequest = null; dispatch({ type: 'turn:end' });
            turnHasEditor = false;
            turnBaseRow = null; turnBaseCaptured = false;
            if (resetAfterTurn) { resetAfterTurn = false; await reset({ locked: true }); }
            else if (host?.closest('.map-sheet') && !host.closest('.map-sheet').hidden) input.focus({ preventScroll: true });
        }
    }
    // The server ends the turn and its stream, so a change it had already made still reaches the map. A
    // turn it does not know (the request has not arrived, or the server restarted) is dropped here.
    async function stop() {
        const request = turnRequest; if (!request) return;
        const result = await win.ChatClient.stop(request.id).catch(() => null);
        if (!result?.stopped) request.controller.abort(Object.assign(new Error('Stopped.'), { code: 'aborted' }));
    }
    async function applyPlan(event, kind = 'edit') {
        if (editorBlocksChanges()) return;
        try {
            const previous = turnBaseRow || lastSynced;
            if (!event.draftRef) {
                if (event.cid) throw Object.assign(new Error('A plan revision is missing its private reference.'), { code: 'invalid-plan-reference' });
                await clearAppliedPlan(previous);
                reaction = 'smile';
                dispatch({ type: kind === 'undo' ? 'undo:done' : 'plan:applied', kind, plan: { ...event, cid: null } });
                win.showEphemeralMessage?.(t('chat.planApplied'), 5000, 'success');
                return;
            }
            const draftPage = new URL('/designs', win.location.origin); draftPage.searchParams.set('draft', event.draftRef);
            const loaded = await win.DraftLink.load(draftPage.href);
            if (editorBlocksChanges()) return;
            const artifact = context.artifactFromDraft(loaded, { cidOf: content => win.Cid.cidOfObject(content), cid: event.cid });
            const next = context.nextRowFromDraft(artifact, previous, { rowOf: (value, ids) => win.SharedPlanSession.rowOf(value, ids) });
            if (event.cid && next.cid !== event.cid) throw Object.assign(new Error('The private plan revision does not match its identifier.'), { code: 'plan-cid-mismatch' });
            const lastChange = context.lastChangeOf(previous, next, event.changes, kind);
            await win.PlanDialog.syncSharedPlanOnMap(next, previous || { designs: [], memberIds: [] }, { lastChange, present: false, notice: null });
            lastSynced = next;
            reaction = 'smile';
            dispatch({ type: kind === 'undo' ? 'undo:done' : 'plan:applied', kind, plan: { ...event, cid: next.cid } });
            win.showEphemeralMessage?.(t('chat.planApplied'), 5000, 'success');
        } catch (error) { dispatch({ type: 'plan:failed', kind, plan: event, error: error?.code || 'plan_failed' }); throw error; }
    }
    async function clearAppliedPlan(previous) {
        if (previous) {
            const opened = await win.handleSharedDesignRoute([], { draftRows: new Map(), enter3D: false, openDetails: false,
                summary: false, frame: false, replaceAppliedIds: (previous.memberIds || []).map(String), retainedProposalIds: [], sharedPlanSessionRemote: true });
            if (opened.failed.length || opened.blocked) throw new Error('The initial plan change could not be removed from this map.');
        }
        lastSynced = null;
    }
    async function undo() {
        if (activeEditor() || !state.lastPlan?.applied || !state.conversation || operation) return;
        operation = true; render();
        try {
            const result = await win.ChatClient.undo(state.conversation.id);
            await applyPlan({ draftRef: result.draftRef, cid: result.cid, changes: result.changes || [] }, 'undo');
        } finally {
            turnHasEditor = false;
            operation = false;
            if (resetAfterTurn) { resetAfterTurn = false; await reset(); }
            else render();
        }
    }
    async function reset({ locked = false } = {}) {
        if (operation && !locked) return;
        const ownLock = !operation; if (ownLock) { operation = true; render(); }
        try {
            if (state.conversation) await win.ChatClient.end(state.conversation.id);
            clearConversationState(); if (input) input.value = '';
        } finally { if (ownLock) { operation = false; render(); } }
    }
    function highlight(ref) {
        if (activeEditor()) return;
        const parsed = context.parseRef(ref); if (!parsed) return;
        const record = win.DesignSync.localCopyOf(parsed.designCid);
        if (!record) return;
        const buildings = record.content?.geometry?.buildings || record.geometry?.buildings || [];
        const features = parsed.buildingIndex == null
            ? win.ClickStackHits?.featuresFor?.('designs', { id: record.proposalId }) || []
            : [buildings[parsed.buildingIndex]].filter(Boolean).map(building => building.type === 'Feature' ? building : ({ type: 'Feature', geometry: building.geometry, properties: building.properties || {} }));
        win.highlightFeaturesForInspection?.(features, { className: 'chat-ref-highlight' });
        win.focusThreeModeOnProposals?.([record.proposalId]);
    }
    const expandedSteps = new Set();
    function render() {
        if (!messages) return;
        const focused = messages.contains(doc.activeElement) ? doc.activeElement?.dataset?.chatOptionKey : null;
        messages.querySelectorAll('details.chat-steps[open]').forEach(details => expandedSteps.add(details.dataset.chatMessageId));
        messages.replaceChildren();
        state.messages.forEach(message => {
            const article = node('article', `chat-message chat-message--${message.role}`);
            const author = node('strong', 'chat-message__author');
            if (message.role === 'agent') { const avatar = node('i', 'cb-avatar-hippodamus'); avatar.setAttribute('aria-hidden', 'true'); author.append(avatar); }
            author.append(t(message.role === 'user' ? 'chat.roles.you' : 'chat.roles.agent'));
            article.append(author);
            if (message.text || message.errorKey) article.append(node('p', '', message.text || t(message.errorKey)));
            if (message.pending) article.append(workingSketch());
            if (state.conversation?.debugCosts === true && message.steps?.length) {
                const details = node('details', 'chat-steps'), key = String(message.id), summary = node('summary', '', t('chat.steps.other', { count: message.steps.length })), list = node('ol');
                details.dataset.chatMessageId = key; details.open = expandedSteps.has(key);
                details.addEventListener('toggle', () => { if (details.open) expandedSteps.add(key); else expandedSteps.delete(key); });
                message.steps.forEach(step => list.append(node('li', '', step.tool || step.name || t('chat.stepFailed')))); details.append(summary, list); article.append(details);
            }
            if (message.options?.length) { const options = node('div', 'chat-options'); message.options.forEach((option, index) => { const chip = node('button', 'btn btn-sm chat-option', option.label); chip.type = 'button'; chip.dataset.chatOptionKey = `${message.id}:${index}`; chip.addEventListener('focus', () => highlight(option.ref)); chip.addEventListener('mouseenter', () => highlight(option.ref)); chip.addEventListener('blur', () => win.highlightFeaturesForInspection?.([])); chip.addEventListener('mouseleave', () => win.highlightFeaturesForInspection?.([])); chip.addEventListener('click', () => win.BusyControl.track(sendButton, () => send(option.label)).catch(showError)); options.append(chip); }); article.append(options); }
            if (message.role === 'agent' && message.text?.trim()) article.append(copyButton('chat.copyReply', () => message.text));
            messages.append(article);
        });
        // An empty conversation shows the greeting from its question down; otherwise the latest message.
        scroller.scrollTop = state.messages.length ? scroller.scrollHeight : 0;
        const moment = { toolOpen: !!activeEditor(), toolTitle: win.OnMapEditor?.getTitle?.(),
            parcelCount: win.ChatNavigation?.capture?.()?.parcelIds?.length || 0 };
        const opening = persona.greeting(moment);
        greetingText.textContent = t(opening.key, opening.params);
        showSuggestions(persona.suggestions(moment));
        showMood();
        if (focused) [...messages.querySelectorAll('.chat-option')].find(button => button.dataset.chatOptionKey === focused)?.focus({ preventScroll: true });
        // While a turn runs, the pending reply's sketch says so (its label is read out from the log).
        // An error the turn itself reported stands in the conversation.
        status.textContent = state.pending || state.messages.at(-1)?.errorKey ? '' : state.error ? t(state.error.key || transcript.errorKey(state.error.code, state.error.status)) : '';
        total.hidden = state.conversation?.debugCosts !== true || !state.totals.turns;
        total.textContent = !total.hidden ? t('chat.sessionTotal', { cost: formatCost(state.totals.spentUsd) }) : '';
        conversationCopyButton.disabled = !serializeConversation();
        stopButton.hidden = !state.pending;
        input.disabled = !!state.pending || operation; sendButton.disabled = !!state.pending || operation;
        tipButtons.forEach(button => { button.disabled = !!state.pending || operation; });
        undoButton.disabled = !!activeEditor() || !state.lastPlan?.applied || !!state.pending || operation; newButton.disabled = !!state.pending || operation;
        const agreement = state.conversation?.agreement;
        let preview = null;
        try {
            if (agreement?.previewUrl) {
                const url = new URL(agreement.previewUrl, win.location.href);
                if (url.pathname === '/designs' && url.searchParams.get('draft') === agreement.draftRef && !url.username && !url.password
                    && (url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
                    const backend = win.getBackendBase?.();
                    if (backend) url.searchParams.set('backend', backend);
                    if (!url.searchParams.has('city')) {
                        const city = win.CityConfigManager?.getCurrentCityId?.() || win.currentCityId || win.currentCity;
                        if (city) url.searchParams.set('city', city);
                    }
                    preview = url.href;
                }
            }
        } catch (_) { /* an invalid private preview link is not offered */ }
        agreementLink.hidden = !preview;
        if (preview) agreementLink.href = preview; else agreementLink.removeAttribute('href');
        let staleAgreement = false;
        if (agreement) {
            const liveRow = currentAppliedRow(win.MapShare?.capture?.(win));
            staleAgreement = agreement.planCid !== (liveRow?.cid || null);
        }
        agreementStatus.textContent = agreement && staleAgreement ? t('chat.agreementStale') : '';
    }
    win.addEventListener('cityChanged', () => { if (operation) resetAfterTurn = true; else reset().catch(showError); });
    win.addEventListener('planschange', render);
    doc.addEventListener('multi-parcel-selection-change', render);
    doc.addEventListener('on-map-editor-preview-change', () => {
        if (operation && activeEditor()) turnHasEditor = true;
        render();
    });
    doc.addEventListener('proposalCreated', render);
    win.addEventListener('i18n:translationsLoaded', () => {
        if (!host) return;
        tipsTitle.textContent = t('chat.tips.title');
        tipButtons.forEach(button => { button.textContent = t(button.dataset.chatTipKey); });
        input.placeholder = t('chat.placeholder'); input.setAttribute('aria-label', t('chat.placeholder'));
        sendButton.textContent = t('chat.send'); stopButton.setAttribute('aria-label', t('chat.stop')); stopButton.title = t('chat.stop'); undoButton.textContent = t('chat.undo'); newButton.textContent = t('chat.newConversation'); agreementLink.textContent = t('chat.reviewAgreement');
        conversationCopyButton.setAttribute('aria-label', t('chat.copyConversation')); conversationCopyButton.title = t('chat.copyConversation');
        messages.setAttribute('aria-label', t('chat.title')); render();
    });
    win.ChatPanel = Object.freeze({ mount, open: mount, send, undo, reset, state: () => state });
})(window, document);
