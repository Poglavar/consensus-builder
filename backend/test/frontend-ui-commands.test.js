// The UI command registry (frontend/js/ui/commands.js) and the floating shell that replaced the left
// sidebar (frontend/js/ui/map-shell.js, design-language.md). The registry names every capability the map
// UI offers; these tests fail when a capability has nowhere to appear, when a control the old sidebar
// held (and existing code still finds by id) goes missing from index.html, when an inline handler in
// the sheets has no command, when a label is untranslated, and when the sidebar comes back.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const UiCommands = require('../../frontend/js/ui/commands.js');
const MapShell = require('../../frontend/js/ui/map-shell.js');

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend');
const indexHtml = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8');
const photorealParcelsSource = fs.readFileSync(path.join(FRONTEND, 'js/photoreal-parcels.js'), 'utf8');
const mapShellSource = fs.readFileSync(path.join(FRONTEND, 'js/ui/map-shell.js'), 'utf8');
const parcelSourceSettingsSource = fs.readFileSync(path.join(FRONTEND, 'js/parcel-source-settings.js'), 'utf8');
const LANGS = ['en', 'hr', 'es', 'sr'];
const dictionaries = Object.fromEntries(LANGS.map(lang => [
    lang, JSON.parse(fs.readFileSync(path.join(FRONTEND, 'i18n', `${lang}.json`), 'utf8'))
]));
const lookup = (dict, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), dict);
const tEn = key => lookup(dictionaries.en, key) ?? key;

const commands = UiCommands.listCommands();

// The markup of the floating shell (buttons and sheets).
const shellStart = indexHtml.indexOf('<!-- ===== Floating map shell');
const shellEnd = indexHtml.indexOf('<!-- ===== End floating map shell ===== -->');
const shellHtml = indexHtml.slice(shellStart, shellEnd);

