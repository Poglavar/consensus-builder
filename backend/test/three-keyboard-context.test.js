// Unit and wiring tests for the 3D keyboard boundary. Unmodified keys belong exclusively to 3D
// while it is active, but browser shortcuts, text entry, and native controls must keep working.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { classifyThreeModeKeydown } = require('../../frontend/js/three-keyboard-context.js');
import { mapModeModelScripts, readFrontendIndex } from './helpers/map-mode-loader.mjs';

const indexSource = readFrontendIndex();
const modelScripts = mapModeModelScripts();
const threeModeSource = readFileSync(new URL('../../frontend/js/three-mode.js', import.meta.url), 'utf8');

describe('3D keyboard context', () => {
    it('blocks ordinary 2D shortcut keys only while 3D is active', () => {
        expect(classifyThreeModeKeydown({ active: false, key: 'r' })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'r' })).toBe('block-2d');
        expect(classifyThreeModeKeydown({ active: true, key: 'C' })).toBe('block-2d');
    });

    it('preserves browser modifiers and native 3D control interaction', () => {
        expect(classifyThreeModeKeydown({ active: true, key: 'r', metaKey: true })).toBe('block-2d-native');
        expect(classifyThreeModeKeydown({ active: true, key: 'c', metaKey: true, target: { tagName: 'INPUT' } })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'r', target: { tagName: 'SELECT' } })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'Enter', target: { tagName: 'BUTTON' } })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'Enter', target: { tagName: 'SUMMARY' } })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: ' ', target: { tagName: 'SUMMARY' } })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'r', target: { tagName: 'BUTTON' } })).toBe('block-2d');
        expect(classifyThreeModeKeydown({ active: true, key: 'Tab' })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'F5' })).toBe('pass');
    });

    it('lets a widget that marks itself [data-arrow-keys] move focus with the arrow keys, Home and End', () => {
        const inWidget = { tagName: 'BUTTON', closest: selector => (selector === '[data-arrow-keys]' ? {} : null) };
        const outside = { tagName: 'BUTTON', closest: () => null };
        for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
            expect(classifyThreeModeKeydown({ active: true, key, target: inWidget })).toBe('pass');
            expect(classifyThreeModeKeydown({ active: true, key, target: outside })).toBe('block-2d');
        }
        expect(classifyThreeModeKeydown({ active: true, key: 'r', target: inWidget })).toBe('block-2d');
    });

    it('routes Escape through the 3D-owned actions', () => {
        expect(classifyThreeModeKeydown({ active: true, key: 'Escape', walkPickActive: true, hasIsolation: true }))
            .toBe('cancel-walk');
        expect(classifyThreeModeKeydown({ active: true, key: 'Escape', hasIsolation: true }))
            .toBe('clear-isolation');
        expect(classifyThreeModeKeydown({ active: true, key: 'Escape' })).toBe('block-2d');
    });

    it('lets a sheet, dialog or overlay over 3D have the keyboard, and the palette shortcut through', () => {
        expect(classifyThreeModeKeydown({ active: true, key: 'Escape', overlayOpen: true })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'Escape', overlayOpen: true, walkPickActive: true })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'r', overlayOpen: true })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'k', metaKey: true })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'K', ctrlKey: true })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: 'k', ctrlKey: true, altKey: true })).toBe('block-2d-native');
        expect(classifyThreeModeKeydown({ active: true, key: 'k' })).toBe('block-2d');
        expect(classifyThreeModeKeydown({ active: true, key: '/' })).toBe('pass');
        expect(classifyThreeModeKeydown({ active: true, key: '/', ctrlKey: true })).toBe('block-2d-native');
        // three-mode.js feeds the open-overlay state from the shell.
        expect(threeModeSource).toMatch(/overlayOpen: !!\(document\.body\.classList\.contains\('map-sheet-open'\)/);
        expect(threeModeSource).toContain('window.MapShell.isBlockingDialogOpen()');
    });

    it('loads the policy through the model loader before 3D and installs a capture-phase boundary', () => {
        expect(indexSource).toMatch(/'js\/map-mode-loader\.js(\?[^']*)?'/);
        expect(modelScripts.indexOf('js/three-keyboard-context.js')).toBeGreaterThan(-1);
        expect(modelScripts.indexOf('js/three-keyboard-context.js'))
            .toBeLessThan(modelScripts.indexOf('js/three-mode.js'));
        expect(threeModeSource).toContain("window.addEventListener('keydown', handleThreeModeKeyboardContext, true);");
        expect(threeModeSource).toContain('evt.stopImmediatePropagation();');
    });
});
