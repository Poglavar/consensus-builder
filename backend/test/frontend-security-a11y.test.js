// Regression tests for C13-C15 frontend security (XSS, javascript: URLs), lazy loader guards,
// and keyboard/accessibility fixes (native buttons, aria-expanded, decorative avatar alt="").
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { safeHttpUrl, escapeHtml, inlineJsArg } = require('../../frontend/js/shared-utils.js');
const readFrontend = relative => readFileSync(new URL(`../../frontend/${relative}`, import.meta.url), 'utf8');

describe('safeHttpUrl (shared-utils.js)', () => {
    it('allows only http and https URLs and blocks javascript/data/vbscript schemes', () => {
        expect(safeHttpUrl('https://example.org/path?a=1')).toBe('https://example.org/path?a=1');
        expect(safeHttpUrl('http://example.org/listing')).toBe('http://example.org/listing');
        expect(safeHttpUrl('/relative/ad', 'https://example.org/app')).toBe('https://example.org/relative/ad');
        expect(safeHttpUrl('not a url')).toBeNull();
        for (const bad of [
            'javascript:alert(1)',
            '  JaVaScRiPt:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'vbscript:msgbox(1)',
            '',
            null
        ]) {
            expect(safeHttpUrl(bad, 'https://example.org/app'), String(bad)).toBeNull();
        }
    });
});

describe('C13/C15 frontend escaping and native button contracts', () => {
    it('buildBlockProposalListItem escapes author/id/type and exposes a native title button', () => {
        const source = readFrontend('js/parcel-blocks.js');
        const match = source.match(/function buildBlockProposalListItem\(proposal\) \{[\s\S]*?\n\}/);
        expect(match).toBeTruthy();
        const sandbox = {
            window: {
                normalizeProposalGoalKey: g => String(g || '').toLowerCase(),
                __proposalDisplayState: { of: () => ({ mapAction: 'apply' }) }
            },
            ProposalManager: {},
            escapeHtml,
            inlineJsArg,
            CbFormat: { formatDate: () => '2026-12-04' },
            getProposalColor: () => '#3388ff',
            isApplied: () => false,
            tBlock: (_k, _p, fallback) => fallback,
            proposalLadderBadgesHtml: () => ''
        };
        vm.runInNewContext(match[0], sandbox);
        const html = sandbox.buildBlockProposalListItem({
            proposalId: 'p" onclick="alert(1)',
            title: '<b>Tower</b>',
            author: '<img src=x onerror=alert(1)>',
            goal: 'park',
            structureProposal: { kind: '<svg onload=alert(2)>' }
        });
        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('<svg onload');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).toContain('data-proposal-id="p&quot; onclick=&quot;alert(1)"');
        expect(html).toMatch(/<button type="button" class="cb-link proposal-list-select"/);
    });

    it('renderParcelItem in agents.js uses a native button and escapes parcel labels', () => {
        const source = readFrontend('js/agents.js');
        const match = source.match(/function renderParcelItem\(parcel\) \{[\s\S]*?\n\}/);
        expect(match).toBeTruthy();
        const sandbox = {
            escapeHtml,
            inlineJsArg,
            translateText: (_k, fallback, params) => fallback.replace(/\{\{(\w+)\}\}/g, (_, n) => String(params[n]))
        };
        vm.runInNewContext(match[0], sandbox);
        const html = sandbox.renderParcelItem({ id: 'HR-1', number: '<img src=x onerror=alert(1)>', proposalCount: 2 });
        expect(html.trim().startsWith('<button type="button" class="cb-option"')).toBe(true);
        expect(html).not.toContain('<img src=x');
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    });

    it('dialog-create collapsible headers are native buttons that toggle aria-expanded on themselves', () => {
        const source = readFrontend('js/proposals/dialog-create.js');
        expect(source).not.toContain('<div class="collapsible-header proposal-collapsible-header"');
        const buttons = source.match(/<button type="button" class="btn btn-quiet collapsible-header proposal-collapsible-header"/g) || [];
        expect(buttons).toHaveLength(2);
        expect(source).toContain("btn.setAttribute('aria-expanded', 'true')");
        expect(source).toContain("btn.setAttribute('aria-expanded', 'false')");
        expect(source).not.toContain("section.setAttribute('aria-expanded'");
    });

    it('details-panel avatars carry alt="" and escape agent/proposal attributes', () => {
        const source = readFrontend('js/proposals/details-panel.js');
        expect(source).toContain('alt="" class="parcel-owner-avatar"');
        expect(source).toContain('alt="" class="author-avatar proposal-author-avatar"');
        expect(source).toContain('`proposal-action-btn-${escapeHtml(proposalKey)}`');
        expect(source).toContain('data-agent-id="${escapeHtml(agent.id)}"');
    });

    it('road-analysis segments use native buttons and escape segment names', () => {
        const source = readFrontend('js/road-analysis.js');
        expect(source).toContain('<button type="button" class="cb-option segment-item" aria-pressed="false"');
        expect(source).toContain("const name = escapeHtml(segment.name || 'Unnamed Road');");
        expect(source).toContain("const color = escapeHtml(segment.color || '#3388ff');");
    });

    it('area-monitor and parcel-panel block javascript: URLs via safeHttpUrl', () => {
        const areaUi = readFrontend('js/area-monitor/ui.js');
        expect(areaUi).toContain('safeHttpUrl(monitor.eojnUrl)');
        expect(areaUi).toContain('safeHttpUrl(monitor.skyscraperCityUrl)');
        const parcelPanel = readFrontend('js/parcels/ui/parcel-panel.js');
        expect(parcelPanel).toContain('global.safeHttpUrl(listing, global.location.href)');
        expect(parcelPanel).toContain('>${escapeHtml(blockName)}</button>');
    });
});

