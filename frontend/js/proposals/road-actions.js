// proposals/road-actions.js — the browser half of a selected road's actions: reads the facts
// proposals/road-actions-model.js decides on from the live page, and runs an action. Used by the
// proposal card a road click opens (details-panel.js) and by the command palette (ui/commands.js,
// `road.*`, via contextFacts on the selected proposal). Namespaced only (window.RoadActions).
(function (win) {
    'use strict';

    const model = () => {
        if (!win.RoadActionsModel) throw new Error('RoadActions: RoadActionsModel is not loaded');
        return win.RoadActionsModel;
    };

    // Facts for one road proposal (a record or its id). `overrides` lets a caller that already
    // knows a fact (the details panel computes appliedState) pass it instead of re-deriving it.
    function factsFor(proposalOrKey, overrides = {}) {
        const proposal = (proposalOrKey && typeof proposalOrKey === 'object')
            ? proposalOrKey
            : (typeof win.getProposalByIdOrHash === 'function' ? win.getProposalByIdOrHash(proposalOrKey) : null);
        if (!proposal) return null;
        const key = (typeof win.getProposalKey === 'function' ? win.getProposalKey(proposal) : null) || proposal.proposalId;
        // A placed track has an editable lane list just like a road. The map already
        // draws both from their profiles, so eligibility does not need the editor.
        // A designation only declares parcels to be road land. With no centerline
        // corridorProfileOf returns null instead of inventing lanes from the width.
        const definition = win.corridorProposalDefinition?.(proposal);
        const facts = {
            proposalKey: key === undefined || key === null ? null : String(key),
            hasEditableCorridor: !!(definition && win.corridorProfileOf(definition)),
            applied: typeof win.isProposalApplied === 'function'
                ? win.isProposalApplied(proposal) === true
                : proposal.applied === true,
            drawing: win.roadDrawingMode === true
        };
        return Object.assign(facts, overrides);
    }

    // The selected proposal's facts, or null when nothing is selected (its commands are then
    // unavailable in the palette).
    function contextFacts() {
        const key = win.ProposalSelection && typeof win.ProposalSelection.getKey === 'function'
            ? win.ProposalSelection.getKey()
            : null;
        return key ? factsFor(key) : null;
    }

    const RUNNERS = {
        crossSection: ({ proposalKey }, trigger) => {
            const selection = win.ProposalSelection?.getKey();
            const segment = win.corridorLastClickedSegment;
            return win.openOptionalMapTool('corridorEditor', trigger, () => {
                if (selection !== win.ProposalSelection?.getKey() || segment !== win.corridorLastClickedSegment
                    || !model().isActionAvailable('crossSection', factsFor(proposalKey))) return false;
                return win.openCorridorProfileEditor(proposalKey);
            });
        }
    };

    function runAction(action, facts, trigger) {
        const runner = RUNNERS[action];
        if (!runner) throw new Error(`RoadActions: unknown action ${action}`);
        if (!model().isActionAvailable(action, facts)) {
            console.warn(`[RoadActions] ${action} is not available for`, facts && facts.proposalKey);
            return undefined;
        }
        return runner(facts, trigger);
    }

    win.RoadActions = Object.freeze({ factsFor, contextFacts, runAction });
})(window);
