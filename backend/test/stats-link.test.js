// The address that opens Plan stats or Compare plans (frontend/js/proposals/stats-link.js): what a
// link names, read back exactly, and nothing written for an item another page could not read.
import { describe, it, expect } from 'vitest';
const StatsLink = require('../../frontend/js/proposals/stats-link.js');

const PLAN = 'bafkreihcevx54leb77v3mh2nsojeriqsetih3lzzanzob2qghoc7vvmtfy';
const DESIGN = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const PAGE = 'https://urbangametheory.xyz/designs?city=london&at=51.5,-0.1,18&draft=https%3A%2F%2Fx%2Fmcp%2Fpreviews%2Fabc&plan=' + PLAN;

describe('stats links', () => {
    it('names Plan stats by its plan and reads it back', () => {
        const href = StatsLink.linkFor(PAGE, { planStats: PLAN });
        const url = new URL(href);
        expect(url.searchParams.get('planStats')).toBe(PLAN);
        // The rest of the address (the draft and the view) is kept, so the plan opens with it.
        expect(url.searchParams.get('draft')).toBe('https://x/mcp/previews/abc');
        expect(href).toContain('at=51.5,-0.1,18');
        expect(StatsLink.parse(url.search)).toEqual({ planStats: PLAN });
        expect(StatsLink.opensPlan(href)).toBe(true);
    });

    it('names a comparison of plans and designs in order, and replaces a Plan stats request', () => {
        const withStats = StatsLink.linkFor(PAGE, { planStats: PLAN });
        const href = StatsLink.linkFor(withStats, { compare: [{ kind: 'plan', cid: PLAN }, { kind: 'design', cid: DESIGN }] });
        const url = new URL(href);
        expect(url.searchParams.has('planStats')).toBe(false);
        expect(href).toContain(`comparePlans=${PLAN},design-${DESIGN}`);
        expect(StatsLink.parse(url.search)).toEqual({ compare: [{ kind: 'plan', cid: PLAN }, { kind: 'design', cid: DESIGN }] });
    });

    it('writes no link for an item without a CID, and reads none from a malformed one', () => {
        expect(StatsLink.linkFor(PAGE, { compare: [{ kind: 'plan', cid: PLAN }, null] })).toBeNull();
        expect(StatsLink.linkFor(PAGE, { compare: [{ kind: 'agreement', cid: PLAN }] })).toBeNull();
        expect(StatsLink.linkFor(PAGE, { planStats: 'local-1' })).toBeNull();
        expect(StatsLink.parse(`?comparePlans=${PLAN},nonsense`)).toBeNull();
        expect(StatsLink.parse(`?planStats=design-${DESIGN}`)).toBeNull();
        expect(StatsLink.opensPlan('https://urbangametheory.xyz/designs?city=london')).toBe(false);
    });
});
