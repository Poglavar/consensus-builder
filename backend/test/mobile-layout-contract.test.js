// Phone layout rules from the 2026-09-24 mobile review. Each one fixed an overlap that hid a
// control on a ~370px screen: the 3D parcel panel under the mode buttons, a collapsed proposal
// card jumping over the menu button, the stack panel over the Guest pill, and so on. The rules
// live in CSS and wiring, so they are asserted at the source — each assertion fails if its fix
// is reverted.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../../frontend/${path}`, import.meta.url), 'utf8');
const mapCss = read('css/map.css');
const tokensCss = read('css/tokens.css');
const utilitiesCss = read('css/utilities.css');
const panelsCss = read('css/panels.css');
const photorealCss = read('css/photoreal-mode.css');
const grainCss = read('css/grain-score.css');
const mapShellCss = read('css/map-shell.css');
const primitivesCss = read('css/primitives.css');
const indexHtml = read('index.html');
const mapCreditsCss = read('css/map-credits.css');
const proposalsCss = read('css/proposals.css');
const proposalDetailsCss = read('css/proposal-details.css');
const mobileSheetsCss = read('css/mobile-sheets.css');
const clickStackPanel = read('js/click-stack/click-stack-panel.js');
const dockSheet = read('js/mobile-dock-sheet.js');
const threeMode = read('js/three-mode.js');
const parcelBlocks = read('js/parcel-blocks.js');
const listUi = read('js/proposals/list-ui.js');
const cityPrompt = read('js/city-switch-prompt.js');

describe('parcel selection presentation', () => {
    it('has no retired tray markup or stylesheet', () => {
        expect(indexHtml).not.toMatch(/selection-tray(?:-slot)?/);
        expect(existsSync(new URL('../../frontend/css/selection-tray.css', import.meta.url))).toBe(false);
        expect([mapCss, utilitiesCss, panelsCss, mapShellCss, proposalsCss].join('\n'))
            .not.toMatch(/(?:#|\.)selection-tray\b/);
    });
});

// Body of the first `selector { … }` block whose selector text matches, searched from `from`.
function ruleBody(css, selectorPattern, from = 0) {
    const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'g');
    re.lastIndex = from;
    const match = re.exec(css);
    return match ? match[1] : null;
}

// Text of the `@media (…) { … }` block starting at the first occurrence of `query` after `from`.
function mediaBlock(css, query, from = 0) {
    const start = css.indexOf(`@media ${query}`, from);
    if (start < 0) return null;
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
    }
    return null;
}

function mediaBlocksContaining(css, query, needle) {
    const blocks = [];
    let from = 0;
    for (;;) {
        const block = mediaBlock(css, query, from);
        if (!block) break;
        if (block.includes(needle)) blocks.push(block);
        from = css.indexOf(`@media ${query}`, from) + 1;
    }
    return blocks;
}

