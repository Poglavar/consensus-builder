// The paving of a street tramway, the same as Station3D's (core/baked-facade-material.js, 'tramBed') and
// the zgrade 3D map's (3d/js/tram-paving.js, which this follows): square pavers of 10 cm in panels of
// 40 cm with three light markers each, a concrete kerb with a joint every metre along both edges, and a
// dark line beside each rail. A tram track in a street has no visible sleepers. The graphics card works
// it out on the bed's own triangles, so there is no picture to load; where a part is finer than a pixel
// it fades out and the bed keeps its colour.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.TramPaving = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const PAVER_M = 0.1, PANEL_M = 0.4, KERB_STONE_M = 1;
    // Mean brightness of the paving, by which it is divided.
    const MEAN = 0.88;
    // From this pixel size on the markers and joints are gone anyway; the shader stops there.
    const GONE_PX_M = 0.3;
    const metres = value => value.toFixed(4);
    // `material` draws a bed whose corners carry the attribute `paving`: metres along and across the
    // track. kerbM: where the kerb starts, railM: where a rail lies, both from the track's middle.
    function apply(material, { kerbM, railM }) {
        material.onBeforeCompile = shader => {
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nattribute vec2 paving;\nvarying vec2 vPaving;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaving = paving;');
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
varying vec2 vPaving;
float pavingLines(float x, float every, float width, float pixel) {
    float off = abs(fract(x / every + 0.5) - 0.5) * every;
    return clamp((width + pixel) * 0.5 - off, 0.0, min(width, pixel)) / pixel;
}
float pavingHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
                .replace('#include <color_fragment>', `#include <color_fragment>
vec2 pavingPx = max(fwidth(vPaving), vec2(0.0005));
float pavingCoarse = max(pavingPx.x, pavingPx.y);
if (pavingCoarse < ${metres(GONE_PX_M)}) {
    float beside = abs(vPaving.y);
    float pavers = 1.0 - smoothstep(0.035, 0.09, pavingCoarse);
    float panels = 1.0 - smoothstep(0.12, ${metres(GONE_PX_M)}, pavingCoarse);
    float mortar = max(pavingLines(vPaving.x, ${metres(PAVER_M)}, 0.007, pavingPx.x), pavingLines(vPaving.y, ${metres(PAVER_M)}, 0.007, pavingPx.y));
    float groove = max(pavingLines(vPaving.x, ${metres(PANEL_M)}, 0.013, pavingPx.x), pavingLines(vPaving.y, ${metres(PANEL_M)}, 0.013, pavingPx.y));
    float tint = (pavingHash(floor(vPaving / ${metres(PAVER_M)}) + 0.5) - 0.5) * 0.3;
    vec2 inPanel = fract(vPaving / ${metres(PANEL_M)}) * ${metres(PANEL_M)};
    vec2 mark = vec2(0.016, 0.01);
    vec2 a = abs(inPanel - vec2(0.045, 0.04)) - mark, b = abs(inPanel - vec2(0.045, 0.35)) - mark, c = abs(inPanel - vec2(0.345, 0.21)) - mark;
    float nearest = min(max(a.x, a.y), min(max(b.x, b.y), max(c.x, c.y)));
    float marker = clamp(0.5 - nearest / pavingCoarse, 0.0, 1.0);
    float stone = mix(1.0, (1.0 + tint) * (1.0 - 0.7 * mortar) / ${metres(MEAN)}, pavers) * (1.0 - 0.6 * groove * panels);
    stone = mix(stone, 1.6, marker * pavers);
    float kerb = smoothstep(-pavingPx.y, pavingPx.y, beside - ${metres(kerbM)});
    float kerbStone = 1.12 * (1.0 - 0.3 * pavingLines(vPaving.x, ${metres(KERB_STONE_M)}, 0.02, pavingPx.x) * panels);
    stone = mix(stone, kerbStone, kerb) * (1.0 - 0.35 * panels * smoothstep(0.03, 0.0, abs(beside - ${metres(kerbM)})));
    stone *= 1.0 - 0.25 * panels * (1.0 - smoothstep(0.05, 0.12, abs(beside - ${metres(railM)})));
    diffuseColor.rgb *= stone;
}`);
        };
        material.customProgramCacheKey = () => `tram-paving-v1-${metres(kerbM)}-${metres(railM)}`;
        return material;
    }
    return Object.freeze({ apply });
});