function attr(tag, name) {
    const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`));
    return match ? match[1] : (new RegExp(`\\s${name}(\\s|>|$)`).test(tag) ? '' : null);
}

const openingTags = (html, tagName) => [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'g'))].map(m => m[0]);

// Interactive controls in the sheets that are deliberately NOT commands, and why.
const NOT_COMMANDS = {
    'showProposedBuildings': 'internal applied-design hydration control; the Proposed appearance command drives the visible selector',
    'map-navigation-toggle': 'disclosure for the phone navigation tray. Its destinations already have commands.',
    'designs-browse-tab': 'switches the Designs panel back to its browse tab',
    'username-display': 'opens the profile and wallet controls, handled by UserManagement',
    // View controls now follow the search/user row in DOM order, inside the floating shell's
    // markup range; their handlers belong to the map view rather than the sheet registry.
    'mode-walk-toggle': 'map view control',
    'cadastre-view-toggle': 'map view control',
    'mode-2d-toggle': 'map view control',
    'mode-3d-toggle': 'map view control',
    'mode-realistic-toggle': 'map view control',
    'mode-ai-toggle': 'map view control',
    'planning-reroll': 'example build-out view control, handled by PlanningViews',
    'planning-reroll-permitted': 'permitted configuration view control, handled by PlanningViews',
    'sun-enabled': 'model-view lighting setting, handled by three-sun.js',
    'sun-clouds': 'model-view sky setting beside Sun and shadows, handled by three-sun.js',
    'sun-time': 'model-view lighting setting, handled by three-sun.js',
    'sun-date': 'model-view lighting setting, handled by three-sun.js',
    'sun-now': 'model-view lighting setting, handled by three-sun.js',
    'sun-play': 'model-view lighting setting, handled by three-sun.js',
    // The Layers sheet's readout of where the view is; a click copies it (8337ca5a3).
    'share-view-button': 'copies the link to the whole view, handled by ui/share-view.js',
    'view-coordinates-copy': 'copies the view coordinates, handled by ui/view-coordinates.js',
    // Shown only while a plan with a construction schedule is in view; it displays, never applies.
    'buildout-clock-button': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-reroll': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-close': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-back': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-play': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-forward': 'build-out time view control, handled by buildout-clock.js',
    'buildout-clock-slider': 'build-out time view control, handled by buildout-clock.js',
    // The simulation bar is shown only from Run simulation (game.run) until Stop; it drives the
    // running game, handled by simulation-bar.js. New game is also the palette's game.new.
    'simulation-bar-play': 'simulation bar control, handled by simulation-bar.js',
    'simulation-bar-step': 'simulation bar control, handled by simulation-bar.js',
    'simulation-bar-speed': 'simulation bar control, handled by simulation-bar.js',
    'simulation-bar-city': 'opens the Agent city of the running simulation, handled by agent-city.js',
    'simulation-bar-new': 'simulation bar control; the palette has game.new',
    'simulation-bar-stop': 'simulation bar control, handled by simulation-bar.js',
    // The Agent city card: a display of executed designs at a date, handled by agent-city.js.
    'activity-agent-city': 'opens the Agent city from the Activity header, handled by agent-city.js',
    'agent-city-close': 'Agent city view control, handled by agent-city.js',
    'agent-city-back': 'Agent city view control, handled by agent-city.js',
    'agent-city-play': 'Agent city view control, handled by agent-city.js',
    'agent-city-forward': 'Agent city view control, handled by agent-city.js',
    'agent-city-slider': 'Agent city view control, handled by agent-city.js',
    'planning-view-retry': 'retry the current source request after an error',
    'planning-compare-enable': 'comparison view setting, handled by three-compare.js',
    'planning-compare-left': 'comparison view setting, handled by three-compare.js',
    'planning-compare-right': 'comparison view setting, handled by three-compare.js',
    'planning-compare-swap': 'comparison view setting, handled by three-compare.js',
    'planning-compare-open-model': 'Compare sheet link to the model view, handled by three-compare.js',
    'planning-compare-copy-link': 'Compare sheet Copy link for the two chosen sides, handled by three-compare.js',
    'planning-open-model': 'same model navigation as mode-3d-toggle',
    areaMonitorUploadButton: 'permanently disabled (upload not built)',
    showClaimsCounts: 'permanently disabled (claims counts not built)',
    'activity-panel-expand': 'Activity sheet expand/collapse toggle handled by the Activity controller',
    'photo-parcels-visible': 'photo-view parcel boundary control handled by PhotorealParcels',
    'area-monitor-drawing-undo': 'transient area drawing toolbar action',
    'area-monitor-drawing-cancel': 'transient area drawing toolbar action',
    'dev-badge': 'indicator, not an action',
    'debug-badge': 'indicator, not an action',
    'version-badge': 'indicator, not an action',
    ...Object.fromEntries([0, 1, 2, 3, 4, 5].flatMap(i => [
        [`legend-min-${i}`, 'road legend threshold input'], [`legend-max-${i}`, 'road legend threshold input']
    ]))
};
// Inline handlers in the sheets that are not commands, and why.
const NOT_COMMAND_HANDLERS = {
    openImagerySourceSettings: 'opens imagery source settings directly from the Layers sheet',
    hideBlocksList: 'closes the block list inside the sheet',
    detectRoadsUsingAI: 'button permanently disabled; the function does not exist',
    algorithmicRoads: 'button permanently disabled; the function does not exist'
};

describe('command registry shape', () => {
    it('has commands, each with at least one known surface', () => {
        expect(commands.length).toBeGreaterThan(50);
        expect(UiCommands.SURFACES).toContain('parcel-selection');
        expect(UiCommands.SURFACES).not.toContain('selection-tray');
        expect(commands.map(entry => entry.id)).not.toContain('selection.propose');
        for (const entry of commands) {
            expect(entry.surfaces.length, `${entry.id} has no surface`).toBeGreaterThan(0);
            for (const surface of entry.surfaces) {
                expect(UiCommands.SURFACES, `${entry.id}: unknown surface ${surface}`).toContain(surface);
            }
        }
    });

    it('gives every command a unique id and the fields the surfaces render', () => {
        const ids = commands.map(entry => entry.id);
        expect(new Set(ids).size, 'duplicate command ids').toBe(ids.length);
        for (const entry of commands) {
            expect(typeof entry.group, entry.id).toBe('string');
            expect(typeof entry.labelKey, entry.id).toBe('string');
            expect(entry.fallbackLabel, entry.id).toBeTruthy();
            expect(typeof entry.run, entry.id).toBe('function');
            expect(typeof entry.when, entry.id).toBe('function');
            expect(entry.icon, entry.id).toMatch(/^(fas (fa|cb-icon)-[a-z0-9-]+|cb-icon-track)$/);
        }
    });

    it('uses only icons the vendored Font Awesome 6.4 has', () => {
        const css = fs.readFileSync(path.join(FRONTEND, 'vendor/fontawesome-6.4.0/css/all.min.css'), 'utf8');
        const primitives = fs.readFileSync(path.join(FRONTEND, 'css/primitives.css'), 'utf8');
        for (const entry of commands) {
            if (entry.icon === 'cb-icon-track') continue;
            const name = entry.icon.split(' ')[1];
            // Concept icons (design, plan, agreement) are defined once in primitives.css.
            if (name.startsWith('cb-icon-')) { expect(primitives.includes(`.${name}::before`), `${entry.id}: ${name}`).toBe(true); continue; }
            expect(css.includes(`.${name}:before`) || css.includes(`.${name},`), `${entry.id}: ${name}`).toBe(true);
        }
    });

    it('has every label translated in all four locales', () => {
        for (const entry of commands) {
            for (const lang of LANGS) {
                const value = lookup(dictionaries[lang], entry.labelKey);
                expect(typeof value, `${lang}: ${entry.labelKey} (${entry.id})`).toBe('string');
                expect(value.length, `${lang}: ${entry.labelKey}`).toBeGreaterThan(0);
            }
        }
    });
});

describe('rehoused sidebar controls', () => {
    it('lists each control once', () => {
        const ids = UiCommands.REHOUSED_CONTROL_IDS;
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('keeps every control id in index.html, exactly once', () => {
        for (const id of UiCommands.REHOUSED_CONTROL_IDS) {
            const count = indexHtml.split(`id="${id}"`).length - 1;
            expect(count, `#${id} in index.html`).toBe(1);
        }
    });

    it('routes Activity palette commands to the selected panel view', () => {
        const openActivityPanel = vi.fn();
        const ctx = { global: { openActivityPanel } };
        UiCommands.runCommand('activity.events', ctx);
        UiCommands.runCommand('activity.actors', ctx);
        expect(openActivityPanel.mock.calls).toEqual([[{ view: 'events' }], [{ view: 'actors' }]]);
    });

    it('backs every command that drives a control with a control that exists', () => {
        for (const entry of commands.filter(c => c.control)) {
            expect(indexHtml, `${entry.id} -> #${entry.control}`).toContain(`id="${entry.control}"`);
        }
    });

    it('keeps the selectors existing code uses to find sidebar controls', () => {
        expect(openingTags(shellHtml, 'input').filter(tag => /class="ownership-type-checkbox"/.test(tag))).toHaveLength(4);
        expect(shellHtml).toContain('data-site-intro-open');
        for (const handler of ['countBlocks()', 'animateFloodfillFromSelected()', 'clearBlocks()']) {
            expect(shellHtml, `updateBlockButtonStates finds button[onclick="${handler}"]`).toContain(`onclick="${handler}"`);
        }
        expect(UiCommands.SURFACES).not.toContain('tools');
        expect(UiCommands.SURFACES).toContain('measurement');
    });

    it('keeps direct imagery and photo-view controls wired to their view handlers', () => {
        expect(parcelSourceSettingsSource).toContain("root.openImagerySourceSettings = () => api.open(root, 'imagery');");
        expect(shellHtml).not.toContain('id="aerial-city-visible"');
        expect(photorealParcelsSource).toContain("toggle?.addEventListener('change', onToggle)");
        expect(indexHtml).not.toContain('id="photo-parcel-selection"');
        expect(photorealParcelsSource).not.toContain("element.addEventListener('click'");
    });

    it('turns every interactive control in the sheets into a command, or says why not', () => {
        const byControl = new Set(commands.map(c => c.control).filter(Boolean));
        const calls = new Set(commands.map(c => c.run.calls).filter(Boolean));
        const uncovered = [];
        for (const tagName of ['button', 'input', 'select']) {
            for (const tag of openingTags(shellHtml, tagName)) {
                const id = attr(tag, 'id');
                if (id && (byControl.has(id) || NOT_COMMANDS[id])) continue;
                if (tagName === 'button' && attr(tag, 'data-sheet-target') !== null) continue; // shell buttons
                if (tagName === 'button' && attr(tag, 'data-open-mode') !== null) continue; // contextual shortcuts to a map view
                if (tagName === 'button' && attr(tag, 'data-sheet-close') !== null) continue;
                // Update Reload is contextual and uses the guarded release-notice action.
                if (tagName === 'button' && attr(tag, 'data-app-update-reload') !== null) continue;
                if (tagName === 'button' && attr(tag, 'data-activity-view') !== null) continue; // Activity panel tabs
                if (tagName === 'button' && attr(tag, 'data-agent-city-source') !== null) continue; // Agent city source switch
                if (tagName === 'button' && attr(tag, 'data-read-source-choice') !== null) continue; // Parcel source mode segmented control
                if (tagName === 'button' && commands.some(c => c.id === attr(tag, 'data-command'))) continue;
                if (tagName === 'button' && attr(tag, 'data-site-intro-open') !== null) {
                    if (commands.some(c => c.id === 'settings.siteIntro')) continue;
                }
                const handler = attr(tag, 'onclick') || '';
                const names = handler.match(/[A-Za-z_$][\w$]*/g) || [];
                if (names.some(name => calls.has(name) || NOT_COMMAND_HANDLERS[name])) continue;
                uncovered.push(tag.slice(0, 120));
            }
        }
        expect(uncovered, 'controls with no command').toEqual([]);
    });
});

