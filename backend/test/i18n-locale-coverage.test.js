// Locale coverage: every translation key the frontend references literally must exist in all four
// locales (i18n.t returns the KEY when one is missing, so a gap renders as "modal.common.close"
// instead of text and `t(k) || 'fallback'` never fires). Also guards locale values against Cyrillic
// look-alike letters mixed into Latin words (sr.json once had "Primеnjeno" with a Cyrillic е).

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testI18n } from './helpers/i18n.js';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend');
const LANGS = testI18n().getSupportedLanguages();
const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];

// Keys assembled at runtime (`prefix.${value}`) cannot be checked statically. Each such prefix must be
// listed here on purpose; a new dynamic call site with an unlisted prefix fails the test.
const DYNAMIC_KEY_PREFIXES = [
    'modal.lens.picker.memberKinds.', // lens-picker.js maps the directory's kinds to labels and explanations
    'sidebar.parcels.stateLand.stage.', // state-land.js STAGES; each stage has a key in every locale
    'planDialog.',
    'statDefinitions.',            // plan-stats.js: each figure's definition by its row key (DEFINITIONS)
    'lists.critics.',              // the picker shares the animal id across display and localized labels
    'squareCritic.',               // the Cat selects labels for results with and without building data
    'beaverCritic.',               // the Beaver labels opening outcomes and scenario controls
    'dogCritic.',                  // the Dog labels walking destinations, routes and gaps
    'hareCritic.',                 // the Hare labels riding coverage and the directional lane tiers
    'criticTour.',                 // each tour labels the current map target and route
    'sharedPlan.',
    'readSource.',                 // chain/read-source.js labels each of its SOURCES (server, chain, both)
    'readSource.describe.',        // ui/settings-panel.js describes each of the same SOURCES
    'structureEditor.tools.', // toolLabel's declared tool names are checked in every locale below
    'diagnostics.errors.',
    'diagnostics.ui.',
    'alerts.messages.',
    'designMemberships.',
    'clickStackRelations.',
    'clickStackNavigation.', // shared inspector page and object labels
    'pageHeader.',
    'parcelReport.',
    'feedback.',                  // feedback.js selects status messages from the registered feature dictionary
    'commandPalette.groups.',   // frontend-map-search.test.js checks every command group
    'commandPalette.reason.',   // and every reason, in all four locales
    'parcelSourceHealth.',      // source-health messages are assembled from a runtime failure kind
    'gameDialogs.log.',
    'gameDialogs.log.actions.', // activity-action-vocabulary.test.js checks every action type, all four locales
    'gameDialogs.log.row.',
    'gameDialogs.log.actors.',      // actor-explorer.test.js checks the real locale dictionaries
    'gameDialogs.log.actors.runStatus.',
    'gameDialogs.log.actors.entity.',
    'activityPanel.',             // Activity controls and notices share a runtime prefix
    'agreement.funding.apartments.', // agreement-boost.js apartmentText(key) names the apartment round's labels
    'landTake.',                   // freeform land-take review labels
    'imagerySources.',             // parcel-source-settings.js selects labels by source kind and preset
    'planningViews.constraint.',   // the source inspector names recorded numeric constraints
    'planningViews.resultStatus.', // source assessment outcomes are runtime values
    'planningViews.scenario.',     // scenario ids come from the planning source catalog
    'planningViews.use.',          // zone use keys from planning sources; planning-permitted-check.test.js checks each
    'planningViews.useGroup.',     // zone use groups, checked there too
    'planningViews.zoneStage.',    // zone stages (existing, planned); planning-item-labels.test.js checks each
    'planningViews.zoneReason.',   // coded zone reasons, checked there too
    'planningViews.condition.',    // coded conditions, checked there too
    'planningViews.compare.groups.', // three-compare.js optionGroups: today, plan, agreement, design
    'planningViews.buildingFact.', // agreement-dialog.js: a covered house's facts in the building card's words (building-facts.js factRow)
    'planningViews.eligibility.',  // agreement-dialog.js: the card's test labels and statuses (eligibility.js explain)
    'voting.ballotRules.',         // record-about.js: a vote's ballot rule by id (community-ballot-rules.test.js words every rule in every locale)
    'modal.corridor.compass.',
    'modal.corridor.laneTypes.',
    'modal.corridor.presetWidths.',
    'modal.corridorStructure.kinds.',

    'modal.roadWidth.proposalList.filters.goals.',
    'modal.roadWidth.proposalList.goalLabels.',
    'modal.roadWidth.proposalList.sort.',
    'modal.roadWidth.proposalList.typeLabels.',
    'modal.singleBuilding.',
    'bets.trade.', // bets-ui.js selects error messages from code → key mappings
    'bets.dialog.next.',  // bets-dialog.js: market-view.js lifecycle() nextKey (proposal-market-view.test.js pins the keys)
    'panel.proposal.market.state.', // and stateKey

    'panel.parcel.ownershipType.',
    'panel.road.',                  // corridor-import.js: the import chooser's format labels and hints (corridor-import.test.js pins the six formats)
    'proposalApproval.schemes.',        // approval-regimes.js templates: proposal-approval-regimes.test.js words every scheme
    'proposalApproval.rules.of.',       // approval-text.js: one noun per test kind (measure × class × scope)
    'proposalApproval.rules.meter.',
    'proposalApproval.regime.stages.',
    'proposalApproval.regime.families.',
    'proposalApproval.regime.basis.',
    'proposalApproval.dimensions.labels.',  // approval-text.js: one label, short and long value per scheme dimension
    'proposalApproval.dimensions.groups.',
    'proposalApproval.dimensions.values.',
    'proposalApproval.dimensions.stages.',
    'proposalApproval.dimensions.outcome.', // approval-setup.js: the outcome chart's Area / Value toggle
    'proposalDrafts.validation.issues.',
    'proposalDrafts.placement.',
    'parcelLayout.editor.validation.', // parcel-layout.js: the layout checks' messages by error code
    'proposals.roadDesignation.',
    'rowHouses.modal.',
    'sidebar.proposals.grainScore.',
    'status.messages.',
    'city.labels.',             // a configured city's name by id (frontend-map-search.test.js)
    'world.tier.'               // the four coverage tiers (frontend-map-search.test.js)
];