describe('the left-edge mode strip is never covered on phones', () => {
    it('declares the strip width from the stack offset, on body where the offset is in scope', () => {
        const body = ruleBody(mapCss, '(?:^|\\n)body');
        expect(body).toMatch(/--map-mode-strip:\s*calc\(var\(--map-mode-stack-left\)\s*\+\s*50px\)/);
    });

    // The strip moved to the top-left under the search box, so a half-height sheet no longer
    // reaches it; the sheets run edge to edge (docs/design-language.md: full-width sheets on phones).
    it('runs the docked bottom sheets edge to edge', () => {
        const [block] = mediaBlocksContaining(utilitiesCss, '(max-width: 767.98px)', '.info-panel.right-dock-panel');
        expect(block).toBeTruthy();
        expect(ruleBody(block, '\\.info-panel\\.right-dock-panel:not\\(#proposal-details-panel\\):not\\(\\.mobile-sheet-ready\\)')).toContain('left: var(--info-panel-mobile-inset, 0) !important;');
        // With left AND right set, a 100% width would push the sheet off the right edge.
        expect(mediaBlock(panelsCss, '(max-width: 767.98px)')).toMatch(/--right-dock-width:\s*auto/);
    });

    // 2026-10-16: the strip hangs from the top-left under the search box on phones, so every bottom
    // sheet runs edge to edge and the strip is always in the upper third of the screen.
    it('hangs the mode strip from the top clearance on phones, and nothing lifts it from below', () => {
        const [block] = mediaBlocksContaining(mapCss, '(max-width: 767.98px)', '--map-mode-stack-bottom');
        expect(ruleBody(block, '(?:^|\\n)\\s*body')).toMatch(/--map-mode-stack-bottom:\s*calc\(var\(--map-shell-top-clearance\)\s*\+\s*324px\)/);
        expect(mapShellCss).not.toContain('--info-panel-mobile-inset: var(--map-mode-strip)');
    });

    it('starts the road panel at the bottom and enables the shared drag handle', () => {
        const [block] = mediaBlocksContaining(panelsCss, '(max-width: 767.98px)', '#map-container #road-info-panel');
        const body = ruleBody(block, '#map-container #road-info-panel:not\\(\\.mobile-sheet-ready\\)');
        expect(body).toMatch(/bottom:\s*0;/);
        expect(body).toMatch(/height:\s*auto/);
        expect(body).toMatch(/max-height:\s*50dvh/);
        expect(panelsCss + mapShellCss).not.toContain('--map-editor-toolbar-height');
        expect(mobileSheetsCss).toContain('.mobile-sheet-ready > .mobile-dock-sheet-handle');
    });

    it('puts the road tools in one row under the panel header, not in it', () => {
        const header = indexHtml.slice(indexHtml.indexOf('<div class="road-panel-header">'), indexHtml.indexOf('<div class="cb-actions road-panel-tools">'));
        expect(header).not.toContain('editRoadCrossSectionButton');
        expect(header).not.toContain('importRoadsButton');
        const tools = indexHtml.slice(indexHtml.indexOf('<div class="cb-actions road-panel-tools">'), indexHtml.indexOf('<div class="road-metrics-grid">'));
        expect(tools).toContain('id="editRoadCrossSectionButton"');
        expect(tools).toContain('id="importRoadsButton"');
        expect(ruleBody(panelsCss, '#road-info-panel \\.road-panel-tools \\.btn')).toMatch(/flex:\s*1 1 0/);
        // the desktop panel fits its content
        expect(ruleBody(panelsCss, '(?:^|\\n)#road-info-panel')).toMatch(/height:\s*auto/);
    });

    it('keeps every road metric box two lines tall, puts Undo / Done / Cancel in the road panel as equal parts of its last row, and shows the map through phone panels', () => {
        expect(ruleBody(utilitiesCss, '\\.road-metrics-grid \\.metric-group')).toMatch(/min-height:\s*calc\(2 \* 1\.3em \+ 18px\)/);
        const panel = indexHtml.slice(indexHtml.indexOf('<div id="road-info-panel"'), indexHtml.indexOf('<div id="road-analysis-panel"'));
        const controls = panel.indexOf('id="road-drawing-controls"');
        expect(controls).toBeGreaterThan(panel.indexOf('<div class="road-metrics-grid">'));
        expect(panel.slice(controls)).toMatch(/id="undoRoadButton"[\s\S]*id="finishRoadButton"[\s\S]*cancelRoadOrTrackDrawing/);
        expect(indexHtml.match(/id="road-drawing-controls"/g)).toHaveLength(1);
        expect(panel).not.toMatch(/id="road-drawing-controls"[^>]*map-editor-toolbar/);
        expect(ruleBody(panelsCss, '#road-drawing-controls > \\.cb-actions > \\.btn')).toMatch(/flex:\s*1 1 0/);
        // the metrics scroll, the controls row does not
        expect(ruleBody(panelsCss, '#road-info-panel > \\.road-metrics-grid')).toMatch(/overflow-y:\s*auto/);
        expect(ruleBody(panelsCss, '#road-info-panel\\.visible')).toMatch(/flex-direction:\s*column/);
        // The map shows through every panel, on phones as on desktop (one rule per panel, no phone override).
        expect(ruleBody(panelsCss, '(?:^|\\n)\\.info-panel')).toMatch(/background:\s*var\(--cb-glass-sheet\)/);
        expect(ruleBody(mapShellCss, '(?:^|\\n)\\.map-sheet')).toMatch(/background:\s*var\(--cb-glass-sheet\)/);
        const tokens = read('css/tokens.css');
        expect(tokens.match(/--cb-glass-sheet:/g)).toHaveLength(2);
        const [panelBlock] = mediaBlocksContaining(panelsCss, '(max-width: 767.98px)', '#road-info-panel .road-panel-actions .close-circle-btn--lg');
        expect(ruleBody(panelBlock, '#road-info-panel \\.road-panel-actions \\.close-circle-btn--lg')).toMatch(/height:\s*34px/);
        expect(indexHtml).toMatch(/data-i18n-key="common\.done">Done<\/button>/);
    });

    it('docks the compact proposal card on the bar as a glass sheet with a short centred header', () => {
        const [block] = mediaBlocksContaining(proposalDetailsCss, '(max-width: 767.98px)', '#proposal-details-panel.right-dock-panel.is-minimized');
        const card = ruleBody(block, '#proposal-details-panel\\.right-dock-panel\\.is-minimized');
        expect(card).toMatch(/inset:\s*auto 0 var\(--map-visible-bottom\) 0/);
        expect(card).toMatch(/background:\s*var\(--cb-glass-sheet\)/);
        expect(ruleBody(block, '#proposal-details-panel\\.is-minimized \\.panel-header')).toMatch(/align-items:\s*center/);
        // every button has a border or a colour: the quiet role is outlined with the faint line
        expect(ruleBody(primitivesCss, '\\.btn-quiet')).toMatch(/border-color:\s*var\(--cb-line\)/);
        expect(ruleBody(primitivesCss, '\\.btn-quiet')).not.toMatch(/border-color:\s*transparent/);
    });

    it('keeps the credits in the map on the open sheet, one size smaller', () => {
        const [block] = mediaBlocksContaining(mapShellCss, '(max-width: 767.98px)', '#map-container .leaflet-bottom');
        expect(ruleBody(block, '#map-container \\.leaflet-bottom')).toMatch(/bottom:\s*var\(--map-sheet-occupied, var\(--map-visible-bottom\)\)/);
        expect(ruleBody(block, '\\.map-credits-control')).toMatch(/font-size:\s*var\(--cb-text-xs\)/);
    });

    it('shows the avatar alone on phones with a ring that says whether a wallet is connected', () => {
        const [block] = mediaBlocksContaining(mapShellCss, '(max-width: 767.98px)', '[data-wallet="connected"]');
        expect(ruleBody(block, '#map-container #username-display \\.user-avatar')).toMatch(/border:\s*2px dashed/);
        expect(ruleBody(block, '#map-container #username-display\\[data-wallet="connected"\\] \\.user-avatar')).toMatch(/border:\s*2px solid var\(--cb-success\)/);
        expect(ruleBody(block, '#map-container \\.username-display \\.wallet-status-icon')).toMatch(/display:\s*none/);
        expect(ruleBody(block, '#map-container #username-text')).toMatch(/clip-path/);
    });

    // The 3D view's figures live in its click stack, which shares the 2D stack's frame: no panel or
    // header, only the section cards over the scene; nothing floats top-left any more.
    it('gives the 3D click stack the 2D stack frame instead of a floating 3D parcel panel', () => {
        expect(ruleBody(mapCss, '#click-stack,\\s*#three-click-stack')).toMatch(/pointer-events:\s*none/);
        const stackJs = read('js/three-click-stack.js');
        expect(stackJs).toContain("el.className = 'click-stack right-dock-panel right-screen-panel';");
        expect(stackJs).not.toContain("'click-stack__head'");
        expect(mapCss).not.toMatch(/\.three-mode-parcel-panel\s*\{[^}]*position:\s*absolute/);
    });
});

