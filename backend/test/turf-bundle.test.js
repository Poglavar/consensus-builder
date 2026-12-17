// The vendored turf bundle holds only the turf functions the frontend calls (scripts/build-turf-bundle.mjs): fails when
// the frontend calls one the bundle lacks, or when the bundle's turf or polygon-clipping is not what npm installs here.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { BUNDLE, turfNamesUsed } from '../../scripts/build-turf-bundle.mjs';

const require = createRequire(import.meta.url);

describe('vendored turf bundle', () => {
    it('has every turf function the frontend calls', () => {
        const bundle = require(BUNDLE);
        const used = turfNamesUsed();
        // The scan sees calls under any name: turf.area, turfApi.difference, api.destination.
        expect(used).toEqual(expect.arrayContaining(['area', 'difference', 'destination', 'lineSplit']));
        expect(used.filter(name => typeof bundle[name] !== 'function')).toEqual([]);
    });

    it('carries the turf and polygon-clipping the backend installs', () => {
        const turf = require('@turf/turf/package.json').version;
        const clipping = require('polygon-clipping/package.json').version;
        expect(readFileSync(BUNDLE, 'utf8').slice(0, 200)).toContain(`@turf/turf ${turf} (`);
        expect(readFileSync(BUNDLE, 'utf8').slice(0, 200)).toContain(`with polygon-clipping ${clipping},`);
    });
});
