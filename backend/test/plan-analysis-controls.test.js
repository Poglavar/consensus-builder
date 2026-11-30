import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { makeDocument } from './helpers/fake-dom.js';

const require = createRequire(import.meta.url);
const { critics } = require('../../frontend/js/ui/plan-analysis-controls.js');
const en = require('../../frontend/i18n/en.json');

it('describes only critics without runners and preserves critic names in each picker', () => {
    const doc = makeDocument();
    const win = { i18n: { t: key => key.split('.').reduce((node, part) => node[part], en) } };
    for (let i = 0; i < 2; i++) {
        const picker = critics(win, doc, () => ({}));
        doc.body.append(picker);
        const rooster = picker.querySelector('[data-critic-control="rooster"]');
        expect(rooster.querySelector('strong').textContent).toBe('Urban rooster');
        expect(rooster.querySelector('small').textContent).toBe('Parcel grain');
        for (const button of picker.querySelectorAll('button')) {
            const hint = button.querySelector('.lists-critics__hint');
            if (['owl', 'crow'].includes(button.dataset.criticControl)) {
                expect(button.disabled).toBe(true);
                expect(button.getAttribute('aria-label')).toBe(button.dataset.criticControl === 'owl' ? 'Owl Approval path' : 'Crow Street frontage');
                expect(hint.textContent).toBe('Coming soon');
                expect(doc.getElementById(button.getAttribute('aria-describedby'))).toBe(hint);
            } else {
                expect(hint).toBeNull();
                expect(button.hasAttribute('aria-label')).toBe(false);
                expect(button.disabled).toBe(false);
            }
        }
    }
});