describe('availability and search', () => {
    const fakeCtx = (unavailable = []) => ({
        global: {},
        isControlAvailable: id => !unavailable.includes(id)
    });

    it('commandsFor keeps a surface to its commands and respects when()', () => {
        const measurement = UiCommands.commandsFor('measurement', fakeCtx()).map(c => c.id);
        expect(measurement).toContain('tools.measure');
        expect(measurement).not.toContain('layers.parcels');

        const withoutMeasure = UiCommands.commandsFor('measurement', fakeCtx(['measureButton'])).map(c => c.id);
        expect(withoutMeasure).not.toContain('tools.measure');
        expect(withoutMeasure).toContain('tools.pinpoint');
    });

    it('keeps Activity views on Activity and Run simulation on Settings', () => {
        const activity = UiCommands.commandsFor('activity', fakeCtx()).map(c => c.id);
        expect(activity).toEqual(expect.arrayContaining(['activity.events', 'activity.actors']));
        expect(activity.filter(id => id.startsWith('game.'))).toEqual([]);
        expect(UiCommands.SURFACES).not.toContain('game');
        const settings = UiCommands.commandsFor('settings', fakeCtx()).map(c => c.id);
        expect(settings).toEqual(expect.arrayContaining(['game.run', 'settings.statusLog']));
        // Every other simulation control is on the simulation bar; New game stays in the palette.
        expect(settings.filter(id => id.startsWith('game.'))).toEqual(['game.run']);
        const palette = UiCommands.commandsFor('palette', fakeCtx()).map(c => c.id);
        expect(palette).toEqual(expect.arrayContaining(['activity.events', 'activity.actors', 'game.run', 'game.new', 'settings.statusLog']));
        expect(UiCommands.findCommand('game.run').run.calls).toBe('runSimulation');
        // A city that hides the game section loses the simulation but retains Activity views.
        const noGame = { ...fakeCtx(), isSectionHidden: section => section === 'game' };
        const withoutGame = UiCommands.commandsFor('settings', noGame).map(c => c.id);
        expect(withoutGame).toEqual(expect.arrayContaining(['settings.statusLog']));
        expect(withoutGame.filter(id => id.startsWith('game.'))).toEqual([]);
        expect(UiCommands.commandsFor('activity', noGame).map(c => c.id))
            .toEqual(expect.arrayContaining(['activity.events', 'activity.actors']));
    });

    // One Parcel blocks section: blocks from OSM roads in every city, blocks formed from cadastral
    // parcels only where the city has them (their checkbox is hidden by the parcelBlocks feature).
    it('keeps OSM blocks in a city without cadastral blocks and drops the cadastral block commands', () => {
        const cadastral = ['blocks.reform', 'blocks.fromSelected', 'blocks.list'];
        const withCadastre = { ...fakeCtx(), mode: '2d' };
        const noCadastre = { ...withCadastre, isControlAvailable: id => id !== 'parcelBlocksCheckbox' && id !== 'showBlockListButton' };
        for (const id of ['blocks.reform', 'blocks.fromSelected']) expect(UiCommands.isAvailable(id, withCadastre), id).toBe(true);
        expect(UiCommands.findCommand('blocks.fromSelected').surfaces).toEqual(['layers', 'palette']);
        expect(UiCommands.commandsFor('parcel-selection', { ...withCadastre, selection: { active: true, count: 2 } }).map(c => c.id)).not.toContain('blocks.fromSelected');
        for (const id of cadastral) expect(UiCommands.isAvailable(id, noCadastre), id).toBe(false);
        expect(UiCommands.isAvailable('urbanBlocks.refresh', noCadastre)).toBe(true);
    });

    it('dispatches the Actors command across all map modes, including cities that hide simulation', () => {
        const command = UiCommands.findCommand('activity.actors');
        expect(command.surfaces).toContain('activity');
        expect(command.modes).toBeUndefined();
        const global = { openActivityPanel: vi.fn() };
        for (const mode of ['2d', 'model', 'photo']) {
            const ctx = { mode, global };
            expect(UiCommands.isAvailable('activity.actors', ctx), mode).toBe(true);
            UiCommands.runCommand('activity.actors', ctx);
            expect(global.openActivityPanel).toHaveBeenCalledTimes(1);
            expect(global.openActivityPanel).toHaveBeenCalledWith({ view: 'actors' });
            global.openActivityPanel.mockClear();
        }
        const noSimulation = {
            mode: '2d', global,
            isSectionHidden: section => section === 'game'
        };
        expect(UiCommands.isAvailable('activity.actors', noSimulation)).toBe(true);
        UiCommands.runCommand('activity.actors', noSimulation);
        expect(global.openActivityPanel).toHaveBeenCalledTimes(1);
        expect(global.openActivityPanel).toHaveBeenCalledWith({ view: 'actors' });
    });

    it('keeps watched-area access available in every map mode and reveals its inline list', () => {
        const list = UiCommands.findCommand('areaMonitor.list');
        expect(list.surfaces).toContain('activity');
        expect(list.modes).toEqual(['2d', '3d', 'photo']);
        expect(UiCommands.REHOUSED_CONTROL_IDS).not.toContain('areaMonitorListButton');
        for (const mode of ['2d', '3d', 'photo']) {
            const ctx = { mode, global: {}, isControlAvailable: id => id === 'activity-watched-areas-list', revealControl: vi.fn() };
            expect(UiCommands.isAvailable('areaMonitor.list', ctx)).toBe(true);
            UiCommands.runCommand('areaMonitor.list', ctx);
            expect(ctx.revealControl).toHaveBeenCalledWith('activity-watched-areas-list');
        }
    });

    // The area monitor traces the Roads section's government road plan; it has no toggle of its own.
    it('offers the government road plan once, as a Layers toggle', () => {
        expect(UiCommands.findCommand('layers.governmentRoadPlan').surfaces).toContain('layers');
        expect(UiCommands.findCommand('areaMonitor.cityPlan')).toBeFalsy();
    });

    it('keeps map sources with their display controls and diagnostics in Settings', () => {
        const layers = UiCommands.commandsFor('layers', fakeCtx()).map(c => c.id);
        const settings = UiCommands.commandsFor('settings', fakeCtx()).map(c => c.id);
        expect(layers).toEqual(expect.arrayContaining([
            'settings.parcelSourceSettings', 'settings.baseMap', 'parcels.refresh'
        ]));
        expect(UiCommands.commandsFor('planning', fakeCtx()).map(c => c.id)).toContain('settings.buildingSourceSettings');
        expect(settings).toContain('parcels.coverage');
        expect(settings).not.toContain('settings.dataSource');
        expect(settings).not.toContain('parcels.refresh');
        const model = { mode: 'model', global: {} };
        for (const id of ['parcels.coverage', 'parcels.refresh', 'settings.dataSource', 'settings.baseMap']) {
            expect(UiCommands.supportsMode(id, model), id).toBe(false);
        }
    });

    it('treats a throwing when() as unavailable instead of breaking the surface', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => { });
        const ctx = { global: {}, isControlAvailable: () => { throw new Error('boom'); } };
        expect(UiCommands.commandsFor('layers', ctx).map(c => c.id)).not.toContain('layers.parcels');
        expect(UiCommands.commandsFor('settings', ctx).map(c => c.id)).toContain('settings.siteIntro'); // no when() of its own
        warn.mockRestore();
    });

    it('ranks an exact label first, then prefixes, then word starts, then substrings', () => {
        expect(UiCommands.searchCommands('measure', fakeCtx(), tEn)[0].id).toBe('tools.measure');
        const mea = UiCommands.searchCommands('mea', fakeCtx(), tEn).map(c => c.id);
        expect(mea[0]).toBe('tools.measure');
        expect(mea).toContain('tools.clearMeasurements');
        expect(mea.indexOf('tools.clearMeasurements')).toBeGreaterThan(mea.indexOf('tools.measure'));
        expect(UiCommands.searchCommands('parcel ids', fakeCtx(), tEn)[0].id).toBe('layers.parcelIds');
    });

    it('lists a group\'s commands before a mid-word label hit ("act" → Activity before "Contact")', () => {
        const ranked = UiCommands.rankCommands('act', fakeCtx(), tEn);
        const firstActivity = ranked.findIndex(item => item.entry.group === 'activity');
        const contact = ranked.findIndex(item => /contact/i.test(item.label));
        expect(firstActivity).toBeGreaterThanOrEqual(0);
        expect(contact).toBeGreaterThan(firstActivity);
        // A raw key from a translator without the group string never matches its key words.
        expect(UiCommands.rankCommands('palette', fakeCtx(), key => key).every(item => !/^layers\./.test(item.entry.id))).toBe(true);
    });

    it('searches the translated label, accent-insensitively, and falls back to English', () => {
        const tHr = key => lookup(dictionaries.hr, key) ?? key;
        expect(UiCommands.searchCommands('podloga', fakeCtx(), tHr).map(c => c.id)).toContain('settings.baseMap');
        expect(UiCommands.searchCommands('drzavne', fakeCtx(), tHr).map(c => c.id)).toContain('layers.ownership.government');
        const noTranslations = key => key;
        expect(UiCommands.searchCommands('base map', fakeCtx(), noTranslations)[0].id).toBe('settings.baseMap');
    });

    it('matches by id when the label does not, and leaves out what is unavailable', () => {
        expect(UiCommands.searchCommands('areaMonitor.list', fakeCtx(), tEn).map(c => c.id)).toEqual(['areaMonitor.list']);
        expect(UiCommands.searchCommands('measure', fakeCtx(['measureButton']), tEn).map(c => c.id)).not.toContain('tools.measure');
        expect(UiCommands.searchCommands('zzzz-no-such-thing', fakeCtx(), tEn)).toEqual([]);
    });

    it('shares the 2D capability rule across command listing, ranking, and execution', () => {
        const model = { mode: 'model', global: { isThreeModeActive: () => true } };
        for (const id of ['stations.road', 'site.draw', 'tools.measure', 'parcel.propose', 'selection.useAsSite']) {
            expect(UiCommands.supportsMode(id, model), id).toBe(false);
            expect(UiCommands.isAvailable(id, model), id).toBe(false);
            expect(UiCommands.rankCommands(id, model, tEn).map(item => item.entry.id)).not.toContain(id);
            expect(UiCommands.runCommand(id, model), id).toBe(false);
        }
        const browse3d = { ...model, global: { showAllProposalsModal: vi.fn(), openBetsSheet: vi.fn(), openActivityPanel: vi.fn() } };
        for (const id of ['proposals.list', 'bets.open', 'activity.events']) {
            expect(UiCommands.isAvailable(id, browse3d), id).toBe(true);
        }
    });

    it('requires parcel or open-ground context for global station placement', () => {
        const global = { startTransitStationPlacement: vi.fn() };
        expect(UiCommands.isAvailable('stations.road', { mode: '2d', global })).toBe(false);
        const onParcel = { mode: '2d', global, parcel: { parcelId: 'p-1', isRoad: false } };
        expect(UiCommands.isAvailable('stations.road', onParcel)).toBe(true);
        UiCommands.runCommand('stations.road', onParcel);
        expect(global.startTransitStationPlacement).toHaveBeenCalledWith('bus');
    });

    it('requires the track station chooser and dispatches it from parcel context', () => {
        const global = { chooseTrackStationType: vi.fn() };
        const onParcel = { mode: '2d', global, parcel: { parcelId: 'p-1' } };
        expect(UiCommands.isAvailable('stations.track', { mode: '2d', global: { startTransitStationPlacement: vi.fn() }, parcel: onParcel.parcel })).toBe(false);
        expect(UiCommands.isAvailable('stations.track', onParcel)).toBe(true);
        UiCommands.runCommand('stations.track', onParcel);
        expect(global.chooseTrackStationType).toHaveBeenCalledOnce();
    });

    it('keeps Use as site dispatch behind an active, nonempty selection gate', () => {
        const startFromSelection = vi.fn();
        const global = { SiteTool: { isActive: () => false, startFromSelection } };
        const ctx = { mode: '2d', global, selection: { active: false, count: 0 } };
        expect(UiCommands.isAvailable('selection.useAsSite', ctx)).toBe(false);
        expect(UiCommands.runCommand('selection.useAsSite', ctx)).toBe(false);
        expect(startFromSelection).not.toHaveBeenCalled();
    });

    it('honors explicit data-map-modes on control containers while a sheet is closed', () => {
        const sheet = {
            style: { display: 'none' },
            parentElement: null,
            classList: { contains: name => name === 'map-sheet' },
            getAttribute: () => null
        };
        const section = {
            style: {}, parentElement: sheet,
            classList: { contains: () => false },
            getAttribute: name => name === 'data-map-modes' ? '2d' : null
        };
        const control = {
            disabled: false,
            style: {},
            parentElement: section,
            classList: { contains: () => false },
            getAttribute: () => null,
            hasAttribute: () => false
        };
        const body = { classList: { contains: () => false } };
        sheet.parentElement = body;
        const doc = { body, getElementById: id => id === 'measureButton' ? control : null };
        const win = { document: doc, __mapModeState: { desired: 'model' } };
        const ctx = UiCommands.createBrowserContext(win);
        expect(ctx.mode).toBe('model');
        expect(ctx.isControlAvailable('measureButton')).toBe(false);
        expect(ctx.controlUnavailableReason('measureButton')).toBe('disabledIn3D');
        section.getAttribute = name => name === 'data-map-modes' ? '2d model photo' : null;
        expect(ctx.isControlAvailable('measureButton')).toBe(true);
    });
});