// Helpers that prepend a namespace to the key they are given, per file.
const PREFIXING_HELPERS = {
    'js/structure-geometry-editor.js': { fn: 't', prefix: 'structureEditor.' },
    'js/shared-plan-session.js': { fn: 't', prefix: 'sharedPlan.' },
    'js/property-asset-dialog.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/property-offer-dialog.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/property-offer-panel.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/property-market.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/property-offer-layer.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/building-ownership.js': { fn: 't', prefix: 'propertyOffer.' },
    'js/solana/property-offer-bridge.js': { fn: 't', prefix: 'propertyOffer.' },
};

// Call names that take a dotted string first but are not translation lookups.
const NON_TRANSLATION_CALL = /(^|\.)(add|set|get|has|delete|includes|startsWith|endsWith|indexOf|querySelector|querySelectorAll|getElementById|getItem|setItem|removeItem|require|fetch|log|warn|error|info|debug)$/;

function flatten(node, prefix = '', out = {}) {
    for (const [k, v] of Object.entries(node)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
        else out[key] = v;
    }
    return out;
}

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        // assets/parcel-adapters is minified build output (backend/scripts/build-browser-parcels.mjs) of
        // sources scanned here; its renamed calls (add → o) would read as translation lookups.
        if (['node_modules', 'vendor', 'lib', 'i18n', 'contracts', 'parcel-adapters'].includes(entry.name)) continue;
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p, out);
        else if (/\.(js|mjs|html)$/.test(entry.name) && !/\.min\./.test(entry.name)) out.push(p);
    }
    return out;
}

// JSON files are the only translation source, including feature and language-switcher copy.
const locales = Object.fromEntries(LANGS.map(lang => [lang,
    flatten(JSON.parse(fs.readFileSync(path.join(FRONTEND, 'i18n', `${lang}.json`), 'utf8')))
]));
const namespaces = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(FRONTEND, 'i18n/en.json'), 'utf8'))));

function hasKey(table, key) {
    if (key in table) return true;
    return PLURAL_FORMS.some(form => `${key}.${form}` in table);
}

