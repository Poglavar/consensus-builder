// This module translates the MCP catalogue to the narrow tool contract exposed to the chat model.
export const CHAT_TOOL_ALLOWLIST = Object.freeze([
    'ugt_chat_cost', 'ugt_map_view', 'ugt_select_parcels', 'ugt_find_place', 'ugt_parcel_context', 'ugt_planning_areas', 'ugt_list_designs', 'ugt_get_design', 'ugt_list_sources', 'ugt_explain', 'ugt_help',
    'ugt_draft_road', 'ugt_draft_building', 'ugt_draft_track', 'ugt_draft_station', 'ugt_draft_space', 'ugt_draft_parcel_layout', 'ugt_draft_urban_rule',
    'ugt_modify_design', 'ugt_inspect_design', 'ugt_edit_design', 'ugt_compare', 'ugt_draft_plan', 'ugt_get_plan',
    'ugt_validate_plan', 'ugt_inspect_plan', 'ugt_edit_plan', 'ugt_render_preview',
    'ugt_draft_agreement', 'ugt_inspect_agreement', 'ugt_edit_agreement', 'ugt_submit_feedback'
]);
// An open map editor is an unsaved workspace. Chat remains useful for answers, but may not
// navigate, select, edit, undo or otherwise change the map until the editor is finished.
export const ACTIVE_EDITOR_TOOL_ALLOWLIST = Object.freeze(['ugt_chat_cost', 'ugt_list_sources', 'ugt_help', 'ask_person', 'read_selection']);

const allowed = new Set(CHAT_TOOL_ALLOWLIST);
// Sent only in conversations about agreements: their schemas are a sixth of the catalogue.
export const AGREEMENT_TOOLS = Object.freeze(['ugt_draft_agreement', 'ugt_inspect_agreement', 'ugt_edit_agreement']);
export const OPEN_AGREEMENT_TOOLS = 'open_agreement_tools';
export const STRIPPED_PARAMS = Object.freeze(['plan', 'expectedCid', 'when', 'buildout']);
const hasPlan = new Set(['ugt_draft_road', 'ugt_draft_building', 'ugt_draft_track', 'ugt_draft_station', 'ugt_draft_space', 'ugt_draft_parcel_layout', 'ugt_draft_urban_rule', 'ugt_modify_design', 'ugt_inspect_design', 'ugt_edit_design', 'ugt_compare', 'ugt_get_plan', 'ugt_inspect_plan', 'ugt_validate_plan', 'ugt_edit_plan', 'ugt_render_preview']);
const requiresPlan = new Set(['ugt_render_preview', 'ugt_get_plan', 'ugt_inspect_plan', 'ugt_validate_plan', 'ugt_edit_plan', 'ugt_draft_agreement']);
const requiresAgreement = new Set(['ugt_inspect_agreement', 'ugt_edit_agreement']);

export const RELAY_TOOLS = Object.freeze([
    { name: 'ask_person', description: 'Ask the person a concise clarification question and offer options when useful. For an unspecified design site, first offer a real starting parcel with ugt_select_parcels action random. For a landmark edge/end/corner/beside request, use action near instead. Explain selection/navigation choices; do not draft until the person chooses.', input_schema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, ref: { type: 'string' } }, required: ['label'], additionalProperties: false } } }, required: ['question'], additionalProperties: false } },
    { name: 'read_selection', description: 'Read the parcel ids of the current selection a page (about 500 ids) at a time, from offset. context.selection and ugt_select_parcels results list the first page; when they give parcelIdsNextOffset, read on from it, then from each reply\'s nextOffset until it is null. Reads only; it changes nothing.',
        input_schema: { type: 'object', properties: { offset: { type: 'integer', minimum: 0, description: 'The index of the first parcel id to read (0 for the start).' } }, additionalProperties: false } },
    { name: 'undo_last_change', description: 'Undo the last change to the working plan.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: OPEN_AGREEMENT_TOOLS, description: 'Load the tools that draft, inspect and edit private agreements (ugt_draft_agreement, ugt_inspect_agreement, ugt_edit_agreement). Call it once when the person asks about an agreement, a vote, compensation or crowdfunding and those tools are not listed.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    { name: 'undo_last_agreement_change', description: 'Undo the last private agreement draft or terms revision.', input_schema: { type: 'object', properties: {}, additionalProperties: false } }
]);

