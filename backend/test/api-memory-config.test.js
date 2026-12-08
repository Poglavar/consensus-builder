// The API's V8 heap limit stays well under pm2's memory kill (ecosystem.config.cjs): without one, V8's
// ~4.2 GB default on prod let garbage pile up until pm2 killed the API at 1 GB (134 times by 2026-12-08).
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const api = require('../ecosystem.config.cjs').apps.find(app => app.name === 'consensus-builder-api');
const mb = value => {
    const [, n, unit] = String(value).match(/^(\d+(?:\.\d+)?)([KMG])?$/i);
    return Number(n) * ({ K: 1 / 1024, M: 1, G: 1024 }[(unit || 'M').toUpperCase()]);
};

describe('consensus-builder-api memory limits', () => {
    it('sets a V8 heap limit with at least 250 MB of headroom under max_memory_restart', () => {
        const flag = (api.node_args || []).find(arg => arg.startsWith('--max-old-space-size='));
        expect(flag).toBeDefined();
        const heapMb = Number(flag.split('=')[1]);
        expect(heapMb).toBeGreaterThanOrEqual(400);
        expect(mb(api.max_memory_restart) - heapMb).toBeGreaterThanOrEqual(250);
    });
});