describe('proposal details and compact card on phones', () => {
    it('allows a compact proposal card as well as a full-screen details reader', () => {
        const [mobile] = mediaBlocksContaining(proposalDetailsCss, '(max-width: 767.98px)', '#proposal-details-panel.right-dock-panel');
        const reader = ruleBody(mobile, '#proposal-details-panel\\.right-dock-panel:not\\(\\.is-minimized\\)');
        expect(reader).toMatch(/inset:\s*0/);
        expect(reader).toMatch(/height:\s*100dvh/);
        expect(mobile).toContain('#proposal-details-panel.right-dock-panel.is-minimized');
        expect(mobile).toMatch(/inset:\s*auto\s+0\s+var\(--map-visible-bottom\)\s+0/);
        expect(mobile).not.toMatch(/\.proposal-details-toggle[^}]*display:\s*none/);
        const [desktop] = mediaBlocksContaining(utilitiesCss, '(min-width: 768px)', '#proposal-details-panel.is-minimized');
        expect(desktop).toMatch(/bottom:\s*auto\s*!important/);
    });

    it('drops the 3D isolation pill to the row below the Guest pill', () => {
        const [block] = mediaBlocksContaining(mapCss, '(max-width: 767.98px)', '.three-mode-isolation-banner');
        expect(ruleBody(block, '#three-container \\.three-mode-isolation-banner')).toMatch(/top:\s*62px/);
    });

    // The outer 2D/3D click stack and unhosted proposal reader use the shared phone sheet controller;
    // panels hosted inside a stack stay part of its card and must not get a nested handle.
    it('gives outer click stacks and unhosted proposal readers the shared phone sheet sizing', () => {
        expect(clickStackPanel).toContain("el.className = 'click-stack right-dock-panel right-screen-panel';");
        expect(read('js/three-click-stack.js')).toContain("el.className = 'click-stack right-dock-panel right-screen-panel';");
        expect(dockSheet).toContain("const PANEL_SELECTOR = '.info-panel.right-dock-panel:not(.is-hosted)';");
        expect(dockSheet).toContain(".map-sheet, .cb-dialog:not(.cb-dialog--message)");
        expect(dockSheet).toContain('#click-stack.visible, #three-click-stack.visible');
        expect(mobileSheetsCss).toMatch(/#map-container \.mobile-sheet-ready:not\(\.is-minimized\):not\(\.is-hosted\):not\(\.is-folded\):not\(\[hidden\]\)/);
        expect(mobileSheetsCss).toMatch(/height:\s*var\(--mobile-sheet-layout-height, auto\)/);
        expect(mobileSheetsCss).toContain('--mobile-sheet-layout-height: var(--mobile-sheet-height, var(--mobile-sheet-initial-height, 50dvh))');
        expect(mobileSheetsCss).not.toContain('!important');
        expect(mobileSheetsCss).toMatch(/#map-container \.mobile-sheet-ready\.mobile-sheet-expanded/);
        const [phone] = mediaBlocksContaining(mapCss, '(max-width: 767.98px)', '#three-click-stack');
        const column = ruleBody(phone, '#click-stack,\\s*#three-click-stack');
        expect(column).toMatch(/left:\s*0/);
        expect(column).toMatch(/right:\s*0/);
        expect(ruleBody(mapCss, '#click-stack \\.is-hosted \\.mobile-dock-sheet-handle')).toMatch(/display:\s*none/);
        expect(mapCss).not.toContain('#drill-stack-panel');
    });

    it('takes a hosted panel out of the dock: no position, size or frame of its own', () => {
        // Whatever the selector spelling (the panels' own id rules have to be outweighed).
        const hosted = [...mapCss.matchAll(/#click-stack[^{}]*\.is-hosted[^{}]*\{([^{}]*)\}/g)]
            .map(match => match[1]).find(body => /position:\s*static/.test(body)) || '';
        expect(hosted).toMatch(/position:\s*static/);
        expect(hosted).toMatch(/max-height:\s*none/);
        expect(hosted).toMatch(/box-shadow:\s*none/);
    });
});

describe('3D and photo view', () => {
    it('closes the isolated view with the 3D click stack, and the stack with the view', () => {
        const end = threeMode.slice(threeMode.indexOf('function endSelectionView('), threeMode.indexOf('let stackDriving'));
        expect(end).toContain('ThreeClickStack?.close({ silent: true })');
        expect(end).toContain('clearIsolation()');
        const closed = threeMode.slice(threeMode.indexOf('        closed() {'), threeMode.indexOf('        closed() {') + 160);
        expect(closed).toContain('deselectScene()');
        // Characterize the existing delegate: closing must clear both isolation and selection.
        const calls = [];
        const run = new Function('window', 'clearIsolation', `${end}; deselectScene();`);
        run({ ThreeClickStack: { close: opts => calls.push(['close', opts]) },
            ProposalSelection: { clear: () => calls.push(['selection']) } }, () => calls.push(['isolation']));
        expect(calls).toEqual([['close', { silent: true }], ['isolation'], ['selection']]);
    });

    it('keeps the camera in place for the parcel view while explicit proposal isolation frames its ground', () => {
        const parcel = threeMode.slice(threeMode.indexOf('function isolateParcel('), threeMode.indexOf('function frameIsolatedFeatures('));
        expect(parcel).not.toContain('frameIsolatedFeatures(');
        expect(parcel).toContain('keepGround: true');
        const proposal = threeMode.slice(threeMode.indexOf('function isolateProposal('), threeMode.indexOf('function clearIsolation('));
        // It frames the design's own ground: its site, else its pieces (designGround).
        expect(proposal).toContain('frameIsolatedFeatures(ground)');
    });

    it('keeps the credits and the scale bar on the map beside a floating navigation control', () => {
        // Neither corner control is lifted or boxed: both Leaflet corners already sit at --map-visible-bottom.
        expect(ruleBody(mapCss, '\\.leaflet-bottom\\.leaflet-right \\.leaflet-control-scale')).toBeNull();
        expect(ruleBody(mapCss, '\\.leaflet-control-scale-line')).toMatch(/background:\s*transparent/);
        expect(ruleBody(mapCreditsCss, '\\.map-credits-control')).toMatch(/background:\s*transparent/);
        // The phone dock only paints its chevron when folded. The tray has two columns when open.
        const phone = mediaBlock(mapShellCss, '(max-width: 767.98px)', mapShellCss.indexOf('Phones: bottom sheets'));
        expect(ruleBody(phone, '\\.map-shell-cluster--bottom-right')).not.toMatch(/background|border/);
        expect(ruleBody(phone, '\\.map-shell-cluster--bottom-right > \\.map-shell-button')).toMatch(/border-radius:\s*50%/);
        expect(ruleBody(phone, '\\.map-navigation-tray')).toMatch(/grid-template-columns:\s*repeat\(2,/);
        expect(ruleBody(phone, '\\.map-navigation-tray')).toMatch(/visibility:\s*hidden/);
        expect(ruleBody(mapShellCss, '\\.map-shell-cluster--bottom-right')).not.toMatch(/background/);
        // Navigation and the status line stay centred on the viewport; a docked panel never moves
        // them (js/ui/dock-clearance.js shortens the panel instead).
        for (const body of [ruleBody(mapShellCss, '\\.map-shell-cluster--bottom-right'), ruleBody(utilitiesCss, '\\.map-feedback-stack')]) {
            expect(body).toMatch(/left:\s*50%/);
            expect(body).toMatch(/transform:\s*translateX\(-50%\)/);
        }
        expect(mapShellCss + utilitiesCss).not.toContain('--map-shell-centre');
        // From tablet width the docked panels stop at the clearance DockClearance measures.
        const [dock] = mediaBlocksContaining(panelsCss, '(min-width: 768px)', '--right-dock-bottom:');
        expect(dock).toMatch(/--right-dock-bottom:\s*var\(--right-dock-clearance, var\(--map-shell-bottom-clearance\)\)/);
        expect(ruleBody(panelsCss, '#parcel-info-panel')).toMatch(/bottom:\s*var\(--right-dock-bottom\)/);
        expect(ruleBody(panelsCss, '(?:^|\\n)#road-info-panel')).toMatch(/bottom:\s*var\(--right-dock-bottom\)/);
        expect(ruleBody(mapShellCss, '\\.map-shell-cluster--bottom-right \\.map-shell-button--labelled')).toMatch(/border-radius:\s*var\(--cb-radius-pill\)/);
    });

    it('keeps the Measure scale button transparent at rest with fixed ink and halo across the dark theme', () => {
        expect(tokensCss).toMatch(/--cb-map-scale-ink:\s*#000000;/);
        expect(tokensCss).toMatch(/--cb-map-scale-halo:\s*#ffffff;/);
        const darkTheme = tokensCss.slice(tokensCss.indexOf(':root[data-theme="dark"]'));
        expect(darkTheme).not.toMatch(/--cb-map-scale-(?:ink|halo)\s*:/);
        const resting = ruleBody(mapCss, '#measurement-button\\.map-shell-button:not\\(:hover\\):not\\(\\[aria-expanded="true"\\]\\)');
        expect(resting).toMatch(/background:\s*transparent/);
        expect(resting).toMatch(/border-color:\s*transparent/);
        expect(resting).toMatch(/box-shadow:\s*none/);
        expect(resting).toMatch(/color:\s*var\(--cb-map-scale-ink\)/);
        const scale = ruleBody(mapCss, '\\.leaflet-control-scale-line');
        expect(scale).toMatch(/background:\s*transparent/);
        expect(scale).toMatch(/color:\s*inherit/);
        expect(scale).toMatch(/border:\s*2px solid currentColor/);
        expect(scale).toMatch(/border-top:\s*0/);
        expect(scale).toMatch(/text-shadow:[\s\S]*var\(--cb-map-scale-halo\)/);
        expect(scale).toMatch(/box-shadow:[\s\S]*var\(--cb-map-scale-halo\)/);
        expect(read('js/map-core.js')).toMatch(/measurementButton\.appendChild\(scaleControl\._mScale\)/);
        expect(read('js/map-core.js')).toMatch(/scaleContainer\.appendChild\(measurementButton\)/);
    });

    it('stacks persistent banners in one card under the top row and keeps notices below it', () => {
        const primitives = read('css/primitives.css');
        expect(ruleBody(primitives, '\\.cb-banner-stack')).toMatch(/top:\s*var\(--map-shell-top-clearance\)/);
        expect(ruleBody(primitives, '\\.cb-banner \\+ \\.cb-banner')).toMatch(/border-top/);
        expect(ruleBody(utilitiesCss, '#ephemeral-message-container')).toMatch(/--cb-banner-stack-height/);
        // Every persistent banner mounts into the card; none keeps its own fixed position.
        expect(ruleBody(read('css/base.css'), '\\.cb-multitab-banner')).not.toMatch(/position/);
        expect(ruleBody(read('css/world.css'), '\\.explore-banner')).not.toMatch(/position/);
        expect(read('css/parcel-sources.css')).not.toMatch(/\.source-status-stack\s*\{/);
    });

    it('stacks map feedback in normal flow above the dock and hides the hint over the tile-load cover', () => {
        expect(indexHtml).toMatch(/id="map-feedback-stack"[^>]*>[\s\S]*id="floating-status"/);
        expect(ruleBody(utilitiesCss, '\.map-feedback-stack')).toMatch(/bottom:\s*var\(--map-shell-bottom-clearance\)/);
        expect(ruleBody(utilitiesCss, '\.map-feedback-stack')).toMatch(/display:\s*flex/);
        expect(ruleBody(utilitiesCss, '\.map-feedback-stack')).toMatch(/flex-direction:\s*column/);
        expect(ruleBody(utilitiesCss, '\.map-feedback-stack')).toMatch(/gap:\s*var\(--cb-space-2\)/);
        expect(photorealCss).toMatch(/\.map-feedback-stack \.three-view-hint\s*\{[^}]*max-width:\s*100%;/s);
        expect(photorealCss).not.toMatch(/\.three-view-hint\s*\{[^}]*bottom:/s);
        expect(photorealCss).toMatch(/#map-container:has\(\.photoreal-cover\) \.three-view-hint\s*\{\s*display:\s*none;/);
        expect(photorealCss).toMatch(/@keyframes three-view-hint-in\s*\{\s*from\s*\{\s*opacity:\s*0;\s*transform:\s*translateY\(6px\);\s*\}\s*to\s*\{\s*opacity:\s*1;\s*transform:\s*translateY\(0\);/);
        expect(threeMode).toMatch(/feedbackStack\.insertBefore\(el, status\)/);
        expect(mapCss).toMatch(/body\.three-mode-active \.leaflet-control-scale\s*\{\s*display:\s*none;/);
    });
});

describe('block detection on a small screen', () => {
    it('checks completeness against the search area, not only the viewport', () => {
        const visible = parcelBlocks.slice(parcelBlocks.indexOf('function isParcelFullyVisible('), parcelBlocks.indexOf('function isBlockComplete('));
        expect(visible).toContain('const bounds = blockSearchBounds();');
        expect(visible).not.toContain('map.getBounds()');
    });
});

describe('smaller fixes', () => {
    it('reports "applied" on a server card from the local copy this browser holds', () => {
        expect(listUi).toMatch(/const appliedSubject = localCopy \|\| proposal;/);
        expect(listUi).toMatch(/isProposalApplied\(appliedSubject\)/);
    });

    it('takes down the loading card before asking which city to open', () => {
        const prompt = cityPrompt.slice(cityPrompt.indexOf('async function promptCityMismatchForProposal'));
        expect(prompt.indexOf('hideProposalLoadOverlay()')).toBeGreaterThan(0);
        expect(prompt.indexOf('hideProposalLoadOverlay()')).toBeLessThan(prompt.indexOf('await askUser('));
    });

    it('makes the rooster entry a plain .btn row: its stylesheet lays it out and paints nothing', () => {
        expect(grainCss).not.toMatch(/\.btn\.grain-score-button\s*\{/);
        expect(grainCss).not.toMatch(/\.grain-score-button(?::[\w-]+(?:\([^)]*\))?)*\s*\{[^}]*\bbackground/);
    });

    it('gives the shell buttons the page font (a <button> does not inherit it)', () => {
        expect(ruleBody(mapShellCss, '\\n\\.map-shell-button')).toMatch(/font:\s*inherit;/);
        // Run simulation is a .btn, whose primitive gives it the page font.
        expect(indexHtml).toMatch(/id="run-simulation-button" class="btn\b/);
        expect(ruleBody(primitivesCss, '\\n\\.btn')).toMatch(/font:\s*inherit;/);
    });

});

describe('the parcel-layout plot table holds its columns still', () => {
    const reparcelCss = read('css/on-map-reparcellization.css');

    it('takes column widths from the headers, not the figures', () => {
        expect(ruleBody(reparcelCss, '\\.reparcel-newplots-table')).toMatch(/table-layout:\s*fixed/);
        expect(ruleBody(reparcelCss, '\\.reparcel-col--figure')).toMatch(/width:/);
        const designer = read('js/parcel-layout.js');
        expect(designer.match(/<th class="reparcel-col--figure">/g)?.length).toBeGreaterThanOrEqual(2);
    });
});