export function toModelTools(mcpTools = [], { activeEditor = false, agreements = true } = {}) {
    const source = Array.isArray(mcpTools) ? mcpTools : mcpTools?.tools || [];
    const permitted = activeEditor ? new Set(ACTIVE_EDITOR_TOOL_ALLOWLIST) : allowed;
    const tools = source.filter(tool => permitted.has(tool.name)).map(tool => {
        const schema = structuredClone(tool.inputSchema || tool.input_schema || { type: 'object', properties: {} });
        delete schema.$schema;
        schema.type = 'object';
        schema.properties ||= {};
        const hidden = [...STRIPPED_PARAMS, ...(tool.name === 'ugt_map_view' ? ['view'] : tool.name === 'ugt_select_parcels' ? ['selection', 'visibleParcels', 'visibleParcelsTruncated'] : tool.name === 'ugt_submit_feedback' ? ['reportId'] : tool.name === 'ugt_render_preview' ? ['design', 'view'] : [])];
        for (const key of hidden) delete schema.properties[key];
        if (Array.isArray(schema.required)) schema.required = schema.required.filter(key => !hidden.includes(key));
        if (tool.name === 'ugt_edit_agreement' && schema.properties.terms?.properties) {
            delete schema.properties.terms.properties.plan;
            if (Array.isArray(schema.properties.terms.required)) schema.properties.terms.required = schema.properties.terms.required.filter(key => key !== 'plan');
        }
        return { name: tool.name, description: tool.description || '', input_schema: schema };
    });
    shareAgreementTermDescriptions(tools);
    sharePlanEditDescriptions(tools);
    const base = tools.filter(tool => !AGREEMENT_TOOLS.includes(tool.name));
    base.push(...structuredClone(activeEditor ? RELAY_TOOLS.filter(tool => permitted.has(tool.name)) : RELAY_TOOLS));
    base.at(-1).cache_control = { type: 'ephemeral' };
    // Last, so that loading them leaves the cached part of the list as it was.
    return agreements ? [...base, ...tools.filter(tool => AGREEMENT_TOOLS.includes(tool.name))] : base;
}

// The chat sends its whole tool list with every message, so ugt_edit_agreement's terms do not repeat
// the schemas ugt_draft_agreement already gives (user, 2026-11-27): a term whose schema is identical
// keeps only its type, and the tool says to shape it as the draft tool's field of the same name (the
// server validates it either way). Agents on MCP itself still get both tools in full.
function typeOnly(node) {
    const types = [...new Set((node?.anyOf || node?.oneOf || [node]).flatMap(part => part?.type ?? []))];
    return types.length ? { type: types.length === 1 ? types[0] : types } : {};
}

// ugt_edit_plan runs the same edits and changes on a member as the two design tools; say so once.
function sharePlanEditDescriptions(tools) {
    const items = tools.find(tool => tool.name === 'ugt_edit_plan')?.input_schema.properties.operations?.items;
    for (const operation of items?.oneOf || items?.anyOf || []) for (const [key, owner] of [['edits', 'ugt_edit_design'], ['changes', 'ugt_modify_design']]) {
        const own = operation.properties?.[key], shared = tools.find(tool => tool.name === owner)?.input_schema.properties[key];
        if (own && JSON.stringify(own) === JSON.stringify(shared)) operation.properties[key] = { ...typeOnly(own), description: `Exactly ${owner}'s ${key}; read their schema there.` };
    }
}

function shareAgreementTermDescriptions(tools) {
    const draft = tools.find(tool => tool.name === 'ugt_draft_agreement');
    const terms = tools.find(tool => tool.name === 'ugt_edit_agreement')?.input_schema.properties.terms;
    if (!draft || !terms?.properties) return;
    const shared = Object.keys(terms.properties)
        .filter(key => JSON.stringify(terms.properties[key]) === JSON.stringify(draft.input_schema.properties[key]));
    if (!shared.length) return;
    for (const key of shared) terms.properties[key] = typeOnly(terms.properties[key]);
    const note = `Terms ${shared.join(', ')} have exactly the shape and meaning of ugt_draft_agreement's fields of the same names; read their schemas there.`;
    terms.description = terms.description ? `${terms.description} ${note}` : note;
}

export function injectPlanArgs(name, input = {}, plan = null, agreement = null) {
    if (!allowed.has(name)) throw Object.assign(new Error(`Tool not available: ${name}`), { code: 'tool-not-available' });
    if (requiresPlan.has(name) && !plan) throw Object.assign(new Error('This action needs a working plan.'), { code: 'no-working-plan' });
    if (requiresAgreement.has(name) && !agreement) throw Object.assign(new Error('This action needs a private agreement draft.'), { code: 'no-working-agreement' });
    const args = Object.fromEntries(Object.entries(input).filter(([key]) => !STRIPPED_PARAMS.includes(key)));
    if (name === 'ugt_render_preview') { delete args.design; delete args.view; }
    if (name === 'ugt_draft_agreement' && plan?.draftRef) args.plan = plan.draftRef;
    if (requiresAgreement.has(name) && agreement?.draftRef) args.plan = agreement.draftRef;
    if (name === 'ugt_edit_agreement') {
        if (!agreement?.draftRef || !agreement?.cid) throw Object.assign(new Error('The private agreement reference is unavailable.'), { code: 'agreement-reference-unavailable' });
        args.expectedCid = agreement.cid;
        if (args.terms && typeof args.terms === 'object') {
            args.terms = { ...args.terms };
            delete args.terms.plan;
        }
    }
    if (hasPlan.has(name) && plan?.draftRef) args.plan = plan.draftRef;
    if (name === 'ugt_edit_plan' && plan?.cid) args.expectedCid = plan.cid;
    if (name === 'ugt_edit_design') {
        const cid = typeof input.design === 'string' ? input.design : input.design?.cid;
        if (cid) args.expectedCid = cid;
    }
    if (name === 'ugt_inspect_plan') { args.includeGeometry = false; args.limit = Math.min(50, Math.max(1, Number(args.limit) || 50)); }
    return args;
}

export function restrictHelpTopic(input = {}) {
    const topic = String(input.topic || 'workflow');
    return { ...input, topic: ['workflow', 'editing', 'schemes', 'app', 'app/parcel-layout'].includes(topic) || topic.startsWith('editing/') || allowed.has(topic) ? topic : 'workflow' };
}