function scanFrontend() {
    const literal = new Map();
    const dynamic = new Map();
    const record = (map, key, where) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(where);
    };
    const callRe = /(?<![\w$.])([A-Za-z_$][\w$.]*)\(\s*(['"])([A-Za-z][\w-]*(?:\.[\w-]+)+)\2\s*[,)]/g;
    const templateRe = /(?<![\w$.])([A-Za-z_$][\w$.]*)\(\s*`([A-Za-z][\w-]*(?:\.[\w-]+)*\.)\$\{/g;
    const attrRe = /data-i18n-key=["']([A-Za-z][\w-]*(?:\.[\w-]+)+)["']/g;

    for (const file of walk(FRONTEND)) {
        const rel = path.relative(FRONTEND, file);
        const src = fs.readFileSync(file, 'utf8');
        const lineOf = index => src.slice(0, index).split('\n').length;
        const prefixing = PREFIXING_HELPERS[rel];
        for (const m of src.matchAll(callRe)) {
            const [, fn, , rawKey] = m;
            if (NON_TRANSLATION_CALL.test(fn)) continue;
            const key = fn === 'tShare' ? 'modal.roadWidth.share.' + rawKey
                : prefixing && fn === prefixing.fn ? prefixing.prefix + rawKey : rawKey;
            if (!namespaces.has(key.split('.')[0])) continue;
            record(literal, key, `${rel}:${lineOf(m.index)}`);
        }
        for (const m of src.matchAll(attrRe)) record(literal, m[1], `${rel}:${lineOf(m.index)}`);
        for (const m of src.matchAll(templateRe)) {
            const [, fn, rawPrefix] = m;
            if (NON_TRANSLATION_CALL.test(fn)) continue;
            const prefix = prefixing && fn === prefixing.fn ? prefixing.prefix + rawPrefix : rawPrefix;
            if (!namespaces.has(prefix.split('.')[0])) continue;
            record(dynamic, prefix, `${rel}:${lineOf(m.index)}`);
        }
    }
    return { literal, dynamic };
}

const { literal, dynamic } = scanFrontend();

describe('i18n locale coverage', () => {
    it('finds a realistic number of literal keys (the scanner itself works)', () => {
        expect(literal.size).toBeGreaterThan(1000);
        expect(literal.has('panel.parcel.nft.checkFailedRetry')).toBe(true);
        expect(literal.has('structureEditor.tools.tree')).toBe(true);
    });

    for (const lang of LANGS) {
        it(`every literal key used in frontend code exists in ${lang}.json`, () => {
            const missing = [...literal.entries()]
                .filter(([key]) => !hasKey(locales[lang], key))
                .map(([key, where]) => `${key}  (${where.slice(0, 2).join(', ')})`);
            expect(missing).toEqual([]);
        });
    }

    it('every dynamic key prefix is explicitly allowlisted', () => {
        const unlisted = [...dynamic.entries()]
            .filter(([prefix]) => !DYNAMIC_KEY_PREFIXES.includes(prefix))
            .map(([prefix, where]) => `${prefix}  (${where[0]})`);
        expect(unlisted).toEqual([]);
    });

    it('every allowlisted dynamic prefix names a real subtree of en.json', () => {
        const dead = DYNAMIC_KEY_PREFIXES.filter(prefix => !Object.keys(locales.en).some(key => key.startsWith(prefix)));
        expect(dead).toEqual([]);
    });


    it('defines every dynamically selected structure editor tool in every locale', () => {
        const source = fs.readFileSync(path.join(FRONTEND, 'js/structure-geometry-editor.js'), 'utf8');
        const names = /function toolLabel\(tool\)\s*\{\s*const names = \{([^}]+)\}/.exec(source);
        expect(names).not.toBeNull();
        const tools = [...names[1].matchAll(/\b([a-z][a-zA-Z]*)\s*:/g)].map(match => match[1]);
        expect(tools.length).toBeGreaterThan(10);
        for (const lang of LANGS) for (const tool of tools) {
            const key = `structureEditor.tools.${tool}`;
            expect(locales[lang][key], `${lang}: ${key}`).toEqual(expect.any(String));
            expect(locales[lang][key].length, `${lang}: ${key}`).toBeGreaterThan(0);
        }
    });
    it('defines all proposal apply failure messages in every locale', () => {
        const keys = [
            'outsideCadastre', 'outsideSite', 'groundUnavailable', 'groundMissing', 'undeclared',
            'invalidGeometry', 'applyFailed', 'busy', 'storeUnavailable', 'notFound'
        ];
        for (const lang of LANGS) {
            for (const key of keys) {
                const value = locales[lang][`proposalApplyFailures.${key}`];
                expect(value, `${lang}: proposalApplyFailures.${key}`).toEqual(expect.any(String));
                expect(value.length).toBeGreaterThan(0);
            }
        }
    });

    it('defines dynamically selected planning and imagery labels in every locale', () => {
        const dynamicKeys = [
            ...['height', 'lotArea'].map(value => `planningViews.constraint.${value}`),
            ...['direct', 'literal', 'estimated', 'derived', 'assumed'].map(value => `planningViews.evidence.${value}`),
            ...['condition_failed', 'evidence_missing', 'existing_stock_estimate', 'geometry_failed', 'geometry_validated',
                'instrument_handoff', 'no_validated_candidate', 'procedure_required', 'route', 'unresolved_context',
                'unsupported_calculation', 'allowed', 'hearing', 'prohibited', 'overlay', 'nomention', 'clear', 'flagged']
                .map(value => `planningViews.resultStatus.${value}`),
            ...['family1', 'family2', 'family3', 'family4', 'accessory', 'plannedresidential', 'cached-calculation',
                'new-attached-multifamily'].map(value => `planningViews.scenario.${value}`),
            ...['title', 'intro', 'url', 'matched', 'retry', 'default', 'noAdapter', 'standard', 'presets', 'dguCoverage',
                'dgu2022', 'dgu2024', 'selectLayer', 'layer', 'unsupportedCrs'].map(value => `imagerySources.${value}`)
        ];
        for (const lang of LANGS) for (const key of dynamicKeys) {
            expect(hasKey(locales[lang], key), `${lang}: ${key}`).toBe(true);
        }
    });

    it('defines every dynamically selected diagnostic error and UI message in every locale', () => {
        const keys = Object.keys(locales.en).filter(key => key.startsWith('diagnostics.errors.') || key.startsWith('diagnostics.ui.'));
        expect(keys.length).toBeGreaterThan(20);
        const placeholders = value => [...String(value).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map(match => match[1]).sort();
        for (const lang of LANGS) for (const key of keys) {
            expect(hasKey(locales[lang], key), `${lang}: ${key}`).toBe(true);
            expect(placeholders(locales[lang][key]), `${lang}: ${key} placeholders`).toEqual(placeholders(locales.en[key]));
        }
    });

    it('every en key exists in hr, es and sr', () => {
        for (const lang of LANGS.filter(lang => lang !== 'en')) {
            const missing = Object.keys(locales.en).filter(key => !hasKey(locales[lang], key)
                // a plural form another language does not need (en one/other vs hr one/few/other)
                && !PLURAL_FORMS.some(form => key.endsWith(`.${form}`) && hasKey(locales[lang], key.slice(0, -form.length - 1))));
            expect({ lang, missing }).toEqual({ lang, missing: [] });
        }
    });
});

describe('i18n locale scripts', () => {
    const mixedWord = value => String(value).split(/[^\p{L}]+/u)
        .filter(word => /\p{Script=Cyrillic}/u.test(word) && /\p{Script=Latin}/u.test(word));

    it('detects a Cyrillic look-alike inside a Latin word', () => {
        expect(mixedWord('Primеnjeno')).toEqual(['Primеnjeno']);
        expect(mixedWord('Primenjeno')).toEqual([]);
    });

    for (const lang of LANGS) {
        it(`${lang}.json has no word mixing Cyrillic and Latin letters`, () => {
            const bad = Object.entries(locales[lang])
                .filter(([, value]) => typeof value === 'string' && mixedWord(value).length)
                .map(([key, value]) => `${key}: ${mixedWord(value).join(', ')}`);
            expect(bad).toEqual([]);
        });
    }
});
