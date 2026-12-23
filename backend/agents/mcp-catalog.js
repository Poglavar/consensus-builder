// Shared advertised tool catalogue, checked against actual MCP registration in protocol tests.
export const MCP_LOCAL_TOOLS = Object.freeze([
    'ugt_capabilities', 'ugt_activity', 'ugt_list_agreements', 'ugt_get_agreement', 'ugt_agreement_evidence',
    'ugt_draft_property_offer', 'ugt_edit_property_offer', 'ugt_list_property_offer', 'ugt_get_property_offer', 'ugt_publish_property_offer', 'ugt_request_holding', 'ugt_list_holding_requests',
    'ugt_list_attesters',
    'ugt_support_status', 'ugt_oracle_events', 'ugt_inspect_verified_fact', 'ugt_publish_design', 'ugt_propose_agreement',
    'ugt_chain_agreements', 'ugt_chain_agreement', 'ugt_open_agreement_market', 'ugt_buy_agreement_shares_on_account', 'ugt_sell_agreement_shares', 'ugt_mint_agreement', 'ugt_fund_agreement', 'ugt_bet_on_agreement', 'ugt_buy_agreement_shares',
    'ugt_buy_verified_fact', 'ugt_request_ownership', 'ugt_pledge', 'ugt_donate', 'ugt_refund_donation', 'ugt_void_pledge',
    'ugt_revoke_pledge', 'ugt_confirm_funding', 'ugt_release_donations', 'ugt_fulfill_pledge', 'ugt_resolve_market', 'ugt_claim_market', 'ugt_reclaim_market_seed',
    'ugt_execute_agreement', 'ugt_expire_agreement', 'ugt_cancel_agreement', 'ugt_confirm_as_lens_member', 'ugt_record_lens_decision',
    'ugt_refund_contributions', 'ugt_list_apartments', 'ugt_reserve_apartment', 'ugt_anchor_parcels',
    'ugt_mint_property_offer', 'ugt_take_property_offer', 'ugt_confirm_property_offer', 'ugt_execute_property_offer', 'ugt_cancel_property_offer', 'ugt_expire_property_offer', 'ugt_state_holding',
    'ugt_resolve_external_market', 'ugt_claim_external_market',
    'ugt_voting_status', 'ugt_cast_community_vote', 'ugt_approval_link', 'ugt_find_place', 'ugt_map_view', 'ugt_select_parcels', 'ugt_parcel_context', 'ugt_planning_areas', 'ugt_list_designs', 'ugt_get_design', 'ugt_apartment_offers', 'ugt_markets', 'ugt_explain',
    'ugt_draft_road', 'ugt_draft_building', 'ugt_draft_track', 'ugt_draft_station', 'ugt_draft_space', 'ugt_draft_parcel_layout', 'ugt_draft_urban_rule',
    'ugt_modify_design', 'ugt_inspect_design', 'ugt_edit_design', 'ugt_compare', 'ugt_draft_agreement', 'ugt_inspect_agreement', 'ugt_edit_agreement',
    'ugt_draft_plan', 'ugt_get_plan', 'ugt_validate_plan', 'ugt_inspect_plan', 'ugt_edit_plan', 'ugt_publish_plan', 'ugt_help', 'ugt_list_sources', 'ugt_export_draft',
    'ugt_import_design', 'ugt_import_model', 'ugt_render_preview', 'ugt_submit_feedback'
]);
export const MCP_DEBUG_TOOLS = Object.freeze(['ugt_chat_cost']);
// Wallet-only registrations sit between these named boundaries; additions cannot shift the hosted catalogue.
export const MCP_HOSTED_TOOLS = Object.freeze([
    ...MCP_LOCAL_TOOLS.slice(0, MCP_LOCAL_TOOLS.indexOf('ugt_chain_agreements')),
    ...MCP_LOCAL_TOOLS.slice(MCP_LOCAL_TOOLS.indexOf('ugt_voting_status'))
]);
export const MCP_SHARED_PLAN_TOOLS = Object.freeze(['ugt_inspect_shared_plan', 'ugt_edit_shared_plan']);
export const MCP_HOSTED_SHARED_TOOLS = Object.freeze([
    ...MCP_HOSTED_TOOLS.slice(0, MCP_HOSTED_TOOLS.indexOf('ugt_publish_plan')),
    ...MCP_SHARED_PLAN_TOOLS,
    ...MCP_HOSTED_TOOLS.slice(MCP_HOSTED_TOOLS.indexOf('ugt_publish_plan'))
]);

// Smaller sets for clients that want fewer tools in context: /mcp?tools=<name>. Every set can discover
// and explain itself; the plain endpoint keeps the whole hosted catalogue.
const BASICS = ['ugt_capabilities', 'ugt_help', 'ugt_explain', 'ugt_list_sources', 'ugt_find_place', 'ugt_parcel_context', 'ugt_planning_areas',
    'ugt_list_designs', 'ugt_get_design', 'ugt_inspect_design', 'ugt_get_plan', 'ugt_inspect_plan', 'ugt_render_preview'];
export const MCP_TOOLSETS = Object.freeze({
    read: Object.freeze([...BASICS, 'ugt_validate_plan', 'ugt_compare', 'ugt_activity', 'ugt_list_agreements', 'ugt_get_agreement', 'ugt_agreement_evidence',
        'ugt_inspect_agreement', 'ugt_list_property_offer', 'ugt_get_property_offer', 'ugt_list_holding_requests', 'ugt_list_attesters', 'ugt_support_status',
        'ugt_oracle_events', 'ugt_inspect_verified_fact', 'ugt_voting_status', 'ugt_apartment_offers', 'ugt_markets']),
    design: Object.freeze([...BASICS, 'ugt_select_parcels', 'ugt_draft_road', 'ugt_draft_building', 'ugt_draft_track', 'ugt_draft_station', 'ugt_draft_space',
        'ugt_draft_parcel_layout', 'ugt_draft_urban_rule', 'ugt_modify_design', 'ugt_edit_design', 'ugt_compare', 'ugt_draft_plan', 'ugt_validate_plan',
        'ugt_edit_plan', 'ugt_import_design', 'ugt_import_model', 'ugt_export_draft', 'ugt_publish_design', 'ugt_publish_plan', ...MCP_SHARED_PLAN_TOOLS, 'ugt_submit_feedback']),
    agreements: Object.freeze([...BASICS, 'ugt_draft_agreement', 'ugt_inspect_agreement', 'ugt_edit_agreement', 'ugt_propose_agreement', 'ugt_list_agreements',
        'ugt_get_agreement', 'ugt_agreement_evidence', 'ugt_list_attesters', 'ugt_support_status', 'ugt_voting_status', 'ugt_cast_community_vote',
        'ugt_approval_link', 'ugt_export_draft', 'ugt_submit_feedback'])
});