describe('C14 map-mode-loader preload dedup and AI button busy/error handling', () => {
    it('deduplicates preloads on retry and wraps firstAiClick in BusyControl with error notice', async () => {
        const headNodes = [];
        const listeners = new Map();
        const aiButton = {
            disabled: false,
            dataset: {},
            title: '',
            classList: { add() {}, remove() {}, toggle() {} },
            addEventListener(type, fn, capture) {
                const list = listeners.get(type) || [];
                list.push({ fn, capture });
                listeners.set(type, list);
            },
            removeEventListener() {},
            click: vi.fn()
        };
        const document = {
            body: null,
            head: {
                appendChild(node) {
                    headNodes.push(node);
                    if (node.tagName === 'SCRIPT') {
                        // First AI load fails so we can verify retry preload deduplication and user notice.
                        queueMicrotask(() => node.onerror?.());
                    }
                }
            },
            createElement(tag) {
                return { tagName: tag.toUpperCase(), remove() {} };
            },
            getElementById(id) { return id === 'mode-ai-toggle' ? aiButton : null; },
            querySelectorAll() { return []; },
            addEventListener() {}
        };
        const busyCalls = [];
        const shownMessages = [];
        const root = {
            document,
            location: { search: '' },
            appendBuildToken: p => p,
            addEventListener() {},
            dispatchEvent() {},
            CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
            MapShare: { createAddressSync: () => ({ schedule() {}, write() {} }) },
            __mapModeTransition: {
                createController: () => ({
                    getState: () => ({ desired: 'photo', pending: false }),
                    request: async () => true
                })
            },
            PhotorealMode: { isActive: () => true },
            BusyControl: {
                isBusy: () => false,
                track: (_btn, fn) => { busyCalls.push('track'); return fn(); }
            },
            showEphemeralMessage: (msg, ms, tone) => shownMessages.push({ msg, ms, tone }),
            console: { error: vi.fn(), warn: vi.fn() },
            URLSearchParams
        };
        root.window = root;
        vm.runInNewContext(readFrontend('js/map-mode-loader.js'), root);

        const aiClickListeners = (listeners.get('click') || []).filter(entry => entry.capture);
        const firstAiClick = aiClickListeners.at(-1).fn;
        firstAiClick({ stopImmediatePropagation() {} });
        await new Promise(resolve => setTimeout(resolve, 15));
        expect(busyCalls).toHaveLength(1);
        expect(shownMessages).toHaveLength(1);
        const preloadsAfterFirst = headNodes.filter(n => n.tagName === 'LINK').length;
        expect(preloadsAfterFirst).toBe(2);

        // Second click retries loadGroup('ai') without duplicating <link rel="preload"> tags.
        firstAiClick({ stopImmediatePropagation() {} });
        await new Promise(resolve => setTimeout(resolve, 15));
        expect(busyCalls).toHaveLength(2);
        expect(headNodes.filter(n => n.tagName === 'LINK')).toHaveLength(preloadsAfterFirst);
    });
});
