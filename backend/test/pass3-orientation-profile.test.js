// Focused regression tests for Pass 3 items 1-3:
// - Clean default planning view URLs (defaults omitted, non-default overrides written)
// - Native-name locale picker options (no flag/2-letter code soup)
// - Guest top-right pill omits disconnected wallet icon and uses Profile aria-label
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const FRONTEND = new URL('../../frontend/', import.meta.url);

describe('Pass 3: default planning view URL serialization', () => {
    it('omits default planning flags and writes only non-default overrides', () => {
        const sceneSrc = readFileSync(new URL('js/planning/scene.js', FRONTEND), 'utf8');
        const ctx = vm.createContext({ globalThis: {} });
        vm.runInContext(sceneSrc, ctx);
        const core = ctx.globalThis.PlanningScene;

        const syncUrl = (href, state) => {
            const url = new URL(href);
            url.searchParams.delete('planning');
            for (const [key, value] of Object.entries(core.settings(state))) {
                if (value === core.defaults[key]) url.searchParams.delete(key);
                else url.searchParams.set(key, value);
            }
            return url;
        };

        // Default state strips stale default query params while preserving city/at.
        const clean = syncUrl('https://urbangametheory.xyz/?city=zg&at=45.8,15.9,17&existing=off&permitted=ghost&proposed=solid', {});
        expect(clean.search).toBe('?city=zg&at=45.8%2C15.9%2C17');

        // Non-default overrides are kept; defaults stay omitted.
        const custom = syncUrl('https://urbangametheory.xyz/?city=zg&at=45.8,15.9,17', { existing: 'solid', zoningAreas: 'ghost' });
        expect(custom.searchParams.get('existing')).toBe('solid');
        expect(custom.searchParams.get('zoningAreas')).toBe('ghost');
        expect(custom.searchParams.has('permitted')).toBe(false);
        expect(custom.searchParams.has('proposed')).toBe(false);

        // Returning an override to default deletes it again.
        const reset = syncUrl(custom.href, { existing: 'off', zoningAreas: 'off' });
        expect(reset.searchParams.has('existing')).toBe(false);
        expect(reset.searchParams.has('zoningAreas')).toBe(false);
    });
});

describe('Pass 3: native locale labels & clean Guest pill', () => {
    function loadUserManagementHelpers() {
        const src = readFileSync(new URL('js/user-management.js', FRONTEND), 'utf8');
        const i18nSrc = readFileSync(new URL('js/i18n.js', FRONTEND), 'utf8');
        const win = {
            document: { documentElement: { setAttribute() {} }, addEventListener() {}, getElementById: () => null },
            location: { search: '', pathname: '/' },
            navigator: { languages: ['en-GB'] },
            addEventListener() {}
        };
        const ctx = vm.createContext({ window: win, self: win, document: win.document, location: win.location, navigator: win.navigator, URLSearchParams, console });
        vm.runInContext(i18nSrc, ctx);
        const shortFn = src.match(/function shortLocaleLabel[\s\S]*?\n\}/)[0];
        const renderFn = src.match(/function renderLanguageOptionsHtml[\s\S]*?\n\}/)[0];
        vm.runInContext(`
            const getI18nApiUM = () => window.i18n;
            const translateUM = (_k, fb) => fb;
            const escapeHtml = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
            ${shortFn}
            ${renderFn}
            window.__renderOptions = renderLanguageOptionsHtml;
        `, ctx);
        return { renderOptions: win.__renderOptions, src };
    }

    it('renders native language names with locale flag icons and no bare 2-letter codes', () => {
        const { renderOptions } = loadUserManagementHelpers();
        const html = renderOptions('hr-HR');
        expect(html).toContain('<span class="language-option-flag" aria-hidden="true">🇬🇧</span><bdi>English (UK)</bdi>');
        expect(html).toContain('<span class="language-option-flag" aria-hidden="true">🇺🇸</span><bdi>English (US)</bdi>');
        expect(html).toContain('<span class="language-option-flag" aria-hidden="true">🇭🇷</span><bdi>Hrvatski</bdi>');
        expect(html).toContain('<bdi>Русский</bdi>');
        expect(html).toContain('<bdi>العربية</bdi>');
        expect(html).toContain('data-language="hr-HR" aria-pressed="true"');
        expect(html).not.toContain('<bdi>EN</bdi>');
    });

    it('omits the disconnected wallet slash icon from the top-right Guest pill', () => {
        const { src } = loadUserManagementHelpers();
        const fn = src.match(/function updateUsernameDisplay\(\)[\s\S]*?\n\}/)[0];
        expect(fn).not.toContain('fa-link-slash');
        expect(fn).toContain("translateUM('modal.welcome.profileTitle', 'Profile')");
    });
});