describe('running commands', () => {
    it('calls the existing global, with its arguments', () => {
        const showAllProposalsModal = vi.fn();
        const openActivityPanel = vi.fn();
        const ctx = { global: { showAllProposalsModal, openActivityPanel } };
        UiCommands.runCommand('proposals.list', ctx);
        UiCommands.runCommand('activity.events', ctx);
        expect(showAllProposalsModal).toHaveBeenCalledOnce();
        expect(openActivityPanel).toHaveBeenCalledOnce();
        expect(openActivityPanel).toHaveBeenCalledWith({ view: 'events' });
    });

    it('drives the rehoused control: clicks toggles and buttons, reveals inputs', () => {
        const clickControl = vi.fn();
        const revealControl = vi.fn();
        const ctx = { global: {}, clickControl, revealControl };
        UiCommands.runCommand('layers.parcels', ctx);
        UiCommands.runCommand('tools.measure', ctx);
        UiCommands.runCommand('settings.baseMap', ctx);
        expect(clickControl.mock.calls).toEqual([['parcelsCheckbox'], ['measureButton']]);
        expect(revealControl).toHaveBeenCalledWith('tile-source-select');
    });

    it('opens parcel source settings from the shortcut palette command', () => {
        const clickControl = vi.fn();
        const entry = UiCommands.findCommand('settings.parcelSourceSettings');
        expect(entry.surfaces).toContain('palette');
        expect(entry.control).toBe('parcel-source-settings-button');
        UiCommands.runCommand(entry.id, { global: {}, clickControl });
        expect(clickControl).toHaveBeenCalledWith('parcel-source-settings-button');
    });

    it('fails loudly when the global it needs is missing', () => {
        expect(() => UiCommands.runCommand('blocks.reform', { global: {} })).toThrow(/countBlocks/);
        expect(() => UiCommands.runCommand('no.such.command', { global: {} })).toThrow(/unknown command/);
    });
});

