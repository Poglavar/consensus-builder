// The shared banner card (frontend/js/ui/banner-stack.js) hides itself whenever none of its banners
// shows, so an emptied or CSS-hidden card never leaves its border as a line under the top row.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../../frontend/js/ui/banner-stack.js', import.meta.url), 'utf8');

function element(id) {
    return {
        id, hidden: false, children: [], style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
        appendChild(child) { this.children.push(child); return child; },
        getBoundingClientRect() { return { height: this.children.length * 40 + 2 }; }
    };
}

// One page: a map container, a body whose class hides some banners, and the observers the module
// registers, so a test can fire them the way the browser would.
function page() {
    const container = element('map-container');
    const body = { className: '' };
    const observers = [];
    const document = {
        body,
        createElement: () => element(''),
        getElementById: id => id === 'map-container' ? container
            : container.children.find(child => child.id === id) || null
    };
    const window = {
        document,
        // Mirrors the stylesheet rule body.ground-fallback-open #parcel-source-status { display: none }.
        getComputedStyle: el => ({ display: el.id === 'parcel-source-status' && body.className.includes('ground-fallback-open') ? 'none' : 'block' }),
        MutationObserver: function (callback) { this.observe = target => observers.push({ target, callback }); }
    };
    window.window = window;
    runInContext(source, createContext(window));
    const notify = target => observers.filter(o => o.target === target).forEach(o => o.callback());
    return { api: window.__BannerStack, container, body, notify };
}

describe('banner stack', () => {
    it('starts hidden and shows once a banner is mounted', () => {
        const { api, container } = page();
        const stack = api.ensure();
        expect(stack.hidden).toBe(true);
        const banner = element('explore-banner');
        api.mount(banner);
        expect(stack.hidden).toBe(false);
        expect(container.style.props['--cb-banner-stack-height']).toBe('50px');
    });

    it('hides the card while its only banner is hidden by a body class, and shows it again after', () => {
        const { api, container, body, notify } = page();
        api.mount(element('parcel-source-status'));
        const stack = api.ensure();
        expect(stack.hidden).toBe(false);

        body.className = 'ground-fallback-open';
        notify(body);
        expect(stack.hidden).toBe(true);
        expect(container.style.props['--cb-banner-stack-height']).toBe('0px');

        body.className = '';
        notify(body);
        expect(stack.hidden).toBe(false);
    });

    it('stays shown while any other banner still shows', () => {
        const { api, body, notify } = page();
        api.mount(element('parcel-source-status'));
        api.mount(element('building-source-status'));
        body.className = 'ground-fallback-open';
        notify(body);
        expect(api.ensure().hidden).toBe(false);
    });

    it('hides the card when every banner carries the hidden attribute', () => {
        const { api } = page();
        const banner = element('explore-banner');
        api.mount(banner);
        banner.hidden = true;
        api.measure();
        expect(api.ensure().hidden).toBe(true);
    });
});
