import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { makeDocument } from './helpers/fake-dom.js';

const labels = createRequire(import.meta.url)('../../frontend/js/ui/record-label.js');

describe('record labels', () => {
    it('shows the start and the end of a long identifier', () => {
        const a = 'bafkreigzhvzscl7hqnvp7hvqwcnygcn5z6aaktrtimg3swqod3xx6y32o4';
        expect(labels.label('Street vote', a)).toBe('Street vote · bafkreigzhvz…6y32o4');
        expect(labels.label(a, a)).toBe('bafkreigzhvz…6y32o4');
        expect(labels.shortId('local-7')).toBe('local-7');
        expect(labels.shortId('bafkreiabcdefghij123')).toBe('bafkreiabcdefghij123');
    });
    it('keeps the original identifier available without treating a title or identifier as HTML', () => {
        const id = '<img src=x onerror=bad()>abcdefgh';
        const badge = labels.badge(makeDocument(), id);
        expect(badge.textContent).toBe('<img src=x o…cdefgh');
        expect(badge.title).toBe(id);
        expect(badge.querySelector('img')).toBeNull();
        expect(labels.label('Same title', null)).toBe('Same title');
    });
    it('extends colliding ends only within the displayed collection', () => {
        const ids = ['bafkreiaaaaaaaaaa11112222abcdef', 'bafkreiaaaaaaaaaa33334444abcdef'];
        expect(labels.shortId(ids[0], ids)).toBe('bafkreiaaaaa…2222abcdef');
        expect(labels.shortId(ids[1], ids)).toBe('bafkreiaaaaa…4444abcdef');
        expect(labels.shortId(ids[0], [ids[0], ids[0]])).toBe('bafkreiaaaaa…abcdef');
        // Different starts already tell them apart.
        expect(labels.shortId('bafkreiaaaa1xxxxxxxxxxabcdef', ['bafkreiaaaa2xxxxxxxxxxabcdef'])).toBe('bafkreiaaaa1…abcdef');
    });
});