describe('the floating shell', () => {
    it('provides one Activity panel with accessible view tabs and moves diagnostics to Settings', () => {
        const activity = shellHtml.slice(shellHtml.indexOf('id="activity-sheet"'), shellHtml.indexOf('id="settings-sheet"'));
        expect(activity).toContain('id="activity-panel-expand"');
        expect(activity).toContain('data-i18n-key="activityPanel.expand"');
        expect(activity).toContain('id="activity-panel-controls"');
        expect(activity).toContain('id="activity-panel-status" role="status"');
        expect(activity).toContain('id="activity-panel-scope"');
        expect(activity).toContain('id="activity-events-pane"');
        expect(activity).toContain('id="activity-actors-pane"');
        expect(activity).toContain('id="activity-watched-pane"');
        expect(activity).not.toContain('id="activity-feed"');
        expect(activity).not.toContain('id="activity-explorer-button"');
        expect(activity).not.toContain('id="activity-agents-button"');
        expect(activity).not.toContain('id="run-simulation-button"');
        expect(activity).not.toContain('id="status-log-expanded"');
        expect(shellHtml).toContain('data-i18n-key="activityPanel.diagnostics"');
        expect(shellHtml).toContain('id="run-simulation-button"');
        expect(shellHtml).toContain('id="status-log-expanded"');
    });

    it('wires every shell button to a sheet that exists', () => {
        const sheets = new Set(openingTags(shellHtml, 'section')
            .filter(tag => (attr(tag, 'class') || '').split(/\s+/).includes('map-sheet')).map(tag => attr(tag, 'id')));
        expect([...sheets].sort()).toEqual(['activity-sheet', 'bets-sheet', 'chat-sheet', 'compare-sheet', 'layers-sheet', 'market-sheet', 'measurement-sheet', 'planning-views', 'proposals-sheet', 'settings-sheet', 'sun-sheet']);
        const triggers = openingTags(shellHtml, 'button').filter(tag => attr(tag, 'data-sheet-target') !== null);
        expect(new Set(triggers.map(tag => attr(tag, 'data-sheet-target')))).toEqual(sheets);
        for (const tag of triggers) {
            const target = attr(tag, 'data-sheet-target');
            expect(sheets.has(target), target).toBe(true);
            expect(attr(tag, 'aria-controls')).toBe(target);
            expect(attr(tag, 'aria-expanded')).toBe('false');
        }
    });

    it('leaves the hooks later phases mount into', () => {
        expect(indexHtml).toContain('id="map-search-slot"');
        expect(indexHtml).not.toContain('selection-tray');
    });

    it('opens a popover below a top button and above a bottom one, aligned to its side', () => {
        const viewport = { width: 1200, height: 800 };
        const topRight = MapShell.placePopover({ top: 10, bottom: 50, left: 1100, right: 1140, width: 40, height: 40 }, viewport);
        expect(topRight).toMatchObject({ top: 58, bottom: null, right: 60, left: null, maxHeight: 732 });
        const bottomLeft = MapShell.placePopover({ top: 736, bottom: 776, left: 10, right: 210, width: 200, height: 40 }, viewport);
        expect(bottomLeft).toMatchObject({ top: null, bottom: 72, left: 10, right: null, maxHeight: 718 });
    });

    // The middle button of the bottom dock sits on the viewport's midline; its sheet used to hang
    // off the button's left edge, 70 px off centre. With the sheet's width known it is centred on
    // the button, and clamped to the viewport margin when it would not fit.
    it('centres a popover on a button that straddles the midline, when it knows the width', () => {
        const viewport = { width: 1440, height: 900 };
        const dock = { top: 844, bottom: 896, left: 620, right: 820, width: 200, height: 52 };
        expect(MapShell.placePopover(dock, viewport, { width: 340 })).toMatchObject({ left: 550, right: null, bottom: 64 });
        expect(MapShell.placePopover(dock, viewport, { width: 480 })).toMatchObject({ left: 480, right: null });
        const narrow = { top: 844, bottom: 896, left: 200, right: 300, width: 100, height: 52 };
        expect(MapShell.placePopover(narrow, { width: 500, height: 900 }, { width: 480 })).toMatchObject({ left: 10 });
        // Without a width the old left-alignment stands.
        expect(MapShell.placePopover(dock, viewport)).toMatchObject({ left: 620, right: null });
    });

    it('never gives a popover less than a usable height', () => {
        const cramped = MapShell.placePopover({ top: 20, bottom: 60, left: 10, right: 50, width: 40, height: 40 }, { width: 400, height: 100 });
        expect(cramped.maxHeight).toBe(120);
    });

    // A press on the map folds the sheet away; a press inside a dialog opened on top of the sheet
    // (the stake dialog, the wallet picker) must not, or a bet lands the person back on the bare map.
    it('closes the sheet on an outside press, but not while a dialog is open on top of it', () => {
        const node = (inside = []) => ({ contains: other => inside.includes(other), closest: () => null });
        const target = node();
        const sheet = node([target]);
        const trigger = node([target]);
        const sheetButton = { contains: () => false, closest: selector => (selector === '[data-sheet-target]' ? {} : null) };
        const map = node();
        expect(MapShell.pointerDownClosesSheet({ sheet: node(), trigger: null, target: map, blockingDialogOpen: false })).toBe(true);
        expect(MapShell.pointerDownClosesSheet({ sheet, trigger: null, target, blockingDialogOpen: false })).toBe(false);
        expect(MapShell.pointerDownClosesSheet({ sheet: node(), trigger, target, blockingDialogOpen: false })).toBe(false);
        expect(MapShell.pointerDownClosesSheet({ sheet: node(), trigger: null, target: sheetButton, blockingDialogOpen: false })).toBe(false);
        expect(MapShell.pointerDownClosesSheet({ sheet: node(), trigger: null, target: map, blockingDialogOpen: true })).toBe(false);
        expect(MapShell.pointerDownClosesSheet({ sheet: null, trigger: null, target: map, blockingDialogOpen: false })).toBe(false);
    });
});

