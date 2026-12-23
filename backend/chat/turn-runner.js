import { ACTIVE_EDITOR_TOOL_ALLOWLIST, AGREEMENT_TOOLS, CHAT_TOOL_ALLOWLIST, injectPlanArgs, OPEN_AGREEMENT_TOOLS, RELAY_TOOLS, restrictHelpTopic, toModelTools } from './tool-catalog.js';
import { agreementFromResult, compactForModel, planFromResult, summarizeStep } from './tool-results.js';
import { contextBlock, SYSTEM_PROMPT } from './system-prompt.js';
import { injectMapArgs, navigationResult, READ_SELECTION_PAGE_BYTES, selectionPage } from './navigation.js';
import { costUsd } from './cost.js';
import { feedbackArgs } from './feedback.js';
import { shrinkHistory } from './history.js';

// Pure orchestration for one chat turn; callers own persistence, transport, and cancellation policy.
const clone = value => structuredClone(value ?? []);
const err = (message, code) => ({ type: 'error', code, message });
const toolBlock = content => Array.isArray(content) ? content.filter(block => block.type === 'tool_use') : [];
const toolResultBlock = (id, content, isError = false) => ({ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });

export async function runTurn({ conversation = {}, text = '', context = {}, callModel, callTool, mcpTools, emit = () => {}, limits = {}, prices = {}, now = Date.now, signal } = {}) {
    const maxSteps = Math.max(1, Number(limits.maxSteps) || 8), messages = clone(conversation.messages || []);
    let plan = conversation.plan || null, planHistory = clone(conversation.planHistory || []);
    let agreement = conversation.agreement || null, agreementHistory = clone(conversation.agreementHistory || []);
    let usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const mapContext = structuredClone(context);
    let totalCost = 0, planChanged = false, agreementChanged = false, modelCalls = 0, usageUncertain = false, outcome;
    const turnMessage = { role: 'user', content: contextBlock({ ...context, instruction: text }, plan, conversation.notes || [], agreement) };
    messages.push(turnMessage);
    const finish = () => ({ messages, plan, planHistory, agreement, agreementHistory, steps, usage, costUsd: totalCost,
        planChanged, agreementChanged, modelCalls, usageUncertain, outcome });
    const steps = [];
    const addUsage = value => { for (const key of Object.keys(usage)) usage[key] += Number(value?.[key]) || 0; totalCost = costUsd(usage, prices); };
    const listed = mcpTools || await callTool.listTools?.() || conversation.mcpTools || [];
    const editorActive = !!context.activeEditor;
    // Once a conversation has turned to agreements it keeps their tools.
    let agreementTools = !!agreement || messages.some(message => toolBlock(message.content).some(block => [OPEN_AGREEMENT_TOOLS, ...AGREEMENT_TOOLS].includes(block.name)));
    const listTools = () => toModelTools(Array.isArray(listed) ? listed : listed.tools || [], { activeEditor: editorActive, agreements: agreementTools });
    let toolList = listTools();
    const modelCall = async closing => {
        for (let step = 0; ;) {
            modelCalls++;
            try {
                const response = await callModel({ system: SYSTEM_PROMPT, tools: toolList, messages, ...(closing ? { toolChoice: { type: 'none' } } : {}) }, { signal });
                addUsage(response.usage);
                return response;
            } catch (error) {
                // An over-long prompt is refused before any charge: drop the oldest detail and ask again.
                step = error.code === 'context-limit' ? shrinkHistory(messages, turnMessage, step) : null;
                if (step === null) throw error;
                modelCalls--;
            }
        }
    };
    let emptyReplies = 0;
    for (let n = 1; n <= maxSteps + 1; n++) {
        if (signal?.aborted) { outcome = err('The turn was cancelled.', 'aborted'); break; }
        let response;
        try { response = await modelCall(n === maxSteps + 1); }
        catch (error) {
            if (error.noModelCall) modelCalls = Math.max(0, modelCalls - 1);
            else usageUncertain = true;
            outcome = err(error.message || 'The model request failed.', error.code || 'model-error'); break;
        }
        if (response.stop_reason === 'refusal') { outcome = err('I can only help with design work in this app.', 'refused'); break; }
        const beforeReply = messages.length;
        const assistant = { role: 'assistant', content: response.content || [] };
        const uses = toolBlock(assistant.content);
        if (!uses.length) {
            const reply = (assistant.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
            if (reply) { messages.push(assistant); outcome = { type: 'reply', text: reply }; break; }
            // The output limit can run out while the model is still reasoning. Ask once more, then say so.
            if (++emptyReplies > 1 || n > maxSteps) { outcome = err('The agent gave no answer.', 'empty-reply'); break; }
            messages.push({ role: 'user', content: 'Your last reply was empty. Answer in 1–3 sentences or make one tool request.' });
            continue;
        }
        messages.push(assistant);
        if (response.stop_reason === 'max_tokens') {
            // A cut-off request can still parse; running it would act on half of its arguments.
            messages.push({ role: 'user', content: uses.map(block => toolResultBlock(block.id, JSON.stringify({ ok: false, code: 'tool-request-cut-off', message: 'The request was cut off before it ended, so it was not run. Send a shorter one.' }), true)) });
            continue;
        }
        if (n > maxSteps) { messages.splice(beforeReply); outcome = err('I reached the step limit. Please ask me to continue.', 'step_limit'); break; }
        if (uses.length > 1) {
            messages.push({ role: 'user', content: uses.map(block => toolResultBlock(block.id, JSON.stringify({ ok: false, code: 'parallel-tools-not-supported', message: 'Please make one tool request at a time.' }), true)) });
            continue;
        }
        const use = uses[0], name = use.name, input = use.input || {};
        const turnTools = editorActive ? ACTIVE_EDITOR_TOOL_ALLOWLIST : [...CHAT_TOOL_ALLOWLIST, ...RELAY_TOOLS.map(tool => tool.name)];
        if (!turnTools.includes(name)) {
            const code = editorActive ? 'editor-active' : 'tool-not-available';
            const message = editorActive
                ? 'The map editor is open. Finish or cancel editing before changing the plan or map from chat.'
                : 'That tool is not available in chat.';
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify({ ok: false, code, message }), true)] });
            continue;
        }
        if (name === 'ask_person') {
            const question = String(input.question || '').slice(0, 1000), options = (Array.isArray(input.options) ? input.options : []).slice(0, 8).map(o => ({ label: String(o.label || '').slice(0, 160), ...(o.ref ? { ref: String(o.ref).slice(0, 300) } : {}) }));
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify({ ok: true, question, options }))] });
            const reply = { ok: true, question, options };
            steps.push({ n, tool: name, ok: true, ms: 0 });
            emit('step', { n, tool: name, summary: summarizeStep(name, input, reply), ok: true });
            outcome = { type: 'question', question, options }; break;
        }
        if (name === 'read_selection') {
            // The selection the relay holds for this turn, a page from the given offset.
            const selection = mapContext.selection || {};
            const reply = { ok: true, parcelSourceId: selection.parcelSourceId || mapContext.parcelSourceId || null,
                ...selectionPage(selection.parcelIds, input.offset, READ_SELECTION_PAGE_BYTES) };
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify(reply))] });
            steps.push({ n, tool: name, ok: true, ms: 0 });
            emit('step', { n, tool: name, summary: summarizeStep(name, input, reply), ok: true });
            continue;
        }
        if (name === OPEN_AGREEMENT_TOOLS) {
            agreementTools = true; toolList = listTools();
            const reply = { ok: true, tools: AGREEMENT_TOOLS };
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify(reply))] });
            steps.push({ n, tool: name, ok: true, ms: 0 });
            emit('step', { n, tool: name, summary: summarizeStep(name, input, reply), ok: true });
            continue;
        }
        if (name === 'undo_last_change') {
            const hadPrior = planHistory.length > 0, prior = planHistory.pop();
            if (hadPrior) { plan = prior?.draftRef ? { draftRef: prior.draftRef, cid: prior.cid } : null; planChanged = true; }
            const reply = hadPrior ? { ok: true, plan: plan ? { cid: plan.cid } : null, message: 'The last plan change was undone.' } : { ok: false, code: 'nothing-to-undo', message: 'There is no plan change to undo.' };
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify(reply), !hadPrior)] });
            steps.push({ n, tool: name, ok: hadPrior, ...(hadPrior ? {} : { code: 'nothing-to-undo' }), ms: 0 });
            emit('step', { n, tool: name, summary: summarizeStep(name, input, reply), ok: hadPrior, ...(!hadPrior ? { code: 'nothing-to-undo' } : {}) });
            continue;
        }
        if (name === 'undo_last_agreement_change') {
            const hadPrior = agreementHistory.length > 0, prior = agreementHistory.pop();
            if (hadPrior) { agreement = prior?.draftRef ? prior : null; agreementChanged = true; }
            const reply = hadPrior
                ? { ok: true, agreement: agreement ? { title: agreement.summary?.title || null } : null, message: 'The last private agreement change was undone.' }
                : { ok: false, code: 'nothing-to-undo', message: 'There is no private agreement change to undo.' };
            messages.push({ role: 'user', content: [toolResultBlock(use.id, JSON.stringify(reply), !hadPrior)] });
            steps.push({ n, tool: name, ok: hadPrior, ...(!hadPrior ? { code: 'nothing-to-undo' } : {}) , ms: 0 });
            emit('step', { n, tool: name, summary: summarizeStep(name, input, reply), ok: hadPrior, ...(!hadPrior ? { code: 'nothing-to-undo' } : {}) });
            continue;
        }
        let result, args;
        const toolStarted = now();
        try {
            args = name === 'ugt_help' ? restrictHelpTopic(input) : input;
            args = injectMapArgs(name, injectPlanArgs(name, args, plan, agreement), mapContext);
            if (name === 'ugt_submit_feedback') args = feedbackArgs(args, conversation, text);
            result = await callTool(name, args, { signal });
        } catch (error) { result = { isError: true, structuredContent: { ok: false, code: error.code || 'tool-error', message: error.message } }; }
        const wasAborted = signal?.aborted;
        const compact = compactForModel(name, result, { selected: !!mapContext.selection?.designCid }), parsed = (() => { try { return JSON.parse(compact); } catch { return {}; } })();
        const ok = !result?.isError && parsed.ok !== false;
        const navigation = ok ? navigationResult(name, result) : null;
        if (navigation) {
            if (navigation.name === 'view') {
                if (mapContext.mapContext && navigation.data.view.at !== mapContext.view?.at) {
                    mapContext.mapContext.visibleParcels = [];
                    mapContext.mapContext.visibleParcelsTruncated = true;
                }
                mapContext.view = navigation.data.view;
                if (typeof navigation.data.parcelIdsVisible === 'boolean' && mapContext.mapContext)
                    mapContext.mapContext.display = { ...mapContext.mapContext.display, parcelIds: navigation.data.parcelIdsVisible };
                if (typeof navigation.data.roadTracksVisible === 'boolean' && mapContext.mapContext)
                    mapContext.mapContext.display = { ...mapContext.mapContext.display, roadTracks: navigation.data.roadTracksVisible };
            }
            else mapContext.selection = { ...mapContext.selection, ...navigation.data.selection };
            emit(navigation.name, navigation.data);
        }
        const nextPlan = ok ? planFromResult(name, result) : null;
        if (nextPlan && nextPlan.cid && nextPlan.cid !== plan?.cid) {
            planHistory.push(plan ? { ...plan, turn: conversation.turns || 0 } : { draftRef: null, cid: null, turn: conversation.turns || 0 });
            planHistory = planHistory.slice(-25); plan = nextPlan; planChanged = true;
        }
        const nextAgreement = ok ? agreementFromResult(name, result) : null;
        if (nextAgreement) {
            const sameRevision = nextAgreement.cid === agreement?.cid;
            if (!sameRevision) {
                agreementHistory.push(agreement ? { ...agreement, turn: conversation.turns || 0 } : null);
                agreementHistory = agreementHistory.slice(-25);
                agreementChanged = true;
            }
            agreement = nextAgreement;
        }
        const ms = Math.max(0, now() - toolStarted);
        steps.push({ n, tool: name, ok, ...(ok ? {} : { code: parsed.code || 'tool-error' }), ms });
        emit('step', { n, tool: name, summary: summarizeStep(name, args, result), ok, ...(!ok ? { code: parsed.code || 'tool-error' } : {}) });
        const image = ok ? result?.content?.find?.(block => block.type === 'image') : null;
        messages.push({ role: 'user', content: [toolResultBlock(use.id, image
            ? [{ type: 'text', text: compact }, { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } }] : compact, !ok)] });
        if (wasAborted) { outcome = err('The turn was cancelled.', 'aborted'); break; }
    }
    if (!outcome) outcome = err('The turn could not be completed.', 'turn-incomplete');
    return finish();
}