describe('the sidebar is gone', () => {
    function walk(dir, out = []) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['vendor', 'node_modules', 'i18n'].includes(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full, out);
            else if (/\.(js|html|css)$/.test(entry.name)) out.push(full);
        }
        return out;
    }

    it('has no #sidebar, toggleSidebar() or setSidebarDisabled() anywhere in the frontend', () => {
        const offenders = [];
        for (const file of walk(FRONTEND)) {
            const text = fs.readFileSync(file, 'utf8');
            for (const needle of ['id="sidebar"', 'toggleSidebar(', 'setSidebarDisabled(', "getElementById('sidebar')", '#sidebar']) {
                // #sidebar-… ids (e.g. #sidebar-scrollable-content) are gone too; other *-sidebar ids
                // (#blockify-sidebar) are unrelated dialogs.
                if (text.includes(needle)) offenders.push(`${path.relative(FRONTEND, file)}: ${needle}`);
            }
        }
        expect(offenders).toEqual([]);
    });
});

describe('editing a design locks the controls that start another task', () => {
    const LOCKED_TITLE = 'Not available while you are editing — finish or cancel first';

    it('counts an on-map editor, road or track drawing and site drawing as editing', () => {
        const body = classes => ({ classList: { contains: name => classes.includes(name) } });
        expect(MapShell.isEditingDesign({ document: { body: body([]) } })).toBe(false);
        expect(MapShell.isEditingDesign({ roadDrawingMode: true, document: { body: body([]) } })).toBe(true);
        expect(MapShell.isEditingDesign({ __mapEditLock: { isHeld: () => true }, document: { body: body([]) } })).toBe(true);
        expect(MapShell.isEditingDesign({ __mapEditLock: { isHeld: () => false }, document: { body: body(['site-tool-drawing']) } })).toBe(true);
        // Drawing a watch area is not a design.
        expect(MapShell.isEditingDesign({ document: { body: body(['area-monitor-drawing-active']) } })).toBe(false);
    });

    // A fake element: attributes, a class list, and `disabled` only when it is a real control.
    function control({ control: isControl, title = null, tabindex = null, disabled = false }) {
        const attributes = new Map();
        if (title !== null) attributes.set('title', title);
        if (tabindex !== null) attributes.set('tabindex', tabindex);
        const classes = new Set();
        const el = {
            attributes,
            classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
            hasAttribute: name => attributes.has(name),
            getAttribute: name => (attributes.has(name) ? attributes.get(name) : null),
            setAttribute: (name, value) => attributes.set(name, String(value)),
            removeAttribute: name => attributes.delete(name)
        };
        if (isControl) el.disabled = disabled;
        return el;
    }

    it('greys a button out (disabled, never hidden) and gives back what it had', () => {
        const button = control({ control: true, title: 'Proposals' });
        MapShell.setEditLocked(button, true, LOCKED_TITLE);
        expect(button.disabled).toBe(true);
        expect(button.classList.contains('is-edit-locked')).toBe(true);
        expect(button.getAttribute('aria-disabled')).toBe('true');
        expect(button.getAttribute('title')).toBe(LOCKED_TITLE);
        expect('hidden' in button).toBe(false);
        // A repaint while locked keeps the original state, not the locked one.
        MapShell.setEditLocked(button, true, LOCKED_TITLE);
        MapShell.setEditLocked(button, false, LOCKED_TITLE);
        expect(button.disabled).toBe(false);
        expect(button.classList.contains('is-edit-locked')).toBe(false);
        expect(button.hasAttribute('aria-disabled')).toBe(false);
        expect(button.getAttribute('title')).toBe('Proposals');
        expect(button.hasAttribute('data-edit-locked')).toBe(false);
    });

    it('takes the profile bubble (a div) out of the tab order and restores it', () => {
        const profile = control({ control: false, tabindex: '0' });
        MapShell.setEditLocked(profile, true, LOCKED_TITLE);
        expect(profile.getAttribute('tabindex')).toBe('-1');
        expect(profile.getAttribute('title')).toBe(LOCKED_TITLE);
        MapShell.setEditLocked(profile, false, LOCKED_TITLE);
        expect(profile.getAttribute('tabindex')).toBe('0');
        expect(profile.hasAttribute('title')).toBe(false);
    });

    it('locks the shell controls agreed for editing and leaves Layers, Buildings and massing and Measure', () => {
        expect([...MapShell.EDIT_LOCKED_CONTROLS].sort()).toEqual(
            ['activity-button', 'bets-button', 'map-navigation-toggle', 'market-button', 'proposals-button', 'settings-button', 'shareAppliedProposalsButton', 'username-display']);
        for (const id of ['layers-button', 'planning-views-button', 'compare-button', 'measurement-button']) {
            expect(MapShell.EDIT_LOCKED_CONTROLS).not.toContain(id);
        }
        for (const id of MapShell.EDIT_LOCKED_CONTROLS) expect(indexHtml).toContain(`id="${id}"`);
    });

    it('makes the commands behind the locked controls unavailable in the palette, and only while editing', () => {
        const editing = { mode: '2d', isEditing: () => true };
        const idle = { mode: '2d', isEditing: () => false };
        for (const id of ['proposals.list', 'bets.open', 'activity.events', 'settings.city', 'parcels.locate', 'world.open']) {
            expect(UiCommands.isAvailable(id, editing), id).toBe(false);
        }
        expect(UiCommands.isAvailable('bets.open', idle)).toBe(true);
        expect(UiCommands.isAvailable('settings.city', idle)).toBe(true);
        for (const id of ['tools.measure', 'settings.baseMap']) {
            expect(UiCommands.isAvailable(id, editing), id).toBe(true);
        }
    });
});
