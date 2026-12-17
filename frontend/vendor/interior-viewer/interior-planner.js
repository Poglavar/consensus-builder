/* InteriorPlanner 1.37.0 — generated from the interior-viewer repository; do not edit. */
var InteriorGeometryDependency = typeof module === "object" && module.exports ? require("./interior-geometry.js") : globalThis.InteriorGeometry;
"use strict";
var InteriorPlanner = (() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined") return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });
  var __commonJS = (cb, mod) => function __require2() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // shared-interior:geometry
  var require_geometry = __commonJS({
    "shared-interior:geometry"(exports, module) {
      module.exports = InteriorGeometryDependency;
    }
  });

  // src/planner/building-use.js
  var require_building_use = __commonJS({
    "src/planner/building-use.js"(exports, module) {
      (function(root, factory) {
        const api = factory();
        if (typeof module === "object" && module.exports) module.exports = api;
        if (root) root.BuildingUse = api;
      })(typeof window !== "undefined" ? window : typeof self !== "undefined" ? self : null, function() {
        "use strict";
        const USES = Object.freeze(["residential", "residential-shops", "mixed", "office", "public", "industrial"]);
        const SYNONYMS = Object.freeze({
          residential: ["housing", "apartments", "apartment", "flats", "homes", "dwelling", "dwellings", "house", "houses"],
          "residential-shops": ["residential with shops", "shops below", "retail ground floor"],
          mixed: ["mixed-use", "mixed use"],
          office: ["offices", "commercial", "business"],
          public: ["civic", "school", "education", "health", "clinic", "hospital", "community", "library"],
          industrial: ["industry", "warehouse", "workshop", "logistics", "factory"]
        });
        const lookup = /* @__PURE__ */ new Map();
        USES.forEach((use) => {
          lookup.set(use, use);
          SYNONYMS[use].forEach((word) => lookup.set(word, use));
        });
        function normalize(value) {
          if (typeof value !== "string") return null;
          return lookup.get(value.trim().toLowerCase().replace(/_/g, "-")) || null;
        }
        function storeyUses(use, floors) {
          const key = normalize(use);
          const n = Number.isInteger(floors) && floors > 0 ? floors : 0;
          if (!key || !n) return [];
          const lower = { residential: [], "residential-shops": ["shop"], mixed: ["shop", "office"] }[key];
          if (!lower) return new Array(n).fill(key);
          return Array.from({ length: n }, (_, level) => lower[level] || "residential");
        }
        function housingShare(use, floors) {
          const storeys = storeyUses(use, floors);
          if (!storeys.length) return null;
          return storeys.filter((storey) => storey === "residential").length / storeys.length;
        }
        const housesPeople = (use) => ["residential", "residential-shops", "mixed"].includes(normalize(use));
        const hasSuggestedLayout = (use) => housesPeople(use) || normalize(use) === "office";
        function layoutRules(use) {
          const key = normalize(use);
          if (!housesPeople(key)) return null;
          return { groundFloorUse: key === "residential" ? "residential" : "commercial" };
        }
        const HOUSING_TYPOLOGIES = Object.freeze(["block", "row", "parcelBased"]);
        const autoGroundFloorUse = (typology, floors) => typology === "block" && floors >= 5 ? "commercial" : "residential";
        function statedUse(properties) {
          const props = properties || {};
          if (props.urbanRule) return normalize(props.urbanRule.use);
          return normalize(props.use);
        }
        function effectiveUse(properties, floors) {
          const props = properties || {};
          const stated = statedUse(props);
          if (stated) return stated;
          const typology = props.urbanRule && props.urbanRule.typology;
          if (!HOUSING_TYPOLOGIES.includes(typology)) return null;
          return autoGroundFloorUse(typology, floors) === "commercial" ? "residential-shops" : "residential";
        }
        function storeyUsesOf(properties, floors) {
          const use = effectiveUse(properties, floors);
          return use ? storeyUses(use, floors) : [];
        }
        const ALKIS_USES = Object.freeze([
          [1e3, 1099, "residential"],
          [1100, 1100, "mixed"],
          [1110, 1110, "residential"],
          [1120, 1120, "residential-shops"],
          [1121, 1122, "mixed"],
          [1123, 1123, "residential-shops"],
          [1130, 1131, "residential-shops"],
          [1200, 1299, "residential"],
          [2e3, 2099, "office"],
          [2100, 2299, "industrial"],
          [2310, 2320, "mixed"],
          [2400, 2799, "industrial"],
          [3e3, 3099, "public"],
          [3100, 3100, "public"],
          [3200, 3299, "public"]
        ]);
        function alkisUse(code) {
          const match = /^(?:31001_)?(\d{4})$/.exec(String(code).trim());
          if (!match) return null;
          const number = Number(match[1]);
          const range = ALKIS_USES.find(([from, to]) => number >= from && number <= to);
          return range ? range[2] : null;
        }
        function fromCityModel(functionCode, usageCode) {
          for (const value of [functionCode, usageCode]) {
            if (value === null || value === void 0 || value === "") continue;
            const use = alkisUse(value) || normalize(String(value));
            if (use) return use;
          }
          return null;
        }
        const OSM_USES = Object.freeze({
          residential: [
            "apartments",
            "house",
            "residential",
            "detached",
            "semidetached_house",
            "semi",
            "terrace",
            "dwelling_house",
            "bungalow",
            "dormitory",
            "farm",
            "cabin",
            "houseboat",
            "static_caravan",
            "stilt_house"
          ],
          office: ["office", "commercial", "retail", "supermarket", "kiosk", "hotel"],
          industrial: ["industrial", "warehouse", "factory", "manufacture", "hangar"],
          public: [
            "public",
            "civic",
            "government",
            "school",
            "kindergarten",
            "college",
            "university",
            "education",
            "hospital",
            "medical",
            "library",
            "fire_station",
            "post_office",
            "train_station",
            "transportation",
            "church",
            "cathedral",
            "chapel",
            "mosque",
            "synagogue",
            "temple",
            "religious",
            "monastery",
            "sports_hall",
            "sports_centre",
            "stadium"
          ]
        });
        const osmLookup = /* @__PURE__ */ new Map();
        Object.entries(OSM_USES).forEach(([use, words]) => words.forEach((word) => osmLookup.set(word, use)));
        function fromOsmBuilding(value) {
          if (typeof value !== "string") return null;
          return osmLookup.get(value.trim().toLowerCase()) || null;
        }
        const ACCESS = Object.freeze(["auto", "point", "corridor"]);
        const normalizeAccess = (value) => typeof value === "string" && ACCESS.includes(value.trim().toLowerCase()) ? value.trim().toLowerCase() : null;
        function statedAccess(properties) {
          const props = properties || {};
          const access = normalizeAccess(props.urbanRule ? props.urbanRule.access : props.access);
          return access === "auto" ? null : access;
        }
        function layoutAccess(viewOverride, properties) {
          const view = normalizeAccess(viewOverride);
          if (view && view !== "auto") return { access: view, basis: "view" };
          const stated = statedAccess(properties);
          return stated ? { access: stated, basis: "design" } : { access: "auto", basis: "depth" };
        }
        return {
          USES,
          HOUSING_TYPOLOGIES,
          ACCESS,
          normalize,
          normalizeAccess,
          statedAccess,
          layoutAccess,
          statedUse,
          effectiveUse,
          storeyUses,
          storeyUsesOf,
          autoGroundFloorUse,
          housingShare,
          housesPeople,
          hasSuggestedLayout,
          layoutRules,
          fromCityModel,
          fromOsmBuilding
        };
      });
    }
  });

  // src/planner/room-fit.cjs
  var require_room_fit = __commonJS({
    "src/planner/room-fit.cjs"(exports, module) {
      "use strict";
      var limits = Object.freeze({
        living: { area: 12, width: 2.8, depth: 3 },
        bedroom: { area: 8, width: 2.1, depth: 2.6 },
        room: { area: 8, width: 2.1, depth: 2.6 },
        kitchen: { area: 5, width: 1.8, depth: 2.2 }
      });
      var serviceLimits = {
        bathroom: { area: 2.4, width: 1.2, depth: 1.6 },
        wc: { area: 1, width: 0.8, depth: 1.15 },
        hall: { area: 1, width: 0.8, depth: 0.8 }
      };
      var SQUEEZE_M = 0.8;
      var MIN_FILL = Object.freeze({ bedroom: 0.8, room: 0.8, kitchen: 0.8, bathroom: 0.75, wc: 0.75, storage: 0.7, living: 0.6 });
      function insideRing([x, y], ring) {
        let hit = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i], b = ring[j];
          if (a[1] > y !== b[1] > y && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
        }
        return hit;
      }
      var inside = (p, rings) => insideRing(p, rings[0]) && !rings.slice(1).some((hole) => insideRing(p, hole));
      function areaOf(rings) {
        return rings.reduce((total, ring, index) => {
          let twice = 0;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) twice += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
          return total + (index ? -1 : 1) * Math.abs(twice) / 2;
        }, 0);
      }
      function narrowStrips(rings, minWidth, step = 0.2, stripWidth = 0.95) {
        let largest = 0, longest = 0;
        for (const axis of [0, 1]) {
          const other = 1 - axis, values = rings[0].map((point) => point[other]);
          let total = 0, previous = [];
          for (let scan = Math.min(...values) + step / 2; scan < Math.max(...values); scan += step) {
            const cuts = [];
            for (const ring of rings) for (let i = 0; i < ring.length; i++) {
              const a = ring[i], b = ring[(i + 1) % ring.length];
              if (a[other] <= scan !== b[other] <= scan) {
                cuts.push(a[axis] + (scan - a[other]) * (b[axis] - a[axis]) / (b[other] - a[other]));
              }
            }
            cuts.sort((a, b) => a - b);
            const current = [];
            for (let i = 0; i + 1 < cuts.length; i += 2) {
              const low = cuts[i], high = cuts[i + 1], width = high - low;
              if (width < minWidth) total += width * step;
              if (width > 0.05 && width < stripWidth) {
                const prior = previous.reduce((length2, strip) => Math.min(high, strip.high) - Math.max(low, strip.low) > 0.035 ? Math.max(length2, strip.length) : length2, 0);
                const length = prior + step;
                current.push({ low, high, length });
                longest = Math.max(longest, length);
              }
            }
            previous = current;
          }
          largest = Math.max(largest, total);
        }
        return { area: largest, length: longest };
      }
      function crossesBox(a, b, x, y, w, h) {
        let lo = 0, hi = 1;
        for (const [i, min, max] of [[0, x, x + w], [1, y, y + h]]) {
          const d = b[i] - a[i];
          if (Math.abs(d) < 1e-9) {
            if (a[i] <= min || a[i] >= max) return false;
          } else {
            const t0 = (min - a[i]) / d, t1 = (max - a[i]) / d;
            lo = Math.max(lo, Math.min(t0, t1));
            hi = Math.min(hi, Math.max(t0, t1));
            if (hi - lo <= 1e-8) return false;
          }
        }
        return true;
      }
      function fitsAlong(rings, width, depth, angle) {
        const c = Math.cos(angle), s = Math.sin(angle);
        const local = rings.map((ring) => ring.map(([x, y]) => [c * x + s * y, -s * x + c * y]));
        const outer = local[0], xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
        const x0 = Math.min(...xs), y0 = Math.min(...ys);
        const w = width - 0.02, h = depth - 0.02;
        const dx = Math.max(...xs) - x0 - w, dy = Math.max(...ys) - y0 - h;
        if (dx < 0 || dy < 0) return false;
        const positions = (span, axis, size, low) => {
          const n = Math.max(1, Math.ceil(span / 0.35)), found = /* @__PURE__ */ new Set();
          const keep = (offset) => {
            if (offset >= 0 && offset <= span) found.add(Math.round(offset * 1e3) / 1e3);
          };
          [span / 2, ...Array.from({ length: n + 1 }, (_, i) => span * i / n)].forEach(keep);
          for (const ring of local) for (const p of ring) {
            keep(p[axis] - low + 5e-3);
            keep(p[axis] - low - size - 5e-3);
          }
          keep(5e-3);
          keep(span - 5e-3);
          return [...found];
        };
        const ysToTry = positions(dy, 1, h, y0);
        for (const x of positions(dx, 0, w, x0).map((offset) => x0 + offset)) for (const offset of ysToTry) {
          const y = y0 + offset;
          if (inside([x + w / 2, y + h / 2], local) && local.every((ring) => ring.every((a, i) => !crossesBox(a, ring[(i + 1) % ring.length], x + 1e-3, y + 1e-3, w - 2e-3, h - 2e-3)))) return true;
        }
        return false;
      }
      function shapeOf(rings) {
        const outer = rings[0];
        let longest = 0, angle = 0;
        outer.forEach((a, i) => {
          const b = outer[(i + 1) % outer.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (length > longest) {
            longest = length;
            angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
          }
        });
        const c = Math.cos(angle), s = Math.sin(angle);
        const local = rings.map((ring) => ring.map(([x, y]) => [c * x + s * y, -s * x + c * y]));
        const xs = local[0].map((p) => p[0]), ys = local[0].map((p) => p[1]);
        const widthM = Math.max(...xs) - Math.min(...xs), depthM = Math.max(...ys) - Math.min(...ys);
        const areaM2 = areaOf(rings), squeezed = narrowStrips(local, SQUEEZE_M, 0.1, SQUEEZE_M);
        return { areaM2, widthM, depthM, fill: widthM > 0 && depthM > 0 ? areaM2 / (widthM * depthM) : 0, squeezedM2: squeezed.area, squeezedLengthM: squeezed.length };
      }
      function usableRoom(kind, rings) {
        const rule = limits[kind] || serviceLimits[kind];
        if (!rule) return true;
        if (!rings?.[0]?.length) return false;
        const area = areaOf(rings);
        if (area + 5e-3 < rule.area) return false;
        if (limits[kind]) {
          const narrow = narrowStrips(rings, Math.min(1.8, rule.width * 0.75));
          if (narrow.length > 2.5 || narrow.area > 2 && narrow.area / area > 0.2) return false;
        }
        const edges = rings[0].map((a, i, ring) => {
          const b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1];
          return { length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
        }).sort((a, b) => b.length - a.length);
        const tried = [];
        for (const { length, angle } of edges) {
          if (length < 0.5 || tried.some((a) => Math.abs(Math.sin(2 * (angle - a))) < 0.05)) continue;
          if (fitsAlong(rings, rule.width, rule.depth, angle) || fitsAlong(rings, rule.depth, rule.width, angle)) return true;
          tried.push(angle);
        }
        return false;
      }
      function bedClearOfDoors(rings, openings) {
        const sectors = [];
        for (const o of openings) {
          if (o.kind !== "door" || !o.hinge || !o.openTip) continue;
          const h = o.hinge;
          const shut = [o.a, o.b].sort((a, b) => Math.hypot(b[0] - h[0], b[1] - h[1]) - Math.hypot(a[0] - h[0], a[1] - h[1]))[0];
          const radius = Math.hypot(shut[0] - h[0], shut[1] - h[1]);
          const start = Math.atan2(shut[1] - h[1], shut[0] - h[0]);
          const delta = Math.atan2(o.openTip[1] - h[1], o.openTip[0] - h[0]) - start;
          const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
          const arc = Array.from({ length: 9 }, (_, i) => {
            const angle = start + i * turn / 8;
            return [h[0] + radius * Math.cos(angle), h[1] + radius * Math.sin(angle)];
          });
          if (arc.some((p) => inside(p, rings)) || inside([(arc[4][0] + h[0]) / 2, (arc[4][1] + h[1]) / 2], rings)) sectors.push([h, ...arc]);
        }
        if (!sectors.length) return true;
        const clear = [...rings, ...sectors], outer = rings[0];
        const angles = /* @__PURE__ */ new Set([0]);
        for (let i = 0; i < outer.length; i++) {
          const a = outer[i], b = outer[(i + 1) % outer.length];
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1.5) continue;
          const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
          if (Math.abs(Math.sin(angle * 2)) > 0.02) angles.add(angle);
        }
        return [...angles].some((angle) => fitsAlong(clear, 1.55, 2.45, angle) || fitsAlong(clear, 2.45, 1.55, angle));
      }
      function ownsGlazing(rings, opening) {
        if (!["window", "glazedDoor"].includes(opening.kind) || ["entrance", "passage", "apartment", "stair", "lift"].includes(opening.room)) return false;
        const dx = opening.b[0] - opening.a[0], dy = opening.b[1] - opening.a[1], width = Math.hypot(dx, dy);
        if (width < 0.55) return false;
        const cx = (opening.a[0] + opening.b[0]) / 2, cy = (opening.a[1] + opening.b[1]) / 2;
        const u = dx / width, v = dy / width, span = Math.min(0.3, width / 2 - 0.02);
        return [-1, 1].some((sign) => [0.06, 0.16].some((gap) => {
          const across = sign * ((opening.depthM || 0.2) / 2 + gap);
          return [-span, 0, span].every((along) => inside([cx + along * u - across * v, cy + along * v + across * u], rings));
        }));
      }
      function elongatedStorage(rings) {
        if (!rings?.[0]?.length) return false;
        const shape = shapeOf(rings);
        const shortSide = Math.min(shape.widthM, shape.depthM);
        const longSide = Math.max(shape.widthM, shape.depthM);
        return shortSide < 1.5 && longSide / Math.max(0.01, shortSide) > 3.5;
      }
      module.exports = { limits, usableRoom, bedClearOfDoors, ownsGlazing, shapeOf, elongatedStorage, SQUEEZE_M, MIN_FILL };
    }
  });

  // src/planner/clip-report.js
  var require_clip_report = __commonJS({
    "src/planner/clip-report.js"(exports, module) {
      (function(global) {
        "use strict";
        const counts = /* @__PURE__ */ new Map();
        function reportClipFailure(operation, error, context) {
          const site = context && context.site || "unknown";
          counts.set(site, (counts.get(site) || 0) + 1);
          console.warn(`[${(/* @__PURE__ */ new Date()).toISOString()}] [interior-planner] polygon ${operation} failed at ${site}: ${error && error.message} \u2014 degraded`);
          return error;
        }
        function clipHealth() {
          const sites = Object.fromEntries(counts);
          return { total: Object.values(sites).reduce((sum, n) => sum + n, 0), sites };
        }
        const api = { reportClipFailure, clipHealth };
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plan-rooms.js
  var require_default_floor_plan_rooms = __commonJS({
    "src/planner/default-floor-plan-rooms.js"(exports, module) {
      (function(global) {
        "use strict";
        const roomFit = require_room_fit();
        function reportClip(operation, error, site, operands) {
          const api2 = global && global.__parcelArrangement || (typeof __require === "function" ? require_clip_report() : null);
          if (api2) return api2.reportClipFailure(operation, error, { site }, operands);
          console.error(`[${(/* @__PURE__ */ new Date()).toISOString()}] [clip] Polygon ${operation} failed at ${site}: ${error && error.message} \u2014 degraded`);
          return error;
        }
        const PARTITION_M = 0.12;
        const HALL_WIDTH_M = 1.25;
        const BACK_HALL_M = 1.3;
        const INTERIOR_DOOR_M = 0.8;
        const INTERIOR_DOOR_HEIGHT_M = 2.05;
        const MIN_ROOM_WIDTH_M = 2.9;
        const MIN_WET_WIDTH_M = 2;
        const BEDROOM_WIDTH_M = 3.4;
        const LIVING_MIN_WIDTH_M = 4.2;
        const KITCHEN_WIDTH_M = 2.6;
        const BALCONY_DEPTH_M = 1.5;
        const BALCONY_MAX_WIDTH_M = 4.5;
        const PARTY_CLEARANCE_M = 0.3;
        const WINDOW_SPECS = Object.freeze({
          bedroom: { widthM: 1.4, sillM: 0.9, heightM: 1.4 },
          living: { widthM: 2.4, sillM: 0.9, heightM: 1.4 },
          kitchen: { widthM: 1.2, sillM: 0.9, heightM: 1.4 },
          bathroom: { widthM: 0.6, sillM: 1.6, heightM: 0.6 },
          room: { widthM: 1.4, sillM: 0.9, heightM: 1.4 },
          office: { widthM: 2.4, sillM: 0.9, heightM: 1.4 },
          shop: { widthM: 2.4, sillM: 0.4, heightM: 2.2 },
          storage: null,
          hall: null,
          lobby: null
        });
        const rect = (t, u0, u1, v0, v1) => u1 - u0 > 1e-6 && v1 - v0 > 1e-6 ? t.polygon([[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]) : null;
        const ordered = (a, b) => a <= b ? [a, b] : [b, a];
        const vec = (a, b) => [b[0] - a[0], b[1] - a[1]];
        const add = (p, d, k = 1) => [p[0] + d[0] * k, p[1] + d[1] * k];
        const len = (d) => Math.hypot(d[0], d[1]);
        const unit = (d) => {
          const l = len(d);
          return [d[0] / l, d[1] / l];
        };
        const leftNormal = (d) => [-d[1], d[0]];
        function strip(t, a, b, width) {
          const n = leftNormal(unit(vec(a, b)));
          return t.polygon([[add(a, n, width / 2), add(b, n, width / 2), add(b, n, -width / 2), add(a, n, -width / 2), add(a, n, width / 2)]]);
        }
        function polygonsOf(feature) {
          const g = feature && feature.type === "Feature" ? feature.geometry : feature;
          if (!g) return [];
          return g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        }
        function ringArea(ring) {
          let twice = 0;
          for (let i = 0; i < ring.length; i++) {
            const p = ring[i], q = ring[(i + 1) % ring.length];
            twice += p[0] * q[1] - q[0] * p[1];
          }
          return twice / 2;
        }
        function area(feature) {
          let total = 0;
          for (const rings of polygonsOf(feature)) rings.forEach((ring, index) => {
            total += (index === 0 ? 1 : -1) * Math.abs(ringArea(ring));
          });
          return total;
        }
        function snapped(feature) {
          const round = (value) => Array.isArray(value) ? value.map(round) : Math.round(value * 1e9) / 1e9;
          const geometry = feature.type === "Feature" ? feature.geometry : feature;
          return { type: "Feature", properties: {}, geometry: { type: geometry.type, coordinates: round(geometry.coordinates) } };
        }
        function withoutDegenerateRings(result) {
          const geometry = result && result.geometry;
          const polygons = geometry && (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : null);
          if (!polygons || polygons.every((rings) => rings.every((ring) => ring.length >= 4))) return result;
          const kept = polygons.filter((rings) => rings[0] && rings[0].length >= 4).map((rings) => rings.filter((ring) => ring.length >= 4));
          if (!kept.length) return null;
          return { ...result, geometry: kept.length === 1 ? { type: "Polygon", coordinates: kept[0] } : { type: "MultiPolygon", coordinates: kept } };
        }
        function clipOrRetry(op, a, b) {
          try {
            return withoutDegenerateRings(op(a, b));
          } catch (first) {
            try {
              return withoutDegenerateRings(op(snapped(a), snapped(b)));
            } catch (_) {
              throw first;
            }
          }
        }
        function intersect(t, a, b) {
          if (!a || !b) return null;
          try {
            const r = clipOrRetry((x, y) => t.intersect(x, y), a, b);
            return r && r.geometry ? r : null;
          } catch (error) {
            reportClip("intersect", error, "default-floor-plan-rooms.intersect", [a, b]);
            return null;
          }
        }
        function difference(t, a, b) {
          if (!a) return null;
          if (!b) return a;
          try {
            const r = clipOrRetry((x, y) => t.difference(x, y), a, b);
            return r && r.geometry ? r : null;
          } catch (error) {
            reportClip("difference", error, "default-floor-plan-rooms.difference", [a, b]);
            return null;
          }
        }
        function unionAll(t, features) {
          let acc = null;
          for (const f of features) {
            if (!f) continue;
            if (!acc) {
              acc = f;
              continue;
            }
            try {
              const m = clipOrRetry((x, y) => t.union(x, y), acc, f);
              if (m && m.geometry) acc = m;
            } catch (error) {
              reportClip("union", error, "default-floor-plan-rooms.unionAll", [acc, f]);
            }
          }
          return acc;
        }
        function bbox(feature) {
          let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
          for (const rings of polygonsOf(feature)) for (const p of rings[0]) {
            u0 = Math.min(u0, p[0]);
            u1 = Math.max(u1, p[0]);
            v0 = Math.min(v0, p[1]);
            v1 = Math.max(v1, p[1]);
          }
          return [u0, v0, u1, v1];
        }
        function facadeRun(t, room, facade, wallM) {
          const [u0, v0, u1, v1] = bbox(room), reach = wallM + 0.4;
          if (Math.max(facade.a[0], facade.b[0]) < u0 - reach || Math.min(facade.a[0], facade.b[0]) > u1 + reach || Math.max(facade.a[1], facade.b[1]) < v0 - reach || Math.min(facade.a[1], facade.b[1]) > v1 + reach) return null;
          const inner0 = add(facade.a, facade.inward, wallM), inner1 = add(facade.b, facade.inward, wallM);
          const band = strip(t, add(inner0, facade.inward, 0.15), add(inner1, facade.inward, 0.15), 0.3);
          const clip = intersect(t, room, band);
          if (!clip || area(clip) < 0.05) return null;
          let t0 = Infinity, t1 = -Infinity;
          for (const rings of polygonsOf(clip)) for (const p of rings[0]) {
            const along = (p[0] - facade.a[0]) * facade.d[0] + (p[1] - facade.a[1]) * facade.d[1];
            t0 = Math.min(t0, along);
            t1 = Math.max(t1, along);
          }
          return t1 - t0 > 0.5 ? [t0, t1] : null;
        }
        function freeRuns(facade, run, minM = 0.5) {
          let pieces = [run.slice()];
          for (const [s0, s1] of facade.partyRuns || []) {
            const lo = s0 - PARTY_CLEARANCE_M, hi = s1 + PARTY_CLEARANCE_M;
            pieces = pieces.flatMap(([p0, p1]) => [[p0, Math.min(p1, lo)], [Math.max(p0, hi), p1]]).filter(([p0, p1]) => p1 > p0);
          }
          return pieces.filter(([p0, p1]) => p1 - p0 > minM);
        }
        function openingOn(facade, t0, t1, widthM, spec, wallM, kind = "window") {
          const centre = (t0 + t1) / 2;
          const half = Math.min(widthM, Math.max(0.5, t1 - t0 - 0.5)) / 2;
          const line = (s) => add(add(facade.a, facade.d, s), facade.inward, wallM / 2);
          return { kind, a: line(centre - half), b: line(centre + half), depthM: wallM, sillM: spec.sillM, heightM: spec.heightM };
        }
        const documentedRun = (evidence, facade, s0, s1) => evidence.some((item) => item.facadeIndex === facade.index && item.run && s0 < item.run[1] && s1 > item.run[0]);
        function observedGlazing(facade, observation, env) {
          const { run, kind, sill, height } = observation;
          if (!run || !["window", "shopfront", "stair_window", "balcony_door"].includes(kind)) return null;
          const [s0, s1] = run;
          if (s0 < 0 || s1 > facade.lengthM || !freeRuns(facade, run, 0.4).some(([lo, hi]) => lo === s0 && hi === s1)) return null;
          const line = (s) => add(add(facade.a, facade.d, s), facade.inward, env.wallM / 2);
          const sillM = sill * env.storeyHeightM;
          return {
            kind: kind === "balcony_door" ? "glazedDoor" : "window",
            a: line(s0),
            b: line(s1),
            depthM: env.wallM,
            ...kind === "stair_window" ? { room: "stair" } : {},
            sillM,
            heightM: Math.min(height * env.storeyHeightM, env.wallHeightM - sillM),
            observation
          };
        }
        function completeObservedWindows(out, env) {
          const placed = new Set(out.openings.map((opening) => opening.observation));
          for (const observation of env.observedFacades || []) {
            if (placed.has(observation)) continue;
            const facade = env.facades.find((f) => f.index === observation.facadeIndex);
            const window2 = observedGlazing(facade, observation, env);
            if (!window2) continue;
            out.openings.push(window2);
            out.cuts.push(strip(env.t, window2.a, window2.b, window2.depthM + 0.06));
          }
        }
        function doorOn(a, b, depthM, into, widthM = INTERIOR_DOOR_M) {
          const d = unit(vec(a, b)), mid = add(a, vec(a, b), 0.5);
          const p = add(mid, d, -widthM / 2), q = add(mid, d, widthM / 2);
          return { kind: "door", a: p, b: q, depthM, sillM: 0, heightM: INTERIOR_DOOR_HEIGHT_M, hinge: q, openTip: add(q, into, widthM) };
        }
        function furnishApartment(apartment, env) {
          const { t } = env;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          if (!apartment) return out;
          const [au0, , au1] = bbox(apartment);
          const whole = env.side === "whole";
          const dir = env.side === "right" ? 1 : -1;
          const coreU = env.coreSideU;
          const farU = whole ? au0 : env.farU;
          const u = (from, width) => ordered(from, from + dir * width);
          const cell = (uRange, v0, v1) => intersect(t, apartment, rect(t, uRange[0], uRange[1], v0, v1));
          const partition = (uRange, v0, v1) => {
            const p = intersect(t, apartment, rect(t, uRange[0], uRange[1], v0, v1));
            if (p && area(p) > 5e-3) out.partitions.push(p);
          };
          const room = (kind, polygon) => {
            if (polygon && area(polygon) >= 1.5) {
              out.rooms.push({ kind, polygon, areaM2: Math.round(area(polygon) * 10) / 10 });
              return true;
            }
            return false;
          };
          const cutFor = (opening) => out.cuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
          const stripW = Math.abs(farU - coreU);
          const hallW = stripW - HALL_WIDTH_M - PARTITION_M >= MIN_WET_WIDTH_M ? HALL_WIDTH_M : stripW;
          const hallColumn = u(coreU, hallW);
          const backHallV1 = Math.min(env.backY + BACK_HALL_M, env.vb - 2.5);
          const backU = whole ? ordered(au0, au1) : ordered(env.dividerU, farU);
          const hallPieces = [cell(hallColumn, env.vFront, backHallV1), cell(backU, env.backY, backHallV1)].filter(Boolean);
          const hall = unionAll(t, hallPieces);
          if (!hall) {
            room("room", apartment);
            return out;
          }
          const sideW = stripW - hallW - PARTITION_M;
          if (sideW >= MIN_WET_WIDTH_M) {
            const sideU = u(coreU + dir * (hallW + PARTITION_M), sideW);
            const stripDepth = env.backY - env.vFront;
            partition(u(coreU + dir * hallW, PARTITION_M), env.vFront, env.backY);
            const cells = [];
            if (sideW >= MIN_ROOM_WIDTH_M && stripDepth >= 5.5 && env.bedrooms !== 0) {
              const bedDepth = Math.min(4.8, Math.max(3.6, stripDepth * 0.6));
              cells.push(["bedroom", env.vFront, env.vFront + bedDepth]);
              cells.push(["bathroom", env.vFront + bedDepth + PARTITION_M, env.backY]);
            } else if (stripDepth >= 3.6) {
              cells.push(["bathroom", env.vFront, env.vFront + 2.4]);
              cells.push(["storage", env.vFront + 2.4 + PARTITION_M, env.backY]);
            } else {
              cells.push(["bathroom", env.vFront, env.backY]);
            }
            cells.forEach(([kind, v0, v1], index) => {
              if (v1 - v0 < 1) return;
              const polygon = cell(sideU, v0, v1);
              if (!room(kind, polygon)) return;
              if (index > 0) partition(sideU, v0 - PARTITION_M, v0);
              const doorU = coreU + dir * (hallW + PARTITION_M / 2), run = runInside(apartment, [doorU, v0], [doorU, v1]);
              let doorA = [doorU, v0 + 0.1], doorB = [doorU, Math.min(v1 - 0.1, v0 + 0.1 + 1.4)];
              if (!holds(run, doorA[1] - v0, doorB[1] - v0)) {
                if (!run) return;
                doorA = [doorU, v0 + run[0] + 0.1];
                doorB = [doorU, Math.min(v0 + run[1] - 0.1, v0 + run[0] + 0.1 + 1.4)];
              }
              if (doorB[1] - doorA[1] >= INTERIOR_DOOR_M + 0.1) {
                const door = doorOn(doorA, doorB, PARTITION_M, [dir, 0]);
                out.openings.push({ ...door, room: kind });
                cutFor(door);
              }
            });
          }
          const bedroomW = env.bayWidthM >= 2.8 && env.bayWidthM <= 4.5 ? env.bayWidthM : BEDROOM_WIDTH_M;
          const roomsV0 = backHallV1 + PARTITION_M;
          if (env.vb - roomsV0 >= 2.6) {
            partition(backU, backHallV1, roomsV0);
            const Wb = backU[1] - backU[0];
            const columns = [];
            const start = whole ? au1 : env.dividerU;
            let cursor = start;
            const push = (kind, width) => {
              const r = ordered(cursor, cursor + dir * width);
              columns.push([kind, r[0], r[1]]);
              cursor += dir * (width + PARTITION_M);
            };
            if (Wb >= LIVING_MIN_WIDTH_M + KITCHEN_WIDTH_M + PARTITION_M + 1) {
              let bedrooms = Math.max(0, Math.floor((Wb - KITCHEN_WIDTH_M - LIVING_MIN_WIDTH_M - PARTITION_M) / (bedroomW + PARTITION_M)));
              let bedW = bedroomW;
              const known = typeof env.bedrooms === "number" && Number.isFinite(env.bedrooms) ? env.bedrooms : null;
              if (known !== null) {
                const want = Math.max(0, known - out.rooms.filter((r) => r.kind === "bedroom").length);
                const room2 = Wb - KITCHEN_WIDTH_M - LIVING_MIN_WIDTH_M - PARTITION_M;
                bedrooms = Math.min(want, Math.max(0, Math.floor(room2 / (BEDROOM_MIN_M + PARTITION_M))));
                if (bedrooms > 0) bedW = Math.min(bedroomW, room2 / bedrooms - PARTITION_M);
              }
              const livingW = Wb - KITCHEN_WIDTH_M - PARTITION_M - bedrooms * (bedW + PARTITION_M);
              push("kitchen", KITCHEN_WIDTH_M);
              push("living", livingW);
              for (let i = 0; i < bedrooms; i++) push("bedroom", bedW);
            } else {
              push("living", Wb);
            }
            columns.forEach(([kind, u0, u1], index) => {
              const polygon = cell([u0, u1], roomsV0, env.vb);
              if (!room(kind, polygon)) return;
              if (index > 0) partition(dir > 0 ? [u0 - PARTITION_M, u0] : [u1, u1 + PARTITION_M], roomsV0, env.vb);
              const doorV = roomsV0 - PARTITION_M / 2, run = runInside(apartment, [u0, doorV], [u1, doorV]);
              let doorU0 = Math.max(u0 + 0.15, Math.min(u1 - 0.15 - INTERIOR_DOOR_M - 0.2, (u0 + u1) / 2 - 0.6));
              if (!holds(run, doorU0 - u0, doorU0 - u0 + INTERIOR_DOOR_M + 0.2)) {
                if (!run || run[1] - run[0] < INTERIOR_DOOR_M + 0.3) return;
                const r0 = u0 + run[0], r1 = u0 + run[1];
                doorU0 = Math.max(r0 + 0.15, Math.min(r1 - 0.15 - INTERIOR_DOOR_M - 0.2, (r0 + r1) / 2 - 0.6));
              }
              const door = doorOn([doorU0, roomsV0 - PARTITION_M / 2], [doorU0 + INTERIOR_DOOR_M + 0.2, roomsV0 - PARTITION_M / 2], PARTITION_M, [0, 1]);
              out.openings.push({ ...door, room: kind });
              cutFor(door);
            });
          } else {
            room("living", difference(t, cell(backU, env.backY, env.vb), hall));
          }
          out.rooms.push({ kind: "hall", polygon: hall, areaM2: Math.round(area(hall) * 10) / 10 });
          const rooms = settled(apartment, out, env);
          glaze(rooms, env);
          return rooms;
        }
        function glaze(out, env) {
          const { t } = env;
          const cutFor = (opening) => out.cuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
          const facades = env.facades.filter((f) => !f.blind && (!f.party || f.partyRuns?.length));
          const evidence = env.observedFacades || [];
          let balconyDone = false;
          for (const entry of out.rooms) {
            const spec = WINDOW_SPECS[entry.kind];
            if (!spec) continue;
            const addGlazing = (opening) => {
              if (env.reconstruct && !polygonsOf(entry.polygon).some((rings) => roomFit.ownsGlazing(rings, opening))) return false;
              out.openings.push({ ...opening, room: entry.kind });
              cutFor(opening);
              return true;
            };
            const runs = facades.flatMap((f) => {
              const run = facadeRun(t, entry.polygon, f, env.wallM);
              return run ? freeRuns(f, run).map((free) => ({ f, run: free })) : [];
            });
            for (const { f, run } of runs) {
              const [t0, t1] = run;
              const observations = evidence.filter((item) => item.facadeIndex === f.index && item.centre >= t0 + 0.3 && item.centre <= t1 - 0.3);
              const windows = observations.filter((item) => item.kind === "window" || item.kind === "shopfront");
              for (const item of windows) {
                const { centre, run: span } = item;
                if (span) {
                  if (span[0] >= t0 - 0.08 && span[1] <= t1 + 0.08) {
                    const window3 = observedGlazing(f, item, env);
                    if (window3) addGlazing(window3);
                  }
                  continue;
                }
                const halfWidth = Math.min(spec.widthM / 2, centre - t0 - 0.1, t1 - centre - 0.1);
                const window2 = openingOn(f, centre - halfWidth, centre + halfWidth, 2 * halfWidth, spec, env.wallM);
                addGlazing(window2);
              }
              const observedDoor = observations.find((item) => item.kind === "balcony_door" && item.centre >= t0 + 1.1 && item.centre <= t1 - 1.1);
              const wantsBalcony = env.balconies && !env.isGround && !balconyDone && (observedDoor || entry.kind === "living" && (!f.isFront || env.balconyOnFront) && !observations.length && !documentedRun(evidence, f, t0, t1) && runs.every((other) => other.f === f || (other.f.sun || 0) <= (f.sun || 0)));
              if (wantsBalcony && t1 - t0 >= 2.6) {
                const centre = observedDoor?.centre ?? (t0 + t1) / 2;
                const half = Math.min(BALCONY_MAX_WIDTH_M / 2, centre - t0 - 0.3, t1 - centre - 0.3);
                const door = observedDoor?.run ? observedGlazing(f, observedDoor, env) : openingOn(f, centre - 0.7, centre + 0.7, 1.4, { sillM: 0, heightM: Math.min(2.3, env.wallHeightM - 0.3) }, env.wallM, "glazedDoor");
                if (!door || !addGlazing(door)) continue;
                if (!observedDoor && t1 - t0 >= 4.6) {
                  const side = openingOn(f, centre + 0.9, Math.min(t1, centre + 0.9 + 1.6), 1.2, spec, env.wallM);
                  addGlazing(side);
                }
                const o0 = add(f.a, f.d, centre - half), o1 = add(f.a, f.d, centre + half);
                const outward = [-f.inward[0], -f.inward[1]];
                const slab = t.polygon([[o0, o1, add(o1, outward, BALCONY_DEPTH_M), add(o0, outward, BALCONY_DEPTH_M), o0]]);
                out.balconySlabs.push(slab);
                const r0 = add(o0, outward, BALCONY_DEPTH_M - 0.05), r1 = add(o1, outward, BALCONY_DEPTH_M - 0.05);
                out.railings.push({ a: add(o0, outward, 0.05), b: r0, heightM: 1.05 }, { a: r0, b: r1, heightM: 1.05 }, { a: r1, b: add(o1, outward, 0.05), heightM: 1.05 });
                balconyDone = true;
                continue;
              }
              if (documentedRun(evidence, f, t0, t1) || observations.some((item) => ["blank", "window", "shopfront", "stair_window", "balcony_door"].includes(item.kind))) continue;
              const count = entry.kind === "living" && t1 - t0 >= 6.5 ? 2 : 1;
              for (let i = 0; i < count; i++) {
                const segment = [t0 + (t1 - t0) * i / count, t0 + (t1 - t0) * (i + 1) / count];
                const window2 = openingOn(f, segment[0], segment[1], spec.widthM, spec, env.wallM);
                addGlazing(window2);
              }
            }
          }
          return out;
        }
        const CORRIDOR_HALL_M = 1.1;
        const GABLE_HALL_M = 1.2;
        const LIVING_MIN_M = 3.2;
        const BEDROOM_MIN_M = 2.6;
        const BATH_WIDTH_M = 2;
        function furnishCorridorFlat(flat, env) {
          const { t } = env;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          if (!flat) return out;
          const Wx = env.widthM, Dy = env.depthM, P = PARTITION_M;
          const at = (x, y) => [env.origin[0] + env.ex[0] * x + env.ey[0] * y, env.origin[1] + env.ex[1] * x + env.ey[1] * y];
          const dirOf = (x, y) => [env.ex[0] * x + env.ey[0] * y, env.ex[1] * x + env.ey[1] * y];
          const box = (x0, x1, y0, y1) => {
            if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6) return null;
            const a = at(x0, y0), b = at(x1, y1);
            return rect(t, Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]));
          };
          const cell = (x0, x1, y0, y1) => intersect(t, flat, box(x0, x1, y0, y1));
          const partition = (x0, x1, y0, y1) => {
            const p = cell(x0, x1, y0, y1);
            if (p && area(p) > 5e-3) out.partitions.push(p);
          };
          const room = (kind, polygon) => {
            if (polygon && area(polygon) >= 1.5) {
              out.rooms.push({ kind, polygon, areaM2: Math.round(area(polygon) * 10) / 10 });
              return true;
            }
            return false;
          };
          const cutFor = (opening) => out.cuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
          const doorAlongX = (x0, x1, y, swing, kind) => {
            if (x1 - x0 < INTERIOR_DOOR_M + 0.3) return;
            const run = runInside(flat, at(x0, y), at(x1, y));
            let mid = (x0 + x1) / 2;
            if (!holds(run, mid - x0 - 0.5, mid - x0 + 0.5)) {
              if (!run || run[1] - run[0] < INTERIOR_DOOR_M + 0.3) return;
              mid = x0 + (run[0] + run[1]) / 2;
            }
            const door2 = doorOn(at(mid - 0.5, y), at(mid + 0.5, y), P, dirOf(0, swing));
            out.openings.push({ ...door2, room: kind });
            cutFor(door2);
            return true;
          };
          const doorAlongY = (x, y0, y1, swing, kind) => {
            if (y1 - y0 < INTERIOR_DOOR_M + 0.3) return;
            const run = runInside(flat, at(x, y0), at(x, y1));
            let from = y0;
            if (!holds(run, 0.1, 0.1 + INTERIOR_DOOR_M + 0.2)) {
              if (!run || run[1] - run[0] < INTERIOR_DOOR_M + 0.3) return;
              from = y0 + run[0];
            }
            const door2 = doorOn(at(x, from + 0.1), at(x, from + 0.1 + INTERIOR_DOOR_M + 0.2), P, dirOf(swing, 0));
            out.openings.push({ ...door2, room: kind });
            cutFor(door2);
          };
          const bayW = env.bayWidthM >= 2.8 && env.bayWidthM <= 4.5 ? env.bayWidthM : BEDROOM_WIDTH_M;
          const door = doorOf(env);
          const facadeRow = (kinds2, x0, x1, y0, y1, doorY, swing) => {
            let cursor2 = x0;
            kinds2.forEach(([kind, width], index) => {
              const right = index === kinds2.length - 1 ? x1 : cursor2 + width;
              if (index > 0) partition(cursor2 - P, cursor2, y0, y1);
              if (room(kind, cell(cursor2, right, y0, y1)) && doorY !== null) doorAlongX(cursor2, right, doorY, swing, kind);
              cursor2 = right + P;
            });
          };
          if (env.layout === "gable") {
            const hallY02 = Dy - GABLE_HALL_M, roomsY12 = hallY02 - P;
            const hall2 = cell(0, Wx, hallY02, Dy);
            if (!hall2 || roomsY12 < 2.4) {
              room("room", flat);
              glaze(out, env);
              return out;
            }
            partition(0, Wx, roomsY12, hallY02);
            const usable = Wx - LIVING_MIN_M - 2 * P - KITCHEN_WIDTH_M - BATH_WIDTH_M;
            const beds2 = Math.max(0, Math.min(env.bedrooms || 0, Math.floor((usable + 0.4) / (BEDROOM_MIN_M + P))));
            const bedW2 = beds2 ? Math.min(bayW, (usable - beds2 * P) / beds2) : 0;
            const livingW = Wx - KITCHEN_WIDTH_M - BATH_WIDTH_M - beds2 * bedW2 - (beds2 + 2) * P;
            const kinds2 = [["living", livingW], ["kitchen", KITCHEN_WIDTH_M], ["bathroom", BATH_WIDTH_M], ...Array.from({ length: beds2 }, () => ["bedroom", bedW2])];
            facadeRow(env.livingAtEnd ? kinds2.slice().reverse() : kinds2, 0, Wx, 0, roomsY12, roomsY12 + P / 2, -1);
            out.rooms.push({ kind: "hall", polygon: hall2, areaM2: Math.round(area(hall2) * 10) / 10 });
            const rooms2 = settled(flat, out, { ...env, door });
            glaze(rooms2, env);
            return rooms2;
          }
          const innerD = Math.min(2.6, Math.max(2, Dy * 0.3));
          const zoneY0 = Dy - innerD;
          const hallW = Math.min(Wx - BATH_WIDTH_M - P, Math.max(1.3, (env.doorX ? env.doorX[1] : 1.4) + 0.2));
          const wanted = Math.max(0, env.bedrooms || 0);
          const fitBeds = Math.max(0, Math.floor((Wx - LIVING_MIN_M) / (BEDROOM_MIN_M + P)));
          const backHall = wanted > 0 && fitBeds > 0 && zoneY0 - P - CORRIDOR_HALL_M - P >= 2.8;
          const beds = backHall ? Math.min(wanted, fitBeds) : 0;
          const hallY0 = backHall ? zoneY0 - P - CORRIDOR_HALL_M : zoneY0;
          const hall = unionAll(t, [cell(0, hallW, hallY0, Dy), backHall ? cell(0, Wx, hallY0, zoneY0 - P) : null].filter(Boolean));
          if (!hall) {
            room("room", flat);
            glaze(out, env);
            return out;
          }
          const service = [["bathroom", BATH_WIDTH_M]];
          const restW = Wx - hallW - P - BATH_WIDTH_M - P;
          if (restW >= KITCHEN_WIDTH_M - 0.4 && beds > 0 && !env.reconstruct) service.push(["kitchen", restW]);
          else if (restW >= 1) service.push(["storage", restW]);
          let cursor = hallW + P;
          partition(hallW, hallW + P, zoneY0, Dy);
          service.forEach(([kind, width], index) => {
            const right = index === service.length - 1 ? Wx : cursor + width;
            if (index > 0) partition(cursor - P, cursor, zoneY0, Dy);
            if (room(kind, cell(cursor, right, zoneY0, Dy))) {
              if (backHall) doorAlongX(cursor, right, zoneY0 - P / 2, 1, kind);
              else if (index === 0) doorAlongY(hallW + P / 2, zoneY0, Dy, 1, kind);
              else doorAlongX(cursor, right, zoneY0 - P / 2, 1, kind);
            }
            cursor = right + P;
          });
          if (backHall) partition(hallW, Wx, zoneY0 - P, zoneY0);
          const roomsY1 = hallY0 - P;
          partition(backHall ? 0 : hallW, Wx, roomsY1, hallY0);
          const bedW = beds ? Math.min(bayW, (Wx - LIVING_MIN_M - beds * P) / beds) : 0;
          const kinds = [["living", Wx - beds * (bedW + P)], ...Array.from({ length: beds }, () => ["bedroom", bedW])];
          if (backHall) facadeRow(kinds, 0, Wx, 0, roomsY1, roomsY1 + P / 2, -1);
          else {
            room("living", cell(0, Wx, 0, roomsY1));
            if (doorAlongX(0, hallW, roomsY1 + P / 2, -1, "living")) partition(0, hallW, roomsY1, hallY0);
          }
          out.rooms.push({ kind: "hall", polygon: hall, areaM2: Math.round(area(hall) * 10) / 10 });
          const rooms = settled(flat, out, { ...env, door });
          glaze(rooms, env);
          return rooms;
        }
        const ROOM_MIN_DEPTH_M = 2.9;
        const ROOM_DEEP_M = 6;
        const ROOM_DEPTH_M = 5;
        const SERVICE_MIN_M = 2.4;
        const LONG_RUN_M = 12, HALL_ONLY_M = 1.6;
        const LIVING_NOM_M = 4.2, LIVING_MAX_M = 7, BEDROOM_MAX_M = 4.6, KITCHEN_MAX_M = 3.4;
        const BATH_M2 = 4.5, STORE_M2 = 2.4, STORE_MAX_M2 = 9;
        const MIN_ROOM_M2 = Object.freeze({ living: 12, bedroom: 8, kitchen: 5, room: 8, bathroom: 3.2, wc: 1.5, storage: 1.5, hall: 2 });
        const MIN_SIDE_M = Object.freeze({ bathroom: 1.4, kitchen: 1.8, wc: 1, storage: 1 });
        const LEFTOVER_M2 = 2.5;
        function inside(feature, p) {
          let hit = false;
          for (const rings of polygonsOf(feature)) for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
              const a = ring[i], b = ring[j];
              if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
            }
          }
          return hit;
        }
        function runInside(feature, a, b) {
          const d = vec(a, b), L = len(d);
          if (!feature || L < 1e-9) return null;
          const cuts = [0, L];
          for (const rings of polygonsOf(feature)) for (const ring of rings) for (let i = 0; i + 1 < ring.length; i++) {
            const p = ring[i], e = vec(p, ring[i + 1]), den = d[0] * e[1] - d[1] * e[0];
            if (Math.abs(den) < 1e-12) continue;
            const w = vec(a, p), s = (w[0] * e[1] - w[1] * e[0]) / den, r = (w[0] * d[1] - w[1] * d[0]) / den;
            if (s > 0 && s < 1 && r >= 0 && r <= 1) cuts.push(s * L);
          }
          cuts.sort((x, y) => x - y);
          let best = null, run = null;
          for (let i = 0; i + 1 < cuts.length; i++) {
            const s0 = cuts[i], s1 = cuts[i + 1];
            if (s1 - s0 < 1e-9) continue;
            if (inside(feature, add(a, d, (s0 + s1) / 2 / L))) {
              run = run ? [run[0], s1] : [s0, s1];
              if (!best || run[1] - run[0] > best[1] - best[0]) best = run.slice();
            } else run = null;
          }
          return best;
        }
        const holds = (run, s0, s1) => !!run && run[0] <= s0 + 0.01 && run[1] >= s1 - 0.01;
        const partsOf = (t, feature) => polygonsOf(feature).map((rings) => t.polygon(rings)).filter((part) => area(part) > 0.5);
        function tidy(t, feature) {
          const polygons = polygonsOf(feature).map((rings) => rings.map((ring) => {
            let pts = ring.slice(0, ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? -1 : ring.length);
            for (let changed = true; changed && pts.length > 3; ) {
              changed = false;
              for (let i = 0; i < pts.length && pts.length > 3; i++) {
                const p = pts[(i + pts.length - 1) % pts.length], q = pts[i], r = pts[(i + 1) % pts.length];
                const twice = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]));
                const out = vec(q, p), back = vec(q, r), needle = out[0] * back[0] + out[1] * back[1] > 0.99996 * len(out) * len(back);
                if (len(vec(p, q)) < 0.02 || twice < 4e-3 || needle) {
                  pts.splice(i, 1);
                  changed = true;
                  i--;
                }
              }
            }
            return [...pts, pts[0]];
          }));
          const kept = polygons.filter((rings) => rings[0].length >= 4 && Math.abs(ringArea(rings[0])) >= 0.05).map((rings) => [rings[0], ...rings.slice(1).filter((ring) => ring.length >= 4 && Math.abs(ringArea(ring)) >= 0.05)]);
          if (!kept.length) return null;
          try {
            return kept.length === 1 ? t.polygon(kept[0]) : t.multiPolygon(kept);
          } catch (_) {
            return feature;
          }
        }
        const SQUEEZE_M = roomFit.SQUEEZE_M;
        const SERVICE_MAX_M2 = Object.freeze({ bathroom: 8, wc: 3, storage: 9 });
        const likelyBedrooms = (m2, era) => (era === "prewar" ? [48, 75, 100] : [40, 60, 80]).filter((limit) => m2 >= limit).length;
        function windowGroups(runs) {
          return runs.reduce((n, run) => {
            const lights = run.windows.slice().sort((a, b) => a[0] - b[0]);
            return n + lights.filter(([start], i) => !i || start - lights[i - 1][1] > 0.42).length;
          }, 0);
        }
        const HALL_SHARE = 0.18;
        const HALL_NO_LAYOUT = 0.45;
        const DOOR_RUN_M = INTERIOR_DOOR_M + 0.3;
        const CORRIDOR_M = 1.4;
        const SERVICE = /* @__PURE__ */ new Set(["bathroom", "wc", "storage"]);
        const SERVICE_DOOR_M = 0.7, SERVICE_RUN_M = SERVICE_DOOR_M + 0.2;
        const doorRun = (kind) => SERVICE.has(kind) ? SERVICE_RUN_M : DOOR_RUN_M;
        function bundle(t, features) {
          const parts = features.filter(Boolean).flatMap(polygonsOf);
          return parts.length ? t.multiPolygon(parts) : null;
        }
        function mainPart(t, feature) {
          let best = null;
          for (const rings of polygonsOf(feature)) {
            const part = t.polygon(rings);
            if (!best || area(part) > area(best)) best = part;
          }
          return best;
        }
        function outlineEdges(feature) {
          const edges = [];
          for (const rings of polygonsOf(feature)) rings.forEach((ring, index) => {
            const floorOnLeft = ringArea(ring) > 0 === (index === 0);
            for (let i = 0; i + 1 < ring.length; i++) {
              const a = ring[i], b = ring[i + 1], L = len(vec(a, b));
              if (L < 1e-6) continue;
              const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
              edges.push({ a, b, d, L, out: floorOnLeft ? [d[1], -d[0]] : [-d[1], d[0]] });
            }
          });
          return edges;
        }
        function sharedStretches(a, b, minM = 0.05) {
          const others = outlineEdges(b), pieces = [];
          for (const e of outlineEdges(a)) {
            const spans = [];
            for (const o of others) {
              if (Math.abs(e.d[0] * o.d[1] - e.d[1] * o.d[0]) > 0.02 || e.out[0] * o.out[0] + e.out[1] * o.out[1] > 0) continue;
              const w0 = vec(e.a, o.a), w1 = vec(e.a, o.b);
              if (Math.abs(w0[0] * e.d[1] - w0[1] * e.d[0]) > 0.03 || Math.abs(w1[0] * e.d[1] - w1[1] * e.d[0]) > 0.03) continue;
              const s0 = w0[0] * e.d[0] + w0[1] * e.d[1], s1 = w1[0] * e.d[0] + w1[1] * e.d[1];
              const lo = Math.max(0, Math.min(s0, s1)), hi = Math.min(e.L, Math.max(s0, s1));
              if (hi - lo > 1e-3) spans.push([lo, hi]);
            }
            spans.sort((x, y) => x[0] - y[0]);
            let run = null;
            const keep = () => {
              if (run && run[1] - run[0] > 1e-3) pieces.push({ p: add(e.a, e.d, run[0]), q: add(e.a, e.d, run[1]), d: e.d, out: e.out, lengthM: run[1] - run[0] });
            };
            for (const span of spans) {
              if (run && span[0] <= run[1] + 0.02) run[1] = Math.max(run[1], span[1]);
              else {
                keep();
                run = span.slice();
              }
            }
            keep();
          }
          const found = [];
          for (const piece of pieces) {
            const before = found.find((f) => f.d[0] * piece.d[0] + f.d[1] * piece.d[1] > 0.9995 && len(vec(f.q, piece.p)) <= 0.03);
            const after = found.find((f) => f !== before && f.d[0] * piece.d[0] + f.d[1] * piece.d[1] > 0.9995 && len(vec(piece.q, f.p)) <= 0.03);
            if (before) {
              before.q = piece.q;
              before.lengthM = len(vec(before.p, before.q));
            }
            if (before && after) {
              before.q = after.q;
              before.lengthM = len(vec(before.p, before.q));
              found.splice(found.indexOf(after), 1);
            } else if (!before && after) {
              after.p = piece.p;
              after.lengthM = len(vec(after.p, after.q));
            } else if (!before) found.push({ ...piece });
          }
          return found.filter((stretch) => stretch.lengthM >= minM);
        }
        const sharedLength = (a, b) => sharedStretches(a, b).reduce((sum, stretch) => sum + stretch.lengthM, 0);
        const SQUEEZED_KEEP = 4096;
        const squeezedAnswers = /* @__PURE__ */ new WeakMap();
        function squeezedZones(t, feature, minM = SQUEEZE_M, minM2 = 0.2) {
          const geometry = feature && (feature.type === "Feature" ? feature.geometry : feature);
          if (!squeezedAnswers.has(t)) squeezedAnswers.set(t, /* @__PURE__ */ new Map());
          const answers = squeezedAnswers.get(t), key = `${minM}|${minM2}|${JSON.stringify(geometry)}`;
          if (!answers.has(key)) {
            if (answers.size >= SQUEEZED_KEEP) answers.delete(answers.keys().next().value);
            answers.set(key, squeezedZonesOf(t, feature, minM, minM2));
          }
          return JSON.parse(JSON.stringify(answers.get(key)));
        }
        function squeezedZonesOf(t, feature, minM, minM2) {
          const rings = polygonsOf(feature).flatMap((r) => r);
          if (!rings.length) return [];
          const strips = [];
          for (const axis of [0, 1]) {
            const o = 1 - axis;
            const corners = [...new Set(rings.flatMap((ring) => ring.map((p) => Math.round(p[o] * 1e3) / 1e3)))].sort((a, b) => a - b);
            let open = [];
            const close = (run) => {
              if (run.reduce((sum, box) => sum + (box.a1 - box.a0) * (box.hi - box.lo), 0) < 0.8 * minM2) return;
              const side = (k, low) => [run[k].lo, run[k].hi].map((v) => axis === 0 ? [low ? run[k].a0 : run[k].a1, v] : [v, low ? run[k].a0 : run[k].a1]);
              const up = run.flatMap((_, k) => side(k, true)), down = run.flatMap((_, k) => side(run.length - 1 - k, false).reverse());
              strips.push(t.polygon([[...up, ...down, up[0]]]));
            };
            for (let k = 0; k + 1 < corners.length; k++) {
              const span = corners[k + 1] - corners[k], n = Math.max(1, Math.ceil(span / 0.2));
              if (span < 1e-4) continue;
              for (let i = 0; i < n; i++) {
                const lo = corners[k] + span * i / n, hi = corners[k] + span * (i + 1) / n, sv = (lo + hi) / 2;
                const xs = [];
                for (const ring of rings) for (let j = 0; j + 1 < ring.length; j++) {
                  const p = ring[j], q = ring[j + 1];
                  if (p[o] <= sv !== q[o] <= sv) xs.push(p[axis] + (sv - p[o]) * (q[axis] - p[axis]) / (q[o] - p[o]));
                }
                xs.sort((a, b) => a - b);
                const next = [];
                for (let j = 0; j + 1 < xs.length; j += 2) {
                  if (xs[j + 1] - xs[j] >= minM) continue;
                  const box = { a0: xs[j] - 5e-3, a1: xs[j + 1] + 5e-3, lo: lo - 5e-3, hi: hi + 5e-3 };
                  const at = open.findIndex((run) => {
                    const last = run[run.length - 1];
                    return Math.abs(last.hi - box.lo) < 0.02 && Math.min(last.a1, box.a1) - Math.max(last.a0, box.a0) > 0.01;
                  });
                  if (at >= 0) {
                    const run = open.splice(at, 1)[0];
                    run.push(box);
                    next.push(run);
                  } else next.push([box]);
                }
                open.forEach(close);
                open = next;
              }
            }
            open.forEach(close);
          }
          if (!strips.length) return [];
          const zones = [];
          const within = intersect(t, bundle(t, strips), feature);
          for (const part of within ? polygonsOf(within) : []) {
            const piece = t.polygon(part);
            if (area(piece) >= minM2) zones.push(piece);
          }
          return zones;
        }
        function withoutSqueezed(t, feature, minM = SQUEEZE_M, minM2 = 0.2) {
          const zones = feature ? squeezedZones(t, feature, minM, minM2) : [];
          if (!zones.length) return { floor: feature, zones };
          const floor = difference(t, feature, bundle(t, zones));
          return floor ? { floor, zones } : { floor: feature, zones: [] };
        }
        function doorOf(env) {
          if (env.door) return env.door;
          if (!env.doorX || !env.origin || !env.ex || !env.ey) return null;
          const x = (env.doorX[0] + env.doorX[1]) / 2, y = env.depthM - 0.3;
          return [env.origin[0] + env.ex[0] * x + env.ey[0] * y, env.origin[1] + env.ex[1] * x + env.ey[1] * y];
        }
        function evenDepths(r0, r1, depthAt, corners) {
          const n = Math.max(1, Math.round((r1 - r0) / 0.5));
          const samples = Array.from({ length: n }, (_, k) => {
            const s = r0 + (r1 - r0) * (k + 0.5) / n;
            return { s, d: depthAt(s) };
          });
          const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
          const cuts = [r0], groups = [[samples[0].d]];
          for (let k = 1; k < samples.length; k++) {
            const group = groups[groups.length - 1];
            if (Math.abs(samples[k].d - median(group)) <= 0.6) {
              group.push(samples[k].d);
              continue;
            }
            const corner = corners.find((c) => c > samples[k - 1].s && c < samples[k].s);
            cuts.push(corner ?? (samples[k - 1].s + samples[k].s) / 2);
            groups.push([samples[k].d]);
          }
          cuts.push(r1);
          const stretches = groups.map((group, k) => ({ t0: cuts[k], t1: cuts[k + 1], avail: median(group) }));
          for (let k = 0; k < stretches.length && stretches.length > 1; ) {
            if (stretches[k].t1 - stretches[k].t0 >= BEDROOM_MIN_M) {
              k++;
              continue;
            }
            const before = stretches[k - 1], after = stretches[k + 1];
            const into = !before ? after : !after ? before : before.t1 - before.t0 >= after.t1 - after.t0 ? before : after;
            into.t0 = Math.min(into.t0, stretches[k].t0);
            into.t1 = Math.max(into.t1, stretches[k].t1);
            stretches.splice(k, 1);
            k = 0;
          }
          stretches.forEach((stretch, k) => {
            stretch.cut0 = k > 0;
            stretch.cut1 = k < stretches.length - 1;
          });
          return stretches;
        }
        function furnishByDaylight(outline, given) {
          const env = { ...given, door: doorOf(given) }, { t } = env;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          const whole = outline && tidy(t, outline);
          if (!whole) return out;
          const { floor: flat, solid } = roomFloor(t, whole, env.door);
          out.partitions.push(...solid);
          const P = PARTITION_M, wallM = env.wallM, flatM2 = area(flat);
          const at = (f, s, depth) => add(add(f.a, f.d, s), f.inward, wallM + depth);
          const known = typeof env.bedrooms === "number" && Number.isFinite(env.bedrooms);
          const works = (kind, polygon) => roomWorks(env, kind, polygon);
          const joined = (a, b) => joinedFloor(t, a, b);
          const arrange = (floor, kept) => {
            const depthBehind = (f, s) => {
              let d = 0;
              while (d < 40 && inside(floor, at(f, s, d + 0.1))) d += 0.2;
              let lo = Math.max(0, d - 0.1), hi = d + 0.1;
              for (let i = 0; i < 8; i++) {
                const mid = (lo + hi) / 2;
                if (inside(floor, at(f, s, mid))) lo = mid;
                else hi = mid;
              }
              return lo;
            };
            const runs = [];
            for (const f of env.facades) {
              if (f.blind || f.party && !f.partyRuns?.length) continue;
              const run = facadeRun(t, floor, f, wallM);
              if (!run) continue;
              const corners = polygonsOf(floor).flatMap((rings) => rings.flatMap((ring) => ring.map((p) => (p[0] - f.a[0]) * f.d[0] + (p[1] - f.a[1]) * f.d[1])));
              for (const [r0, r1] of freeRuns(f, run, 1.2)) for (const { t0, t1, avail, cut0, cut1 } of evenDepths(r0, r1, (s) => depthBehind(f, s), corners)) {
                if (avail < 1.5) continue;
                const service = t1 - t0 >= LONG_RUN_M ? HALL_ONLY_M : env.serviceDepthM ?? SERVICE_MIN_M;
                const depthM = avail < ROOM_MIN_DEPTH_M + HALL_ONLY_M ? avail : avail < ROOM_MIN_DEPTH_M + service ? avail - HALL_ONLY_M : avail <= ROOM_DEPTH_M + service ? avail - service : Math.min(ROOM_DEEP_M, Math.max(ROOM_DEPTH_M, (avail - service) / 2));
                const seen = (env.observedFacades || []).filter((o) => o.facadeIndex === f.index && o.centre >= t0 && o.centre <= t1);
                const windows = seen.filter((o) => !o.service && (o.kind === "window" || o.kind === "balcony_door")).map((o) => o.run || [o.centre, o.centre]);
                const reviewed = env.observedFacades?.some((o) => o.kind === "window_coverage" && o.facadeIndex === f.index && o.run?.[0] <= t0 + 0.1 && o.run[1] >= t1 - 0.1);
                if (env.reconstruct && !windows.length && (reviewed || seen.length && seen.every((o) => o.service || ["blank", "stair_window"].includes(o.kind)))) continue;
                runs.push({ f, t0, t1, cut0, cut1, depthM, windows, reviewed, distance: env.door ? len(vec(at(f, (t0 + t1) / 2, 0), env.door)) : 0 });
              }
            }
            runs.sort((a, b) => (env.reconstruct ? Number(!!b.windows.length) - Number(!!a.windows.length) : 0) || a.distance - b.distance);
            if (!runs.length) return null;
            let entry = kept || null;
            if (!kept && env.door && (flatM2 >= 40 || known && env.bedrooms > 0)) {
              const bands = runs.map((run) => t.polygon([[
                at(run.f, run.t0 - 0.3, -wallM - 0.35),
                at(run.f, run.t1 + 0.3, -wallM - 0.35),
                at(run.f, run.t1 + 0.3, run.depthM),
                at(run.f, run.t0 - 0.3, run.depthM),
                at(run.f, run.t0 - 0.3, -wallM - 0.35)
              ]]));
              const behind = withoutSqueezed(t, difference(t, flat, bundle(t, bands)), SQUEEZE_M, 0).floor;
              const inner = behind ? polygonsOf(behind).map((rings) => t.polygon(rings)).filter((piece) => area(piece) >= 1) : [];
              if (!inner.some((piece) => inside(piece, env.door))) {
                const offWall = (e) => {
                  const w = vec(e.a, env.door), s = Math.max(0, Math.min(e.L, w[0] * e.d[0] + w[1] * e.d[1]));
                  return len(vec(add(e.a, e.d, s), env.door));
                };
                const wall = outlineEdges(flat).filter((e) => e.L >= 0.8).reduce((best, e) => !best || offWall(e) < offWall(best) ? e : best, null);
                if (wall && offWall(wall) <= 0.8) {
                  const into = [-wall.out[0], -wall.out[1]], sD = (env.door[0] - wall.a[0]) * wall.d[0] + (env.door[1] - wall.a[1]) * wall.d[1];
                  const pt = (s, c) => add(add(wall.a, wall.d, s), into, c);
                  const reachAlong = (origin, axis) => {
                    const endOn = (p) => inner.some((piece) => inside(piece, p)) || runs.some((run, i) => Math.abs(run.f.d[0] * axis[0] + run.f.d[1] * axis[1]) < 0.5 && inside(bands[i], p));
                    for (let k = 0.5; k <= 16; k += 0.25) {
                      const p = add(origin, axis, k);
                      if (!inside(flat, p)) return k - 0.25;
                      if (!endOn(p)) continue;
                      let lo = k - 0.25, hi = k;
                      for (let i = 0; i < 5; i++) {
                        const mid = (lo + hi) / 2;
                        if (endOn(add(origin, axis, mid))) hi = mid;
                        else lo = mid;
                      }
                      return hi;
                    }
                    return 16;
                  };
                  const strip2 = env.corridor ? (() => {
                    const W = CORRIDOR_M, back = [-wall.d[0], -wall.d[1]];
                    const alongWall = [reachAlong(pt(sD, W / 2), back), reachAlong(pt(sD, W / 2), wall.d)], straightIn = reachAlong(pt(sD, 0.1), into);
                    if (Math.max(alongWall[0] + alongWall[1], straightIn) < 2.5) return null;
                    if (alongWall[0] + alongWall[1] >= straightIn) {
                      const a2 = sD - Math.max(0.7, alongWall[0]), b2 = sD + Math.max(0.7, alongWall[1]);
                      return t.polygon([[pt(a2, -0.35), pt(b2, -0.35), pt(b2, W), pt(a2, W), pt(a2, -0.35)]]);
                    }
                    let a = sD - W / 2, b = sD + W / 2;
                    for (let k = 0.05; k < SQUEEZE_M; k += 0.05) if (!inside(flat, pt(a - k, 1))) {
                      a -= k + 0.05;
                      break;
                    }
                    for (let k = 0.05; k < SQUEEZE_M; k += 0.05) if (!inside(flat, pt(b + k, 1))) {
                      b += k + 0.05;
                      break;
                    }
                    return t.polygon([[pt(a, -0.35), pt(b, -0.35), pt(b, straightIn + 0.1), pt(a, straightIn + 0.1), pt(a, -0.35)]]);
                  })() : null;
                  let reach = null;
                  for (const dir of [-1, 1]) for (let k = 0.7; k <= 10; k += 0.25) {
                    const sK = sD + dir * k, p = pt(sK, HALL_WIDTH_M / 2);
                    if (sK < -HALL_WIDTH_M || sK > wall.L + HALL_WIDTH_M || !inside(flat, p)) break;
                    if (inner.some((piece) => inside(piece, p))) {
                      if (reach === null || k < Math.abs(reach - sD)) reach = sK + dir * 0.1;
                      break;
                    }
                  }
                  let s0 = Math.min(sD - 0.7, reach ?? sD), s1 = Math.max(sD + 0.7, reach ?? sD);
                  for (let k = 0.05; k < SQUEEZE_M; k += 0.05) if (!inside(flat, pt(s0 - k, HALL_WIDTH_M / 2))) {
                    s0 -= k + 0.05;
                    break;
                  }
                  for (let k = 0.05; k < SQUEEZE_M; k += 0.05) if (!inside(flat, pt(s1 + k, HALL_WIDTH_M / 2))) {
                    s1 += k + 0.05;
                    break;
                  }
                  const free = intersect(t, flat, strip2 || t.polygon([[pt(s0, -0.35), pt(s1, -0.35), pt(s1, HALL_WIDTH_M), pt(s0, HALL_WIDTH_M), pt(s0, -0.35)]]));
                  const part = free && (polygonsOf(free).map((rings) => t.polygon(rings)).find((piece) => inside(piece, env.door)) || null);
                  if (part && area(part) >= 1) entry = part;
                }
              }
            }
            const ends = runs.map((run) => [at(run.f, run.t0, 0), at(run.f, run.t1, 0)]);
            let frontage = runs.reduce((sum, run) => sum + run.t1 - run.t0, 0);
            runs.forEach((run, i) => runs.forEach((other, j) => {
              if (j <= i || run.f === other.f) return;
              if (ends[i].some((p) => ends[j].some((q) => len(vec(p, q)) < 0.8))) frontage -= Math.min(run.depthM, other.depthM) + P;
            }));
            let beds = known ? Math.max(0, env.bedrooms) : likelyBedrooms(flatM2, env.reconstruct ? env.era : null);
            if (env.reconstruct && !known && runs.every((run) => run.reviewed)) beds = Math.min(beds, Math.max(0, windowGroups(runs) - 1));
            while (beds > 0 && LIVING_MIN_M + beds * (BEDROOM_MIN_M + P) > frontage) beds--;
            const bayW = env.bayWidthM >= 2.8 && env.bayWidthM <= 4.5 ? env.bayWidthM : BEDROOM_WIDTH_M;
            const queue = [
              { kind: "living", w: LIVING_NOM_M, min: LIVING_MIN_M, max: LIVING_MAX_M },
              ...Array.from({ length: beds }, () => ({ kind: "bedroom", w: bayW, min: BEDROOM_MIN_M, max: BEDROOM_MAX_M })),
              // (a studio cooks in its living room)
              ...flatM2 >= 40 && !env.openKitchen ? [{ kind: "kitchen", w: KITCHEN_WIDTH_M, min: 2.2, max: KITCHEN_MAX_M }] : []
            ];
            const needed = queue.filter((room) => room.kind !== "kitchen");
            const nominal = needed.reduce((sum, room) => sum + room.w + P, 0);
            if (frontage < nominal) needed.forEach((room) => {
              room.w = Math.max(room.min, room.w * frontage / nominal);
            });
            const kitchenAt = queue.findIndex((room) => room.kind === "kitchen");
            if (kitchenAt > 1 && frontage >= nominal + KITCHEN_WIDTH_M + P) queue.splice(1, 0, queue.splice(kitchenAt, 1)[0]);
            let all2 = null;
            const tiles2 = [];
            const shapeFor = (r) => {
              const { f, s0, s1, d } = r;
              const along = Math.abs(f.d[0]) >= Math.abs(f.d[1]) ? 0 : 1, across = 1 - along;
              const sign = Math.sign(f.inward[across]);
              const back = at(f, r.runCentre, 0)[across] + sign * d;
              const street = sign * Math.min(sign * at(f, s0, 0)[across], sign * at(f, s1, 0)[across]) - sign * (wallM + 0.35);
              const point = (s, side) => {
                if (!env.reconstruct) return at(f, s, side === "back" ? d : -wallM);
                const p = at(f, s, 0);
                p[across] = side === "back" ? back : street;
                return p;
              };
              const quad = t.polygon([[point(s0, "front"), point(s1, "front"), point(s1, "back"), point(s0, "back"), point(s0, "front")]]);
              let polygon = intersect(t, floor, quad);
              if (polygon && all2) polygon = difference(t, polygon, all2);
              if (polygon && entry) polygon = difference(t, polygon, entry);
              return polygon ? mainPart(t, polygon) : null;
            };
            const place = (r, polygon) => {
              const tile = { ...r, polygon };
              tiles2.push(tile);
              all2 = bundle(t, tiles2.map((placed) => placed.polygon));
              return tile;
            };
            for (const run of runs) {
              const free = (s2) => !all2 || !inside(all2, at(run.f, s2, Math.min(1, run.depthM / 2)));
              let t0 = run.t0, t1 = run.t1;
              while (t0 < t1 && !free(t0 + 0.05)) t0 += 0.1;
              while (t1 > t0 && !free(t1 - 0.05)) t1 -= 0.1;
              if (t0 > run.t0) t0 += P;
              if (t1 < run.t1) t1 -= P;
              const length = t1 - t0, here = [];
              const [g0, g1] = [run.t0, run.t1];
              let x = 0;
              const headroom = (r) => r.max - r.w;
              while (length - x >= 1.5) {
                if (!queue.length && (flatM2 < 40 || env.reconstruct && known)) break;
                const rest = length - x;
                const least = (room2) => Math.max(room2.min, (MIN_ROOM_M2[room2.kind] || 0) / Math.max(1, run.depthM - P) + P);
                const deep = (room2) => !env.reconstruct || !roomFit.limits[room2.kind] || run.depthM - P >= Math.min(roomFit.limits[room2.kind].width, roomFit.limits[room2.kind].depth);
                const fitsRun = (room2) => rest >= least(room2) && deep(room2);
                if (queue.length && !here.length && !fitsRun(queue[0])) {
                  const room2 = queue.findIndex((waiting) => waiting.kind !== "kitchen" && fitsRun(waiting)), k = room2 > 0 ? room2 : queue.findIndex(fitsRun);
                  if (k > 0) queue.unshift(queue.splice(k, 1)[0]);
                }
                const room = queue.length ? queue[0] : { kind: "room", w: bayW, min: BEDROOM_MIN_M, max: BEDROOM_MAX_M };
                if (!fitsRun(room)) {
                  if (here.length || room.kind !== "kitchen") break;
                  queue.shift();
                  continue;
                }
                if (!queue.length && here.length && (flatM2 < 40 || here.reduce((sum, r) => sum + headroom(r), 0) >= rest)) break;
                const w = Math.min(Math.max(room.w, least(room)), rest);
                here.push({ kind: room.kind, w, min: room.min, max: room.max, waiting: queue.length ? room : null });
                queue.shift();
                x += w + P;
              }
              if (!here.length) continue;
              let spare = length - here.reduce((sum, r) => sum + r.w, 0) - P * (here.length - 1);
              for (const r of here.slice().sort((a, b) => (b.kind === "living") - (a.kind === "living") || headroom(b) - headroom(a))) {
                const add2 = Math.min(spare, Math.max(0, headroom(r)));
                r.w += add2;
                spare -= add2;
              }
              if (spare > 0) (here.find((r) => r.kind !== "kitchen") || here[0]).w += spare;
              const forward = !env.door || len(vec(at(run.f, t0, 0), env.door)) <= len(vec(at(run.f, t1, 0), env.door));
              if (env.reconstruct && run.windows.length) {
                const spans = run.windows.map(([a, b]) => forward ? [a - t0, b - t0] : [t1 - b, t1 - a]).sort((a, b) => a[0] - b[0]);
                const piers = spans.slice(1).flatMap(([edge], i) => edge - spans[i][1] >= P ? [(edge + spans[i][1]) / 2] : []);
                const clearsGlass = (s2) => spans.every(([a, b]) => s2 <= a - P / 2 || s2 >= b + P / 2);
                const pierEdges = spans.flatMap(([a, b]) => [a - P / 2, b + P / 2]);
                let start = 0;
                for (let i = 0; i + 1 < here.length; i++) {
                  const left2 = here[i], right = here[i + 1], cut = start + left2.w;
                  const crossesGlass = !clearsGlass(cut);
                  const fits = (s2) => s2 >= start + left2.min && s2 <= cut + right.w - right.min && clearsGlass(s2);
                  const candidates = piers.filter(fits);
                  if (crossesGlass && !candidates.length) candidates.push(...pierEdges.filter(fits));
                  const nearest = candidates.sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut))[0];
                  if (nearest !== void 0 && (crossesGlass || Math.abs(nearest - cut) <= 1.4)) {
                    left2.w += nearest - cut;
                    right.w -= nearest - cut;
                  }
                  start += left2.w;
                }
              }
              let s = 0, before = null, orphan = null;
              for (const r of here) {
                const a = s, b = s + r.w;
                const first2 = r === here[0], last = r === here[here.length - 1];
                const e0 = run.cut0 ? g0 : g0 - 0.3, e1 = run.cut1 ? g1 : g1 + 0.3;
                const s0 = forward ? first2 ? e0 : t0 + a : last ? e0 : t1 - b, s1 = forward ? last ? e1 : t0 + b : first2 ? e1 : t1 - a;
                const spec = { kind: r.kind, f: run.f, s0, s1, d: run.depthM, runCentre: (run.t0 + run.t1) / 2 };
                const polygon = shapeFor(spec);
                if (works(r.kind, polygon)) {
                  const whole2 = orphan && joined(orphan, polygon);
                  before = place(spec, whole2 && works(r.kind, whole2) ? whole2 : polygon);
                  orphan = null;
                } else {
                  if (r.waiting) queue.unshift(r.waiting);
                  const whole2 = before && polygon && area(polygon) > 0.3 ? joined(before.polygon, polygon) : null;
                  if (whole2 && works(before.kind, whole2)) {
                    before.polygon = whole2;
                    all2 = bundle(t, tiles2.map((placed) => placed.polygon));
                  } else orphan = polygon && area(polygon) > 0.3 ? polygon : null;
                }
                s = b;
              }
            }
            if (tiles2.length && !tiles2.some((tile) => tile.kind === "living")) {
              const largest = tiles2.filter((tile) => works("living", tile.polygon)).sort((a, b) => area(b.polygon) - area(a.polygon))[0];
              if (largest) largest.kind = "living";
            }
            return { runs, entry, tiles: tiles2, all: all2 };
          };
          const first = arrange(flat, null);
          if (!first) {
            if (!env.reconstruct) out.rooms.push({ kind: "room", polygon: flat, areaM2: Math.round(flatM2 * 10) / 10 });
            return out;
          }
          const leftOf = (plan2) => {
            const rest = withoutSqueezed(t, plan2.all ? difference(t, flat, plan2.all) : flat, SQUEEZE_M, 0);
            const pieces2 = rest.floor ? polygonsOf(rest.floor).map((rings) => t.polygon(rings)).filter((piece) => area(piece) > 0.02) : [];
            const sizeable = pieces2.filter((piece) => area(piece) > 0.5);
            let hall2 = env.door && sizeable.find((piece) => inside(piece, env.door)) || null;
            if (!hall2 && sizeable.length) hall2 = sizeable.reduce((best, piece) => area(piece) > area(best) ? piece : best);
            const corridors = plan2.kept ? sizeable.filter((piece) => {
              const on = piece === hall2 ? null : intersect(t, piece, plan2.kept);
              return !!on && area(on) > 0.5 * area(piece);
            }) : [];
            return { pieces: pieces2, hall: hall2, corridors };
          };
          let plan = first;
          if (env.corridor) {
            const W = CORRIDOR_M, less = (kept) => difference(t, flat, kept);
            const stranded = (candidate) => {
              const left2 = leftOf(candidate), ways2 = [left2.hall, ...left2.corridors].filter(Boolean);
              if (!ways2.length) ways2.push(...candidate.tiles.filter((tile) => tile.kind === "living" && env.door && inside(tile.polygon, env.door)).map((tile) => tile.polygon));
              for (let grew = true; grew; ) {
                grew = false;
                for (const tile of candidate.tiles) {
                  if (tile.kind !== "living" || ways2.includes(tile.polygon) || !ways2.some((way) => sharedStretches(way, tile.polygon).some((stretch) => stretch.lengthM >= 0.6))) continue;
                  ways2.push(tile.polygon);
                  grew = true;
                }
              }
              return candidate.tiles.filter((tile) => !ways2.includes(tile.polygon) && !ways2.some((way) => doorableFloors(way, tile.polygon))).length;
            };
            const backOf = (candidate, run) => {
              const d = run.depthM, f = run.f;
              if (d - W < BEDROOM_MIN_M) return null;
              let spans = [[run.cut0 ? run.t0 : run.t0 - 0.3, run.cut1 ? run.t1 : run.t1 + 0.3]];
              if (d - W < ROOM_MIN_DEPTH_M) {
                for (const tile of candidate.tiles.filter((tile2) => tile2.kind === "living" && tile2.f === f)) {
                  spans = spans.flatMap(([a2, b2]) => [[a2, Math.min(b2, tile.s0)], [Math.max(a2, tile.s1), b2]]).filter(([a2, b2]) => b2 - a2 > BEDROOM_MIN_M);
                }
              }
              if (!spans.length) return null;
              const [a, b] = spans.reduce((best, span) => span[1] - span[0] > best[1] - best[0] ? span : best);
              const along = Math.abs(f.d[0]) >= Math.abs(f.d[1]) ? 0 : 1, across = 1 - along, sign = Math.sign(f.inward[across]), centre = (run.t0 + run.t1) / 2;
              const pt = (s, depth) => {
                if (!env.reconstruct) return at(f, s, depth);
                const p = at(f, s, 0);
                p[across] = at(f, centre, 0)[across] + sign * depth;
                return p;
              };
              let strip2 = intersect(t, flat, t.polygon([[pt(a, d - W), pt(b, d - W), pt(b, d), pt(a, d), pt(a, d - W)]]));
              if (strip2 && candidate.kept) strip2 = difference(t, strip2, candidate.kept);
              strip2 = strip2 ? mainPart(t, strip2) : null;
              return strip2 && area(strip2) >= 2 ? strip2 : null;
            };
            if (first.entry) plan = { ...arrange(less(first.entry), first.entry) || first, kept: first.entry, strips: [first.entry] };
            for (let round = 0; round < 2; round++) {
              const now = stranded(plan);
              if (!now) break;
              let best = null;
              for (const run of plan.runs) {
                const strip2 = backOf(plan, run);
                if (!strip2) continue;
                const kept = bundle(t, [plan.kept, strip2]), next = arrange(less(kept), kept);
                if (!next) continue;
                const left2 = stranded({ ...next, kept });
                if (left2 < now && (!best || left2 < best.left)) best = { left: left2, plan: { ...next, kept, strips: [...plan.strips || [], strip2] } };
              }
              if (!best) break;
              plan = best.plan;
            }
          }
          const { tiles, all } = plan;
          const kitchenInside = !tiles.some((tile) => tile.kind === "kitchen");
          const door = env.door || null, left = leftOf(plan), { pieces } = left;
          let hall = left.hall;
          const others = pieces.filter((piece) => piece !== hall && !left.corridors.includes(piece));
          const carved = [];
          const carve = (piece, wantM2, from, kind, minLeftM2 = 1.5, accept = null, within = null) => {
            const [x0, y0, x1, y1] = bbox(within || piece);
            const tries = [];
            for (const alongU of [x1 - x0 >= y1 - y0, x1 - x0 < y1 - y0]) {
              const a0 = alongU ? x0 : y0, a1 = alongU ? x1 : y1, c0 = alongU ? y0 : x0, c1 = alongU ? y1 : x1;
              const fa = from ? alongU ? from[0] : from[1] : a0, fc = from ? alongU ? from[1] : from[0] : c0;
              const farA = Math.abs(fa - a0) <= Math.abs(fa - a1), farC = Math.abs(fc - c0) <= Math.abs(fc - c1);
              tries.push([alongU, farA, farC], [alongU, farA, !farC], [alongU, !farA, farC], [alongU, !farA, !farC]);
            }
            for (const [alongU, highA, highC] of tries) {
              const a0 = alongU ? x0 : y0, a1 = alongU ? x1 : y1, c0 = alongU ? y0 : x0, c1 = alongU ? y1 : x1;
              const box = (p0, p1, q0, q1) => alongU ? rect(t, Math.min(p0, p1), Math.max(p0, p1), Math.min(q0, q1), Math.max(q0, q1)) : rect(t, Math.min(q0, q1), Math.max(q0, q1), Math.min(p0, p1), Math.max(p0, p1));
              const cross = c1 - c0, whole2 = cross <= 3 || cross - 2.4 < 1.2;
              const h = whole2 ? cross : 2.4;
              const minSide = MIN_SIDE_M[kind] || 1.2;
              const deep = Math.min(4, Math.max(minSide, wantM2 / h));
              if (a1 - a0 - deep - P < 1.3) continue;
              const cut = highA ? a1 - deep : a0 + deep, far = highA ? a1 + 1 : a0 - 1;
              const side = highC ? c1 - h : c0 + h, edgeC = highC ? c1 + 1 : c0 - 1;
              const clip = intersect(t, piece, whole2 ? box(cut, far, c0 - 1, c1 + 1) : box(cut, far, side, edgeC));
              const room = clip ? mainPart(t, clip) : null;
              if (!room || door && inside(room, door)) continue;
              const [r0, s0, r1, s1] = bbox(room);
              const within2 = [[[r0 + P / 2, s0 + P / 2], [r1 - P / 2, s0 + P / 2], [r1 - P / 2, s1 - P / 2], [r0 + P / 2, s1 - P / 2]]];
              if (Math.min(r1 - r0, s1 - s0) < 0.9 * minSide || area(room) < 0.9 * (r1 - r0) * (s1 - s0) || area(room) < 0.85 * Math.max(0.6 * wantM2, MIN_ROOM_M2[kind] || 0) || !roomFit.usableRoom(kind, within2)) continue;
              const left2 = difference(t, piece, room);
              if (!left2 || polygonsOf(left2).filter((rings) => area(t.polygon(rings)) > 0.05).length !== 1 || area(left2) < minLeftM2) continue;
              const clear = withoutSqueezed(t, left2, SQUEEZE_M, 0).floor;
              if (!clear || polygonsOf(clear).filter((rings) => area(t.polygon(rings)) > 0.3).length !== 1) continue;
              if (accept && !accept(room, mainPart(t, clear), kind)) continue;
              carved.push({ kind, polygon: room });
              return mainPart(t, left2);
            }
            return null;
          };
          const doorable = doorableFloors;
          const staysHall = (piece) => {
            const served = tiles.filter((tile) => doorable(piece, tile.polygon)), living = tiles.filter((tile) => tile.kind === "living");
            const before = carved.filter((room) => doorable(piece, room.polygon, doorRun(room.kind)));
            return (room, left2, kind) => (!door || inside(left2, door)) && doorable(room, left2, doorRun(kind)) && before.every((other) => doorable(left2, other.polygon, doorRun(other.kind))) && served.every((tile) => doorable(left2, tile.polygon) || tile.kind !== "living" && living.some((way) => doorable(way.polygon, tile.polygon)));
          };
          const hasBath = () => carved.some((room) => room.kind === "bathroom");
          if (hall) {
            let afterBath = null;
            for (const strip2 of plan.strips || []) for (const wantM2 of [BATH_M2, 3.4, 2.8]) afterBath = afterBath || carve(hall, wantM2, door, "bathroom", 1.5, staysHall(hall), strip2);
            afterBath = afterBath || carve(hall, flatM2 < 40 ? 3.2 : BATH_M2, door, "bathroom", flatM2 < 40 ? 1 : 1.5, staysHall(hall)) || (flatM2 >= 40 ? carve(hall, 3.4, door, "bathroom", 1.5, staysHall(hall)) : null);
            if (afterBath) {
              const whole2 = hall, came = carved.length;
              hall = afterBath;
              if (kitchenInside && !env.reconstruct && area(hall) > 14) hall = carve(hall, 7, door, "kitchen", 1.5, staysHall(hall)) || hall;
              const hallMaxM2 = Math.max(8, 0.12 * flatM2);
              for (const [kind, wantM2] of [...flatM2 >= 70 ? [["wc", 1.8]] : [], ["storage", STORE_M2]]) {
                if (area(hall) <= hallMaxM2 + wantM2) continue;
                hall = carve(hall, wantM2, door, kind, 1.5, staysHall(hall)) || hall;
              }
              if (carved.length === came && flatM2 >= 40 && area(hall) > hallMaxM2 + STORE_M2) {
                const bath = carved.pop(), wantM2 = Math.min(SERVICE_MAX_M2.bathroom - 0.5, area(bath.polygon) + area(hall) - hallMaxM2);
                const larger = wantM2 > area(bath.polygon) + 0.5 ? carve(whole2, wantM2, door, "bathroom", 1.5, staysHall(whole2)) : null;
                if (larger) hall = larger;
                else carved.push(bath);
              }
            }
          }
          const ways = () => [hall, ...tiles.filter((tile) => tile.kind === "living").map((tile) => tile.polygon)].filter(Boolean);
          if (!hasBath()) {
            for (const piece of others.filter((piece2) => area(piece2) >= 2.5 && !(door && inside(piece2, door)) && ways().some((way) => doorable(piece2, way))).sort((a, b) => area(a) - area(b))) {
              if (area(piece) <= 8) {
                carved.push({ kind: "bathroom", polygon: piece });
                others.splice(others.indexOf(piece), 1);
                break;
              }
              const way = ways().find((w) => doorable(piece, w));
              const meet = sharedStretches(piece, way).sort((a, b) => b.lengthM - a.lengthM)[0];
              const [x0, y0, x1, y1] = bbox(piece), near = add(meet.p, meet.d, meet.lengthM / 2);
              const left2 = carve(piece, BATH_M2, [x0 + x1 - near[0], y0 + y1 - near[1]], "bathroom", 1, (room) => ways().some((w) => doorable(room, w)));
              if (!left2) continue;
              others[others.indexOf(piece)] = left2;
              break;
            }
          }
          if (!hasBath()) {
            const hosts = [...tiles.filter((room) => room.kind === "living"), ...tiles.filter((room) => room.kind !== "living").sort((a, b) => area(b.polygon) - area(a.polygon))];
            const wantM2 = flatM2 < 40 ? 3.4 : BATH_M2;
            const access = (host, rest, room) => {
              const added = room ? [{ kind: "bathroom", polygon: room }] : [];
              const nodes = [
                ...tiles.map((tile) => ({ kind: tile.kind, polygon: tile === host ? rest : tile.polygon })),
                ...carved,
                ...added,
                ...[hall, ...left.corridors].filter(Boolean).map((polygon) => ({ kind: "hall", polygon }))
              ];
              const plan2 = waysIn(nodes, { ...env, door });
              if (added.length && plan2.unreached.includes(added[0])) return Infinity;
              return 10 * plan2.unreached.length + plan2.steps.filter((step) => step.through && step.to !== added[0]).length;
            };
            const asIs = access(null, null, null);
            for (const beside of hall ? [true, false] : [false]) {
              for (const host of hosts) {
                const left2 = carve(
                  host.polygon,
                  wantM2,
                  at(host.f, (host.s0 + host.s1) / 2, 0),
                  "bathroom",
                  flatM2 < 40 ? 9 : MIN_ROOM_M2[host.kind] || 8,
                  (room, rest) => works(host.kind, rest) && !squeezedZones(t, rest, SQUEEZE_M, 0.03).length && (!beside || doorable(room, hall)) && access(host, rest, room) <= asIs
                );
                if (!left2) continue;
                host.polygon = left2;
                break;
              }
              if (hasBath()) break;
            }
          }
          if (!hasBath()) {
            const spare = others.findIndex((piece) => area(piece) >= 2.5 && area(piece) <= 8 && !(door && inside(piece, door)));
            if (spare >= 0) carved.push({ kind: "bathroom", polygon: others.splice(spare, 1)[0] });
          }
          settleTiles(t, flat, [...tiles, ...carved, ...[hall, ...left.corridors].filter(Boolean).map((polygon) => ({ kind: "hall", polygon }))], out, { ...env, door });
          if (plan.kept) out.corridor = true;
          glaze(out, { ...env, balconies: env.reconstruct && env.balconies });
          return out;
        }
        function joinedFloor(t, a, b) {
          const whole = tidy(t, unionAll(t, [a, b]));
          return whole && polygonsOf(whole).length === 1 && area(whole) > area(a) + area(b) - 0.05 ? whole : null;
        }
        function roomWorks(env, kind, polygon) {
          return !!polygon && area(polygon) >= (kind === "room" ? MIN_ROOM_M2.room : 3) && (!env.reconstruct || roomFit.usableRoom(kind, polygonsOf(polygon)[0]));
        }
        const doorableFloors = (a, b, runM = DOOR_RUN_M) => sharedStretches(a, b).some((stretch) => stretch.lengthM >= runM);
        const leftoverKind = (piece) => area(piece) <= STORE_MAX_M2 ? "storage" : "hall";
        function settleTiles(t, flat, nodes, out, env) {
          const door = env.door || null, flatM2 = area(flat), wallM = env.wallM;
          const joined = (a, b) => joinedFloor(t, a, b);
          const taken = bundle(t, nodes.map((node) => node.polygon));
          const rest = withoutSqueezed(t, taken ? difference(t, flat, taken) : flat, SQUEEZE_M, 0);
          const others = rest.floor ? polygonsOf(rest.floor).map((rings) => t.polygon(rings)).filter((piece) => area(piece) > 0.02) : [];
          const holds2 = (node, piece) => !SERVICE_MAX_M2[node.kind] || area(node.polygon) + area(piece) <= SERVICE_MAX_M2[node.kind];
          const inset = (feature) => polygonsOf(grownBy(t, feature, -PARTITION_M / 2))[0];
          const works = (node, floor) => !env.reconstruct || !roomFit.limits[node.kind] || roomFit.usableRoom(node.kind, inset(floor));
          const shapely = (node, floor) => !roomFit.MIN_FILL[node.kind] || roomFit.shapeOf(polygonsOf(floor)[0]).fill >= roomFit.MIN_FILL[node.kind];
          const keeps = [
            (node, whole) => (works(node, whole) || !works(node, node.polygon)) && (shapely(node, whole) || !shapely(node, node.polygon)),
            (node, whole) => works(node, whole) || !works(node, node.polygon)
          ];
          const takerOf = (able, anyone = false) => able.find((x) => keeps[0](x.node, x.whole)) || able.find((x) => keeps[1](x.node, x.whole)) || (anyone ? able[0] : null) || null;
          const absorb = (piece) => {
            const able = nodes.filter((node) => holds2(node, piece)).map((node) => ({ node, m: sharedLength(piece, node.polygon) })).filter((x) => x.m >= 0.3).sort((a, b) => (b.node.kind === "hall" && b.m >= SQUEEZE_M) - (a.node.kind === "hall" && a.m >= SQUEEZE_M) || b.m - a.m).map(({ node }) => ({ node, whole: joined(node.polygon, piece) })).filter((x) => x.whole);
            const taker = takerOf(able, area(piece) <= 0.5);
            if (taker) taker.node.polygon = taker.whole;
            return !!taker;
          };
          const maxStores = flatM2 >= 90 ? 2 : 1;
          let stores = nodes.filter((node) => node.kind === "storage").length;
          for (const piece of others.slice().sort((a, b) => area(a) - area(b))) {
            const entry = !!door && inside(piece, door), kind = entry ? "hall" : leftoverKind(piece);
            const [p0, q0, p1, q1] = bbox(piece);
            const pieceRings = polygonsOf(piece)[0];
            const sliver = Math.min(p1 - p0, q1 - q0) < 1 || kind === "storage" && pieceRings && roomFit.elongatedStorage(pieceRings) || (env.facades || []).some((f) => !f.blind && !f.party && facadeRun(t, piece, f, wallM));
            if ((entry ? area(piece) < 1 : area(piece) < LEFTOVER_M2 || sliver || kind === "storage" && stores >= maxStores) && absorb(piece)) continue;
            if (area(piece) <= 0.5) continue;
            if (kind === "storage") stores++;
            nodes.push({ kind, polygon: piece });
          }
          const give = (zone, from) => {
            const able = nodes.filter((other) => other !== from).map((other) => ({ node: other, m: sharedLength(zone, other.polygon) })).filter((x) => x.m >= 0.5).sort((a, b) => b.m - a.m).map(({ node }) => ({ node, whole: joined(node.polygon, zone) })).filter((x) => x.whole && !squeezedZones(t, x.whole).some((z) => {
              const o = intersect(t, z, zone);
              return o && area(o) > 0.5 * area(zone);
            }));
            const taker = takerOf(able, true);
            if (taker) taker.node.polygon = taker.whole;
            return !!taker;
          };
          for (const zone of rest.zones) {
            const [a0, b0, a1, b1] = bbox(zone);
            if (area(zone) / Math.max(a1 - a0, b1 - b0, 0.01) < 0.04) continue;
            if (give(zone, null) || !door || !inside(zone, door)) continue;
            const halls = nodes.filter((node) => node.kind === "hall").map((node) => ({ node, whole: joined(node.polygon, zone) })).filter((x) => x.whole);
            if (halls.length) halls[0].node.polygon = halls[0].whole;
            else nodes.push({ kind: "hall", polygon: zone });
          }
          const setFloor = (node, floor) => {
            const parts = floor ? polygonsOf(floor).map((rings) => t.polygon(rings)).filter((part) => area(part) > 0.02).sort((a, b) => area(b) - area(a)) : [];
            if (!parts.length) {
              nodes.splice(nodes.indexOf(node), 1);
              return;
            }
            const main = node.kind === "hall" && door && parts.find((part) => inside(part, door)) || parts[0];
            node.polygon = main;
            for (const part of parts) {
              if (part === main) continue;
              const takers = nodes.filter((other) => other !== node && holds2(other, part)).map((other) => ({ other, m: sharedLength(part, other.polygon) })).filter((x) => x.m >= 0.3).sort((a, b) => (b.other.kind === "hall" && b.m >= SQUEEZE_M) - (a.other.kind === "hall" && a.m >= SQUEEZE_M) || b.m - a.m);
              const taker = takerOf(takers.map(({ other }) => ({ node: other, whole: joined(other.polygon, part) })).filter((x) => x.whole), area(part) <= 0.5);
              if (taker) taker.node.polygon = taker.whole;
              else if (area(part) > 0.5) nodes.push({ kind: leftoverKind(part), polygon: part });
            }
          };
          for (let pass = 0; pass < 6; pass++) {
            let moved = false;
            for (const node of nodes.slice()) {
              if (!nodes.includes(node)) continue;
              for (const zone of squeezedZones(t, node.polygon, SQUEEZE_M, 0.03)) {
                const less = difference(t, node.polygon, zone);
                const neck = area(zone) < 0.2 && !!less && polygonsOf(less).filter((rings) => area(t.polygon(rings)) > 0.3).length > 1;
                if (area(zone) < 0.2 && !neck) continue;
                if (!give(zone, node) && !neck) continue;
                setFloor(node, less);
                moved = true;
                break;
              }
            }
            if (!moved) break;
          }
          const atDoor = door && nodes.find((node) => inside(node.polygon, door));
          if (atDoor && SERVICE.has(atDoor.kind)) atDoor.kind = "hall";
          for (let i = 0; i < nodes.length; i++) for (let j = i + 1; nodes[i].kind === "hall" && j < nodes.length; j++) {
            const whole = nodes[j].kind === "hall" && sharedLength(nodes[i].polygon, nodes[j].polygon) >= 0.6 ? joined(nodes[i].polygon, nodes[j].polygon) : null;
            if (!whole) continue;
            nodes[i].polygon = whole;
            nodes.splice(j, 1);
            j = i;
          }
          const habitable = (node) => ["bedroom", "room", "kitchen"].includes(node.kind);
          const stuck = /* @__PURE__ */ new Set();
          let joinedRooms = 0;
          for (let round = 0; round < 8; round++) {
            const meet = contacts(nodes), direct = waysIn(nodes, env, meet, true);
            if (!direct.start) break;
            const reached = new Set(nodes.filter((node) => !direct.unreached.includes(node)));
            const hostsOf = (node) => nodes.filter((other) => other !== node && habitable(other) && meet.stretches(other, node).some((stretch) => stretch.lengthM >= DOOR_RUN_M));
            const stranded = nodes.find((node) => habitable(node) && !reached.has(node) && !stuck.has(node) && hostsOf(node).length);
            if (!stranded) break;
            let merged = false;
            for (const host of hostsOf(stranded).sort((a, b) => reached.has(b) - reached.has(a) || sharedLength(b.polygon, stranded.polygon) - sharedLength(a.polygon, stranded.polygon))) {
              const whole = joined(host.polygon, stranded.polygon);
              const kind = host.kind === "bedroom" || stranded.kind === "bedroom" ? "bedroom" : host.kind === "room" || stranded.kind === "room" ? "room" : "kitchen";
              if (Number.isInteger(env.bedrooms) && host.kind === "bedroom" && stranded.kind === "bedroom") continue;
              if (!whole || area(whole) > 30 || !roomWorks(env, kind, whole) || roomFit.shapeOf(polygonsOf(whole)[0]).fill < roomFit.MIN_FILL[kind]) continue;
              host.polygon = whole;
              host.kind = kind;
              nodes.splice(nodes.indexOf(stranded), 1);
              merged = true;
              joinedRooms++;
              break;
            }
            if (!merged) stuck.add(stranded);
          }
          for (let round = 0; round < 8; round++) {
            const lost = waysIn(nodes, env).unreached.find((node) => !stuck.has(node));
            if (!lost) break;
            const taker = takerOf(nodes.filter((other) => other !== lost && holds2(other, lost.polygon)).map((other) => ({ node: other, m: sharedLength(lost.polygon, other.polygon) })).filter((x) => x.m >= 0.3).sort((a, b) => b.m - a.m).map(({ node }) => ({ node, whole: joined(node.polygon, lost.polygon) })).filter((x) => x.whole), true);
            if (!taker && area(lost.polygon) >= LEFTOVER_M2) {
              stuck.add(lost);
              continue;
            }
            if (taker) taker.node.polygon = taker.whole;
            if (roomFit.limits[lost.kind] || lost.kind === "bathroom") joinedRooms++;
            nodes.splice(nodes.indexOf(lost), 1);
          }
          nodes.sort((a, b) => (a.kind === "hall") - (b.kind === "hall"));
          finishTiles(t, flat, nodes, out, env);
          out.merged = joinedRooms;
        }
        function grownBy(t, feature, h) {
          const outlines = polygonsOf(feature).map((rings) => {
            const pts = rings[0].slice(0, -1).filter((p, i, all) => len(vec(p, all[(i + 1) % all.length])) > 1e-6);
            const n = pts.length, turn = ringArea(rings[0]) > 0 ? 1 : -1, grown = [];
            for (let i = 0; i < n; i++) {
              const q = pts[i], d0 = unit(vec(pts[(i + n - 1) % n], q)), d1 = unit(vec(q, pts[(i + 1) % n]));
              const n0 = [d0[1] * turn, -d0[0] * turn], n1 = [d1[1] * turn, -d1[0] * turn], k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
              if (k < 0.3) grown.push(add(q, n0, h), add(q, n1, h));
              else grown.push([q[0] + h * (n0[0] + n1[0]) / k, q[1] + h * (n0[1] + n1[1]) / k]);
            }
            return [[...grown, grown[0]]];
          }).filter((rings) => rings[0].length >= 4);
          return outlines.length === 1 ? t.polygon(outlines[0]) : t.multiPolygon(outlines);
        }
        function roomFloor(t, whole, door) {
          const cleared = withoutSqueezed(t, whole);
          const partsOf2 = (feature) => feature ? polygonsOf(feature).map((rings) => t.polygon(rings)).sort((x, y) => area(y) - area(x)) : [];
          let parts = partsOf2(cleared.floor), solid = cleared.zones.slice();
          const atDoor = () => door ? parts.find((part) => inside(part, door)) : null;
          for (let round = 0; door && solid.length && atDoor() !== parts[0] && round < 6; round++) {
            const here = atDoor();
            const back = solid.filter((zone) => inside(zone, door) || here && sharedLength(zone, here) > 0.3);
            if (!back.length) break;
            solid = solid.filter((zone) => !back.includes(zone));
            parts = partsOf2(solid.length ? difference(t, whole, bundle(t, solid)) : whole);
          }
          return { floor: atDoor() || parts[0], solid };
        }
        function tilesFromRooms(t, flat, rooms) {
          const h = PARTITION_M / 2 + 4e-3, nodes = [];
          let taken = null;
          for (const room of rooms) {
            let grown = intersect(t, flat, grownBy(t, room.polygon, h));
            if (grown && taken) grown = difference(t, grown, taken);
            const polygon = grown ? mainPart(t, grown) : null;
            if (!polygon || area(polygon) < 0.3) continue;
            nodes.push({ kind: room.kind, polygon });
            taken = bundle(t, nodes.map((node) => node.polygon));
          }
          return nodes;
        }
        function settled(flat, scheme, env) {
          const { t } = env;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          const whole = flat && tidy(t, flat);
          if (!whole || !scheme.rooms.length) return scheme;
          const { floor, solid } = roomFloor(t, whole, env.door);
          out.partitions.push(...solid);
          settleTiles(t, floor, tilesFromRooms(t, floor, scheme.rooms), out, env);
          return out;
        }
        function contacts(nodes) {
          const meets = /* @__PURE__ */ new Map();
          const stretches = (a, b) => {
            const i = nodes.indexOf(a), j = nodes.indexOf(b), key = `${Math.min(i, j)}|${Math.max(i, j)}`;
            if (!meets.has(key)) meets.set(key, sharedStretches(nodes[Math.min(i, j)].polygon, nodes[Math.max(i, j)].polygon));
            return i < j ? meets.get(key) : meets.get(key).map((stretch) => ({ ...stretch, out: [-stretch.out[0], -stretch.out[1]] }));
          };
          const open = (a, b) => [a.kind, b.kind].sort().join() === "hall,living" && stretches(a, b).some((s) => s.lengthM >= 0.6) && !stretches(a, b).some((s) => s.lengthM >= DOOR_RUN_M);
          return { stretches, open };
        }
        function joinsAt(stretch, from, to, s) {
          const p = add(stretch.p, stretch.d, s);
          return inside(to.polygon, add(p, stretch.out, 0.3)) && inside(from.polygon, add(p, stretch.out, -0.3));
        }
        function doorPlaces(stretch, from, to, pad) {
          const n = Math.max(0, Math.floor((stretch.lengthM - 2 * pad) / 0.25));
          return Array.from({ length: n + 1 }, (_, k) => n ? pad + k * (stretch.lengthM - 2 * pad) / n : stretch.lengthM / 2).filter((s) => joinsAt(stretch, from, to, s));
        }
        function waysIn(nodes, env, meet = contacts(nodes), circulationOnly = false) {
          const door = env.door || null;
          const hallway = nodes.find((node) => node.kind === "hall" && door && inside(node.polygon, door)) || nodes.find((node) => node.kind === "hall") || null;
          const atDoor = door && nodes.find((node) => inside(node.polygon, door));
          const start = env.reconstruct && atDoor || hallway || atDoor || nodes.find((node) => node.kind === "living") || null;
          const steps = [], reached = start ? [start] : [];
          const service = (node) => SERVICE.has(node.kind);
          const circulation = (node) => node === start && !(env.reconstruct && service(node)) || node.kind === "hall" || node.kind === "living";
          const order = ["hall", "living", "kitchen", "room"], rank = (node) => order.includes(node.kind) ? order.indexOf(node.kind) : order.length;
          const link = (from, to) => {
            if (meet.open(from, to)) return { from, to, stretch: null };
            const stretch = meet.stretches(from, to).filter((s) => s.lengthM >= doorRun(to.kind) && doorPlaces(s, from, to, doorRun(to.kind) / 2).length).sort((x, y) => y.lengthM - x.lengthM)[0];
            return stretch ? { from, to, stretch } : null;
          };
          const stages = [circulation, ...circulationOnly ? [] : [(node) => !circulation(node) && !service(node), ...env.reconstruct ? [] : [(node) => !circulation(node) && service(node)]]];
          for (let stage = 0; stage < stages.length; ) {
            const froms = reached.filter(stages[stage]).sort((x, y) => rank(x) - rank(y)), waiting = nodes.filter((node) => !reached.includes(node));
            let step = null;
            if (stage === 0) for (const to of waiting) {
              for (const from of froms) {
                step = link(from, to);
                if (step) break;
              }
              if (step) break;
            }
            else for (const from of froms) {
              for (const to of waiting) {
                step = link(from, to);
                if (step) break;
              }
              if (step) break;
            }
            if (!step) {
              stage++;
              continue;
            }
            steps.push({ ...step, through: stage > 0 });
            reached.push(step.to);
            stage = 0;
          }
          return { start, steps, unreached: nodes.filter((node) => !reached.includes(node)) };
        }
        function throughRooms(nodes, steps) {
          const wet = nodes.filter((node) => node.kind === "bathroom" || node.kind === "wc").length;
          return steps.filter((step) => step.through && (["bedroom", "room", "kitchen"].includes(step.to.kind) || wet === 1 && ["bathroom", "wc"].includes(step.to.kind))).length;
        }
        function finishTiles(t, flat, nodes, out, env) {
          const P = PARTITION_M;
          const cutFor = (opening) => out.cuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
          const meet = contacts(nodes);
          const walls = [];
          for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
            if (meet.open(nodes[i], nodes[j])) continue;
            for (const stretch of meet.stretches(nodes[i], nodes[j])) walls.push(strip(t, add(stretch.p, stretch.d, -P / 2), add(stretch.q, stretch.d, P / 2), P));
          }
          const wallUnion = walls.length ? intersect(t, flat, bundle(t, walls)) : null;
          if (wallUnion) out.partitions.push(wallUnion);
          for (const node of nodes) {
            const less = wallUnion ? difference(t, node.polygon, wallUnion) : node.polygon;
            node.room = less ? mainPart(t, less) : null;
            if (node.room && area(node.room) < 0.3) node.room = null;
            if (node.room) out.rooms.push({ kind: node.kind, polygon: node.room, areaM2: Math.round(area(node.room) * 10) / 10 });
          }
          const live = nodes.filter((node) => node.room);
          const plan = waysIn(live, env, meet);
          if (plan.start) plan.start.entry = env.door || null;
          for (const { from, to, stretch } of plan.steps) {
            if (!stretch) {
              const gap = meet.stretches(from, to).sort((x, y) => y.lengthM - x.lengthM)[0];
              to.entry = add(gap.p, gap.d, gap.lengthM / 2);
              continue;
            }
            const leafM = SERVICE.has(to.kind) ? SERVICE_DOOR_M : INTERIOR_DOOR_M, pad = doorRun(to.kind) / 2, ref = from.entry || null;
            const want = ref ? (ref[0] - stretch.p[0]) * stretch.d[0] + (ref[1] - stretch.p[1]) * stretch.d[1] : stretch.lengthM / 2;
            const nearest = Math.min(stretch.lengthM - pad, Math.max(pad, want));
            const place = joinsAt(stretch, from, to, nearest) ? nearest : doorPlaces(stretch, from, to, pad).sort((x, y) => Math.abs(x - want) - Math.abs(y - want))[0];
            const mid = add(stretch.p, stretch.d, place);
            const opening = doorOn(add(mid, stretch.d, -pad), add(mid, stretch.d, pad), P, stretch.out, leafM);
            const blocked = (leaf2) => [0.5, 0.85].some((k) => !inside(to.room, add(leaf2.hinge, vec(leaf2.hinge, leaf2.openTip), k)));
            const other = { ...opening, hinge: opening.a, openTip: add(opening.a, stretch.out, leafM) };
            const leaf = blocked(opening) && !blocked(other) ? other : opening;
            out.openings.push({ ...leaf, room: to.kind });
            cutFor(leaf);
            to.entry = mid;
          }
          out.through = throughRooms(live, plan.steps);
          out.unreached = plan.unreached.length;
        }
        const reconstructions = /* @__PURE__ */ new Map(), RECONSTRUCTIONS_KEPT = 800;
        function furnishReconstruction(flat, env, customary) {
          if (!flat || env.observedFacades && env.observedFacades.length) return reconstructionOf(flat, env, customary);
          const { t, ...given } = env;
          const key = `${customary.name}|${JSON.stringify(polygonsOf(flat))}|${JSON.stringify(given)}`;
          if (!reconstructions.has(key)) {
            if (reconstructions.size >= RECONSTRUCTIONS_KEPT) reconstructions.delete(reconstructions.keys().next().value);
            reconstructions.set(key, reconstructionOf(flat, env, customary));
          }
          const found = reconstructions.get(key);
          return {
            ...found,
            rooms: found.rooms.slice(),
            partitions: found.partitions.slice(),
            openings: found.openings.slice(),
            cuts: found.cuts.slice(),
            balconySlabs: found.balconySlabs.slice(),
            railings: found.railings.slice()
          };
        }
        function shallowLandingFlat(flat, env) {
          const { t, door } = env;
          if (!door || env.landingPart == null || env.observedFacades?.length) return null;
          const [u0, v0, u1, v1] = t.bbox(flat), width = u1 - u0, depth = v1 - v0;
          if (depth < 4.9 || depth > 7.6 || width < 6.4 || width > 11.5 || area(flat) < width * depth * 0.78) return null;
          const x = (s) => env.side === "right" ? u0 + s : u1 - s;
          const y = (s) => env.landingPart === 0 ? v0 + s : v1 - s;
          const hall = depth - Math.min(2.15, depth - 3.15);
          const wet = width - Math.min(2.6, width * 0.31);
          if (Math.abs(door[1] - y(0)) < hall || Math.abs(door[0] - x(0)) > wet - 0.5) return null;
          const tiles = [];
          const tile = (kind, a, b, low, high) => {
            const polygon = intersect(t, flat, rect(t, Math.min(x(a), x(b)), Math.max(x(a), x(b)), Math.min(y(low), y(high)), Math.max(y(low), y(high))));
            if (!polygon || polygon.geometry.type !== "Polygon") return false;
            tiles.push({ kind, polygon });
            return true;
          };
          if (!tile("hall", 0, wet, hall, depth) || !tile("bathroom", wet, width, hall, depth)) return null;
          const split = env.bedrooms === 0 ? width : Math.max(4.1, width * 0.55);
          if (!tile("living", 0, split, 0, hall) || split < width && !tile("bedroom", split, width, 0, hall)) return null;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          settleTiles(t, flat, tiles, out, env);
          glaze(out, env);
          return out;
        }
        function reconstructionOf(flat, env, customary) {
          const daylitRoomCount = (scheme) => {
            const glazing = scheme.openings.filter((o) => o.kind === "window" || o.kind === "glazedDoor");
            let bedrooms = 0, living = false;
            for (const room of scheme.rooms) {
              const pieces = polygonsOf(room.polygon);
              if (pieces.length !== 1 || !roomFit.usableRoom(room.kind, pieces[0])) return null;
              if (!roomFit.limits[room.kind]) continue;
              if (!glazing.some((o) => roomFit.ownsGlazing(pieces[0], o))) return null;
              if (room.kind === "living") living = true;
              if (room.kind === "bedroom") bedrooms++;
            }
            return living ? bedrooms : null;
          };
          const known = Number.isInteger(env.bedrooms), flatM2 = flat ? area(flat) : 0;
          let best = null, error = Infinity;
          const tryLayout = (scheme) => {
            const bedrooms = daylitRoomCount(scheme);
            if (bedrooms === null) return false;
            const sum = (kind) => scheme.rooms.filter((room) => room.kind === kind).reduce((total, room) => total + room.areaM2, 0);
            const count = (kind) => scheme.rooms.filter((room) => room.kind === kind).length;
            const hallShare = sum("hall") / flatM2;
            if (flatM2 >= 40 && hallShare > HALL_NO_LAYOUT) return false;
            const misses = known ? Math.abs(bedrooms - env.bedrooms) : 0;
            const expected = known ? 0 : likelyBedrooms(flatM2, env.era);
            const separateKitchen = count("kitchen") > 0;
            const kitchenCost = env.era === "prewar" && !separateKitchen && flatM2 >= 48 ? 1.5 : env.era === "contemporary" && separateKitchen && flatM2 < 75 ? 0.8 : 0;
            let daylightCost = 0;
            for (const room of scheme.rooms.filter((r) => ["living", "bedroom", "kitchen"].includes(r.kind))) {
              const rings = polygonsOf(room.polygon)[0];
              const lights = scheme.openings.filter((o) => o.observation && roomFit.ownsGlazing(rings, o));
              if (room.kind === "bedroom") {
                if (!roomFit.bedClearOfDoors(rings, scheme.openings)) return false;
                const byFacade = /* @__PURE__ */ new Map();
                for (const { observation: o } of lights) {
                  if (!byFacade.has(o.facadeIndex)) byFacade.set(o.facadeIndex, { windows: [] });
                  byFacade.get(o.facadeIndex).windows.push(o.run || [o.centre, o.centre]);
                }
                daylightCost += Math.max(0, windowGroups([...byFacade.values()]) - 1) * (env.era === "prewar" ? 0.4 : 0.85);
              }
              if (lights.length && lights.every((o) => o.observation.service)) daylightCost += 5;
            }
            const oversize = scheme.rooms.reduce((total, room) => total + (room.kind === "bathroom" ? Math.max(0, room.areaM2 - 8) / 2 : room.kind === "storage" ? Math.max(0, room.areaM2 - 6) / 3 : 0), 0);
            const skinnyStore = scheme.rooms.filter((room) => room.kind === "storage" && roomFit.elongatedStorage(polygonsOf(room.polygon)[0])).length;
            const wet = scheme.rooms.filter((r) => ["bathroom", "wc"].includes(r.kind));
            const kitchen = scheme.rooms.find((r) => r.kind === "kitchen");
            const gap = (a, b) => {
              const [x0, y0, x1, y1] = env.t.bbox(a.polygon), [u0, v0, u1, v1] = env.t.bbox(b.polygon);
              return Math.hypot(Math.max(0, x0 - u1, u0 - x1), Math.max(0, y0 - v1, v0 - y1));
            };
            const pipes = kitchen && wet.length ? Math.min(2, ...wet.map((w) => gap(kitchen, w))) : 0;
            const rank = pipes + 4 * misses + 12 * (scheme.unreached || 0) + (count("bathroom") ? 0 : 6) + 30 * Math.max(0, hallShare - HALL_SHARE) + 2 * Math.max(0, expected - count("bedroom") - count("room")) + oversize + 4 * skinnyStore + (env.era === "prewar" ? 1.5 : 3) * (scheme.through || 0) + kitchenCost + daylightCost;
            if (rank < error) {
              best = scheme;
              error = rank;
            }
            return rank < 0.5;
          };
          const first = customary(flat, env);
          if (tryLayout(first)) return first;
          if (customary !== furnishByDaylight && tryLayout(furnishByDaylight(flat, env))) return best;
          if (env.landingFlat && (!best || best.rooms.some((r) => r.kind === "hall" && r.areaM2 > Math.max(10, flatM2 * HALL_SHARE)))) {
            const shallow = shallowLandingFlat(flat, env);
            if (shallow && tryLayout(shallow)) return best;
            if (tryLayout(furnishByDaylight(flat, { ...env, serviceDepthM: 1.85, openKitchen: env.era !== "prewar" }))) return best;
          }
          if (best && (best.through || best.unreached || best.merged) && tryLayout(furnishByDaylight(flat, { ...env, corridor: true }))) return best;
          if (best && error < 4 && !(env.era === "contemporary" && flatM2 < 75 && best.rooms.some((r) => r.kind === "kitchen"))) return best;
          if (tryLayout(furnishByDaylight(flat, { ...env, openKitchen: true }))) return best;
          if ((!best || best.unreached) && env.bedrooms !== 0) tryLayout(furnishByDaylight(flat, { ...env, bedrooms: 0, openKitchen: true }));
          if (best) return best;
          const open = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          if (!flat) return open;
          open.rooms.push({ kind: "room", polygon: flat, areaM2: Math.round(area(flat) * 10) / 10 });
          glaze(open, env);
          open.rooms = [];
          return open;
        }
        function furnishOffice(unit2, env) {
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          if (!unit2) return out;
          out.rooms.push({ kind: "office", polygon: unit2, areaM2: Math.round(area(unit2) * 10) / 10 });
          glaze(out, { ...env, balconies: false });
          return out;
        }
        function furnishShop(apartment, env) {
          const { t } = env;
          const out = { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] };
          if (!apartment) return out;
          const [, av0, , av1] = bbox(apartment);
          const storeDepth = av1 - av0 >= 7 ? 3 : 0;
          const band = (from, to) => env.streetAtHighV ? rect(t, -1e4, 1e4, av0 + av1 - to, av0 + av1 - from) : rect(t, -1e4, 1e4, from, to);
          const sales = storeDepth ? intersect(t, apartment, band(av0, av1 - storeDepth - PARTITION_M)) : apartment;
          const stock = storeDepth ? intersect(t, apartment, band(av1 - storeDepth, av1)) : null;
          if (storeDepth) {
            const p = intersect(t, apartment, band(av1 - storeDepth - PARTITION_M, av1 - storeDepth));
            if (p) out.partitions.push(p);
          }
          if (sales && area(sales) >= 1.5) out.rooms.push({ kind: "shop", polygon: sales, areaM2: Math.round(area(sales) * 10) / 10 });
          if (stock && area(stock) >= 1.5) out.rooms.push({ kind: "storage", polygon: stock, areaM2: Math.round(area(stock) * 10) / 10 });
          const cutFor = (opening) => out.cuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
          if (env.reconstruct && sales && stock) {
            const [u0, , u1] = bbox(apartment);
            const towardStock = env.streetAtHighV ? -1 : 1;
            const centre = env.streetAtHighV ? av0 + storeDepth + PARTITION_M / 2 : av1 - storeDepth - PARTITION_M / 2;
            const offset = towardStock * (PARTITION_M / 2 + 0.03);
            const run = (y) => [u0, u1].map((x) => [x, y]);
            const from = runInside(sales, ...run(centre - offset)), to = runInside(stock, ...run(centre + offset));
            if (from && to && Math.min(from[1], to[1]) - Math.max(from[0], to[0]) >= INTERIOR_DOOR_M + 0.2) {
              const x = u0 + (Math.max(from[0], to[0]) + Math.min(from[1], to[1])) / 2;
              const opening = doorOn([x - 0.55, centre], [x + 0.55, centre], PARTITION_M, [0, towardStock]);
              out.openings.push({ ...opening, room: "storage" });
              cutFor(opening);
            }
          }
          let doorDone = false;
          for (const f of env.facades.filter((f2) => !f2.blind)) {
            const run = sales ? facadeRun(t, sales, f, env.wallM) : null;
            if (!run) continue;
            for (const [t0, t1] of freeRuns(f, run)) {
              const observedDoor = env.observedFacades?.find((item) => item.facadeIndex === f.index && item.kind === "shop" && item.centre > t0 + 0.65 && item.centre < t1 - 0.65);
              if ((f.isFront || observedDoor) && !doorDone && t1 - t0 >= 2.2) {
                doorDone = true;
                const nearRight = env.doorNearU !== void 0 && Math.abs(f.d[0]) > 0.5 && (env.doorNearU - f.a[0]) / f.d[0] > (t0 + t1) / 2;
                const doorT = observedDoor?.centre ?? (nearRight ? t1 - 0.8 : t0 + 0.8);
                const door = openingOn(f, doorT - 0.6, doorT + 0.6, 1.1, { sillM: 0, heightM: Math.min(2.4, env.wallHeightM - 0.3) }, env.wallM, "glazedDoor");
                out.openings.push({ ...door, room: "shop" });
                cutFor(door);
                const glazing = doorT > (t0 + t1) / 2 ? [t0 + 0.3, doorT - 0.9] : [doorT + 0.9, t1 - 0.3];
                const panes = documentedRun(env.observedFacades || [], f, t0, t1) ? 0 : Math.max(0, Math.floor((glazing[1] - glazing[0] + 0.6) / 3));
                for (let i = 0; i < panes; i++) {
                  const seg = [glazing[0] + (glazing[1] - glazing[0]) * i / panes, glazing[0] + (glazing[1] - glazing[0]) * (i + 1) / panes];
                  const window2 = openingOn(f, seg[0], seg[1], WINDOW_SPECS.shop.widthM, WINDOW_SPECS.shop, env.wallM);
                  out.openings.push({ ...window2, room: "shop" });
                  cutFor(window2);
                }
              } else if (t1 - t0 >= 2 && !documentedRun(env.observedFacades || [], f, t0, t1)) {
                const window2 = openingOn(f, t0, t1, Math.min(WINDOW_SPECS.shop.widthM, t1 - t0 - 0.6), WINDOW_SPECS.shop, env.wallM);
                out.openings.push({ ...window2, room: "shop" });
                cutFor(window2);
              }
            }
          }
          return out;
        }
        function garageLayout(env) {
          const { t } = env;
          const out = { columns: [], ramp: null, notices: [] };
          const [u0, u1] = env.uRange, [v0, v1] = env.vRange;
          const blocked = unionAll(t, env.cores);
          const du = 7.5, dv = 5.5;
          for (let x = u0 + du / 2; x < u1 - 1; x += du) {
            for (let y = v0 + dv / 2; y < v1 - 1; y += dv) {
              const column = rect(t, x - 0.2, x + 0.2, y - 0.2, y + 0.2);
              if (!column) continue;
              const inside2 = intersect(t, env.inner, column);
              if (!inside2 || area(inside2) < 0.15) continue;
              if (blocked && intersect(t, blocked, column)) continue;
              out.columns.push(column);
            }
          }
          const rampW = 3.5, slope = 0.15, maxSlope = 0.2, needed = env.storeyHeightM / slope;
          const available = v1 - v0 - 1.5;
          if (available < env.storeyHeightM / maxSlope) {
            out.notices.push("garage-ramp-omitted");
            return out;
          }
          const rampL = Math.min(needed, available);
          const uRamp = env.farEnd.dir > 0 ? [env.farEnd.u - 0.3 - rampW, env.farEnd.u - 0.3] : [env.farEnd.u + 0.3, env.farEnd.u + 0.3 + rampW];
          const vRamp = [v0 + 0.8, v0 + 0.8 + rampL];
          const rampRect = rect(t, uRamp[0], uRamp[1], vRamp[0], vRamp[1]);
          const rampInside = intersect(t, env.inner, rampRect);
          if (!rampInside || area(rampInside) < area(rampRect) * 0.95 || blocked && intersect(t, blocked, rampRect)) {
            out.notices.push("garage-ramp-omitted");
            return out;
          }
          if (rampL < needed - 1e-6) out.notices.push("garage-ramp-steep");
          const steps = 10, platforms = [];
          for (let i = 0; i < steps; i++) {
            const a = vRamp[1] - (vRamp[1] - vRamp[0]) * i / steps, b = vRamp[1] - (vRamp[1] - vRamp[0]) * (i + 1) / steps;
            platforms.push({ polygon: rect(t, uRamp[0], uRamp[1], b, a), elevationM: Math.max(0.2, env.storeyHeightM * (1 - (i + 0.5) / steps)) });
          }
          out.ramp = { polygon: rampRect, platforms, railings: [
            { a: [uRamp[0], vRamp[0]], b: [uRamp[0], vRamp[1]], heightM: 1 },
            { a: [uRamp[1], vRamp[0]], b: [uRamp[1], vRamp[1]], heightM: 1 }
          ], slope: Math.round(env.storeyHeightM / rampL * 100) };
          return out;
        }
        const api = {
          furnishApartment,
          furnishCorridorFlat,
          furnishByDaylight,
          furnishReconstruction,
          furnishShop,
          furnishOffice,
          completeObservedWindows,
          documentedRun,
          garageLayout,
          facadeRun,
          freeRuns,
          runInside,
          WINDOW_SPECS,
          PARTITION_M,
          // The clip helpers, exported so their failure reporting is tested directly.
          _clip: { intersect, difference, unionAll },
          // Room common sense (tiles, squeezed floor, depths along a wall), exported for its tests and house layouts.
          _sense: { squeezedZones, sharedStretches, evenDepths, roomFloor, tilesFromRooms, settleTiles, finishTiles, mainPart, sharedLength, inside }
        };
        global.__defaultFloorPlanRooms = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plan-core.js
  var require_default_floor_plan_core = __commonJS({
    "src/planner/default-floor-plan-core.js"(exports, module) {
      (function(global) {
        "use strict";
        const base = () => global && global.__defaultFloorPlans || require_default_floor_plans();
        const roomsApi = () => global && global.__defaultFloorPlanRooms || require_default_floor_plan_rooms();
        const CORE_RULES = Object.freeze({
          liftM2: 3500,
          // gross floor area one passenger lift serves
          maxLifts: 8,
          splitCoreFromLifts: 4,
          // from four lifts they stand in two rows across a lift hall
          liftHallM: 3,
          // between two rows of lifts
          liftLobbyM: 2.4,
          // in front of a single row of lifts
          receptionScreenM: 0.12,
          // the glass screen round a reception
          receptionDoorM: 1.8,
          corridorM: 1.8,
          // the residential corridor along the lift face
          wcWidthM: 2.4,
          // toilets beside the stair when the core has no lift
          minLeaseDepthM: 3,
          // floor kept between the core (and its lobby) and every facade
          twoStairsAboveM2: 900,
          // a floor plate this large has two stairs below the high-rise limit too
          officeBayM: 1.5,
          officeWindowM: 1.2,
          residentialBayM: 3,
          residentialWindowM: 1.6,
          targetFlatM2: 70,
          entranceHallM: 2.4,
          // the residential ground floor's hall from the street door to the lobby
          towerFromFloors: 10,
          // a compact building this tall is a tower ...
          towerMaxAspect: 1.5,
          // ... when its plate is no more than this long for its width
          // A stair's open well seen from above (stairWellOf): a hole in the plate no wider than this, about as long as a
          // flight. Design defaults read off Donji grad houses with a stair round an open well under a roof light, not cited.
          stairWellMaxWidthM: 3,
          stairWellLengthM: [1.5, 6]
        });
        function stairWellOf(footprint, rules = CORE_RULES) {
          const g = base()._geometry;
          const wells = [];
          for (const rings of g.polygonsOf(footprint)) for (const ring of rings.slice(1)) {
            const frame = g.makeFrame(ring[0][0], ring[0][1]);
            const m = g.cleanRing(ring.map(frame.toMeters), 0.02);
            const box2 = m.length >= 3 ? orientedBox(m) : null;
            if (!box2) continue;
            const [minLength, maxLength] = rules.stairWellLengthM;
            if (box2.short < 0.2 || box2.short > rules.stairWellMaxWidthM || box2.long < minLength || box2.long > maxLength) continue;
            if (Math.abs(g.ringArea(m)) < 0.8 * box2.long * box2.short) continue;
            const us = m.map((p) => p[0] * box2.u[0] + p[1] * box2.u[1]), vs = m.map((p) => p[0] * box2.v[0] + p[1] * box2.v[1]);
            const cu = (Math.min(...us) + Math.max(...us)) / 2, cv = (Math.min(...vs) + Math.max(...vs)) / 2;
            wells.push({
              centre: frame.toDegrees([cu * box2.u[0] + cv * box2.v[0], cu * box2.u[1] + cv * box2.v[1]]),
              axis: box2.u,
              widthM: g.round2(box2.short),
              lengthM: g.round2(box2.long)
            });
          }
          return wells.length === 1 ? wells[0] : null;
        }
        function withoutWell(footprint, well) {
          const g = base()._geometry;
          const frame = g.makeFrame(well.centre[0], well.centre[1]);
          const inWell = (ring) => {
            const m = ring.map(frame.toMeters), mid = m.reduce((s, p) => [s[0] + p[0] / m.length, s[1] + p[1] / m.length], [0, 0]);
            return Math.abs(mid[0] * well.axis[0] + mid[1] * well.axis[1]) <= well.lengthM / 2 && Math.abs(-mid[0] * well.axis[1] + mid[1] * well.axis[0]) <= well.widthM / 2;
          };
          const polygons = g.polygonsOf(footprint).map((rings) => [rings[0], ...rings.slice(1).filter((ring) => !insideRing([ring], well.centre) && !inWell(ring))]);
          return polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
        }
        const TARGET_KINDS = ["apartment", "shop", "office", "void"];
        function coreTargets(list) {
          if (!Array.isArray(list) || !list.length) return null;
          const finiteArea = (target) => target && typeof target.areaM2 === "number" && Number.isFinite(target.areaM2) && target.areaM2 > 0 ? target.areaM2 : null;
          const out = list.map((target, index) => ({
            id: target && target.id !== void 0 && target.id !== null ? String(target.id) : `t${index + 1}`,
            kind: target && TARGET_KINDS.includes(target.kind) ? target.kind : "apartment",
            areaM2: finiteArea(target),
            bedrooms: target && typeof target.bedrooms === "number" && Number.isFinite(target.bedrooms) && target.bedrooms >= 0 ? Math.floor(target.bedrooms) : null
          }));
          const known = out.filter((target) => target.areaM2 !== null);
          const fill = known.length ? known.reduce((sum, target) => sum + target.areaM2, 0) / known.length : 1;
          out.forEach((target) => {
            target.weight = target.areaM2 !== null ? target.areaM2 : fill;
          });
          return out;
        }
        function wantsCentralCore(input, rules) {
          if (input.stairs?.central) return true;
          if (Array.isArray(input.plates) && input.plates.length > 1) return true;
          const uses = Array.isArray(input.storeyUses) ? input.storeyUses : [];
          if (uses.length && uses.filter((use) => use === "office").length * 2 >= uses.length) return true;
          if (rules.access === "point" || rules.access === "corridor") return false;
          if (!(Number.isInteger(input.floors) && input.floors >= (rules.towerFromFloors || CORE_RULES.towerFromFloors))) return false;
          const g = base()._geometry;
          const polygons = g.polygonsOf(input.footprint);
          if (polygons.length !== 1) return false;
          const ring = polygons[0][0];
          const anchor = ring[0];
          const frame = g.makeFrame(anchor[0], anchor[1]);
          const box2 = orientedBox(g.cleanRing(ring.map(frame.toMeters), 0.02));
          return !!box2 && box2.long / Math.max(1e-6, box2.short) <= (rules.towerMaxAspect || CORE_RULES.towerMaxAspect);
        }
        function orientedBox(ring) {
          let best = null;
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
            if (!(l > 1e-6)) continue;
            const d = [dx / l, dy / l], n = [-d[1], d[0]];
            const us = ring.map((p) => p[0] * d[0] + p[1] * d[1]), vs = ring.map((p) => p[0] * n[0] + p[1] * n[1]);
            const w = Math.max(...us) - Math.min(...us), h = Math.max(...vs) - Math.min(...vs);
            if (!best || w * h < best.area) best = { d, n, w, h, area: w * h };
          }
          if (!best) return null;
          const u = best.h > best.w ? best.n : best.d;
          return { u, v: [-u[1], u[0]], long: Math.max(best.w, best.h), short: Math.min(best.w, best.h) };
        }
        function planCoreFloorPlans(input, options = {}) {
          const B = base(), g = B._geometry;
          const t = g.T(options);
          if (!t) throw new Error("default-floor-plan-core: turf is not available");
          const rooms = roomsApi();
          const rules = { ...CORE_RULES, ...B.rulesFor(options), ...options && options.rules || {} };
          const warnings = [];
          const targets = coreTargets(input.unitTargets);
          const summary = {
            scheme: "core",
            cores: 0,
            apartmentsPerFloor: 0,
            apartmentAreasM2: [],
            lift: false,
            highRise: false,
            coreM: null,
            frontBasis: null,
            frontEdge: null,
            region: rules.region,
            groundFloorUse: null,
            garageLevels: 0,
            rooms: 0,
            flats: [],
            access: "core"
          };
          const fail = () => ({ floorPlans: null, warnings, summary });
          const floors = Number.isInteger(input.floors) ? input.floors : null;
          if (!floors || floors < 1) {
            g.warn(warnings, "floors-unknown", "error", "The number of storeys is unknown.");
            return fail();
          }
          if (floors > rules.maxFloors) {
            g.warn(warnings, "too-many-floors", "error", `More than ${rules.maxFloors} storeys are not modelled.`);
            return fail();
          }
          const storeyHeightM = g.finite(input.storeyHeightM) && input.storeyHeightM > 0 ? input.storeyHeightM : 3;
          if (storeyHeightM < 2.5 || storeyHeightM > 6) {
            g.warn(warnings, "storey-height-implausible", "error", `A storey height of ${storeyHeightM.toFixed(2)} m is outside 2.5\u20136 m.`);
            return fail();
          }
          const topFloorM = (floors - 1) * storeyHeightM;
          const highRise = topFloorM > rules.highRiseAboveM;
          summary.highRise = highRise;
          const well = input.stairs?.central?.well || null;
          const plateInputs = (Array.isArray(input.plates) && input.plates.length ? input.plates : [{ footprint: input.footprint, floors }]).map((plate) => ({ footprint: well ? withoutWell(plate.footprint, well) : plate.footprint, floors: Math.min(floors, Number.isInteger(plate.floors) && plate.floors > 0 ? plate.floors : floors) })).filter((plate) => g.polygonsOf(plate.footprint).length);
          if (!plateInputs.length) {
            g.warn(warnings, "invalid-footprint", "error", "The footprint is not a polygon.");
            return fail();
          }
          const uses = Array.from({ length: floors }, (_, level) => {
            const use = Array.isArray(input.storeyUses) ? input.storeyUses[level] : null;
            return use === "office" || use === "shop" ? use : "residential";
          });
          const allRings = plateInputs.flatMap((plate) => g.polygonsOf(plate.footprint).map((rings) => rings[0]));
          const anchorRing = allRings[0];
          const anchor = anchorRing.reduce((s, p) => [s[0] + p[0] / anchorRing.length, s[1] + p[1] / anchorRing.length], [0, 0]);
          const frame = g.makeFrame(anchor[0], anchor[1]);
          const plateKeyAt = (level) => plateInputs.map((plate, index) => plate.floors > level ? index : -1).filter((index) => index >= 0).join(",");
          const plateLngLat = /* @__PURE__ */ new Map();
          const plateOf = (key) => {
            if (!plateLngLat.has(key)) {
              const parts = key.split(",").map(Number).map((index) => plateInputs[index].footprint);
              plateLngLat.set(key, parts.length === 1 ? asFeature(t, parts[0]) : closeSeams(t, g, g.unionAll(t, parts.map((part) => asFeature(t, part)))));
            }
            return plateLngLat.get(key);
          };
          const topKey = plateKeyAt(floors - 1);
          const topLL = plateOf(topKey);
          const topRing = largestRing(g, topLL);
          const topM = topRing ? g.cleanRing(topRing.map(frame.toMeters), 0.02) : null;
          let box2 = topM ? orientedBox(topM) : null;
          if (box2) {
            const axis = g.finite(input.axisDeg) ? [Math.cos(input.axisDeg * Math.PI / 180), Math.sin(input.axisDeg * Math.PI / 180)] : g.mainAxis(topM);
            const rotation = input.stairs?.central?.axis;
            const u = rotation || g.squareTo(axis, box2.u);
            if (u !== box2.u) box2 = { ...box2, u, v: [-u[1], u[0]] };
          }
          if (!box2) {
            g.warn(warnings, "invalid-footprint", "error", "The footprint is too small or degenerate.");
            return fail();
          }
          const toUV = (p) => {
            const m = frame.toMeters(p);
            return [m[0] * box2.u[0] + m[1] * box2.u[1], m[0] * box2.v[0] + m[1] * box2.v[1]];
          };
          const fromUV = ([a, b]) => frame.toDegrees([a * box2.u[0] + b * box2.v[0], a * box2.u[1] + b * box2.v[1]]);
          const uvFrame = { toMeters: toUV, toDegrees: fromUV };
          const toUVFeature = (feature) => mapFeature(t, g, feature, toUV);
          const insetUV = (featureLL, metres) => {
            let inset = null;
            try {
              inset = t.buffer(featureLL, -metres, { units: "meters" });
            } catch (_) {
              inset = null;
            }
            return inset && g.polygonsOf(inset).length ? toUVFeature(inset) : null;
          };
          const groundKey = plateKeyAt(0);
          const groundUV = toUVFeature(plateOf(groundKey));
          const groundInner = insetUV(plateOf(groundKey), rules.exteriorWallM);
          const topInner = insetUV(topLL, rules.exteriorWallM);
          if (!groundUV || !topInner) {
            g.warn(warnings, "too-small-for-walls", "error", "Too small to hold exterior walls.");
            return fail();
          }
          const gfaM2 = Array.from({ length: floors }, (_, level) => g.polygonsArea(toUVFeature(plateOf(plateKeyAt(level))))).reduce((a, b) => a + b, 0);
          const stairCore = B.coreDimensions(storeyHeightM, well ? { ...rules, stairEyeM: well.widthM } : rules, false, false);
          const sw = stairCore.widthM, sd = stairCore.depthM, cw = rules.coreWallM;
          const [shaftW, shaftD] = rules.liftShaftOuterM;
          const minLifts = highRise ? 2 : rules.liftPolicy === "never" ? 0 : rules.liftPolicy === "always" || floors >= rules.liftFromFloors ? 1 : 0;
          const wantedLifts = Math.min(rules.maxLifts, Math.max(minLifts, Math.ceil(gfaM2 / rules.liftM2) * (minLifts > 0 ? 1 : 0)));
          const fixed = input.stairs?.central;
          const stairs = fixed?.stairs ?? (highRise || g.polygonsArea(groundUV) > rules.twoStairsAboveM2 ? 2 : 1);
          const anyWork = uses.some((use) => use !== "residential");
          const attempts = [];
          const shapes = [{ orientation: "deep", toilets: true }, { orientation: "long", toilets: true }, { orientation: "long", toilets: false }];
          if (wantedLifts >= rules.splitCoreFromLifts && stairs === 2) shapes.forEach((shape) => attempts.push({ split: true, lifts: wantedLifts + wantedLifts % 2, ...shape }));
          for (let lifts = Math.min(wantedLifts, rules.splitCoreFromLifts - 1); lifts >= minLifts; lifts--) shapes.forEach((shape) => attempts.push({ split: false, lifts, ...shape }));
          const leaseInner = insetUV(topLL, rules.exteriorWallM + rules.minLeaseDepthM);
          const eyeAlongM = -(cw + sd) / 2 + cw + stairCore.landingM + stairCore.flightZoneM / 2;
          const centroid = well ? g.add(toUV(fixed.centre), [1, 0], -eyeAlongM) : fixed ? toUV(fixed.centre) : leaseInner ? centreOf(t, leaseInner) : centreOf(t, topInner);
          let core = null;
          for (const attempt of fixed ? [fixed] : attempts) {
            core = placeCore({ t, g, rules, attempt, stairs, sw, sd, cw, shaftW, shaftD, leaseInner: well ? topInner : leaseInner, centroid, fixed: Boolean(fixed) });
            if (core) break;
          }
          if (core && well) core.eyeM = well.widthM;
          summary.coreM = core ? [g.round2(core.widthM), g.round2(core.depthM)] : null;
          if (highRise) g.warn(warnings, "high-rise", "notice", `The top floor lies ${Math.round(topFloorM)} m up, above ${rules.highRiseAboveM} m: two protected stairs and a firefighting lift are assumed.`);
          if (!core) {
            g.warn(
              warnings,
              "core-does-not-fit",
              "error",
              `Too small to fit a central core of ${stairs} stair(s) and ${Math.max(minLifts, 1)} lift(s) with ${rules.minLeaseDepthM} m of floor round it on the top storey.`,
              { stairs, lifts: minLifts }
            );
            return fail();
          }
          if (!well && core.lifts < wantedLifts) g.warn(warnings, "lifts-limited-by-plate", "notice", `The top floor plate holds a core of ${core.lifts} lift(s); the building's floor area asks for ${wantedLifts}.`);
          summary.cores = 1;
          summary.lift = core.lifts > 0;
          const neighboursUV = (input.neighbours || []).map((n) => toUVFeature(asFeature(t, n))).filter(Boolean);
          const facadesOf = (plateUV) => {
            const edges = [];
            g.polygonsOf(plateUV).forEach((rings) => rings.forEach((ring, ringIndex) => {
              let points = g.cleanRing(ring, 0.02);
              const ccw = g.ringArea(points) > 0;
              if (ringIndex === 0 !== ccw) points = points.slice().reverse();
              points.forEach((a, i) => {
                const b = points[(i + 1) % points.length];
                const lengthM = g.len(g.vec(a, b));
                if (!(lengthM > 0.05)) return;
                const d = g.unit(g.vec(a, b)), inward = g.leftNormal(d);
                edges.push({ a, b, d, inward, lengthM, partyRuns: g.partyRunsOf(t, a, b, d, inward, lengthM, neighboursUV), blind: false, isFront: false });
              });
            }));
            for (const edge of edges) edge.party = edge.partyRuns.reduce((sum, run) => sum + run[1] - run[0], 0) >= edge.lengthM / 2;
            for (const hint of input.blindEdges || []) {
              const edge = g.matchEdge(edges, hint, uvFrame);
              if (edge) edge.blind = true;
            }
            return edges;
          };
          const groundFacades = facadesOf(groundUV);
          let front = null, frontBasis = "longest";
          if (input.front && Array.isArray(input.front.a) && Array.isArray(input.front.b)) {
            const match = g.matchEdge(groundFacades, input.front, uvFrame);
            if (match && !match.party) {
              front = match;
              frontBasis = input.front.basis || "user";
            }
          }
          if (!front) {
            const open = groundFacades.filter((edge) => !edge.party && !edge.blind);
            const pool = open.length ? open : groundFacades.filter((edge) => !edge.party);
            front = pool.reduce((best, edge) => !best || edge.lengthM > best.lengthM ? edge : best, null);
            if (!input.front) g.warn(warnings, "front-assumed-longest", "notice", "No street data: the entrance faces the longest facade.");
          }
          if (!front) {
            g.warn(warnings, "no-exterior-edge", "error", "Every edge is a party wall; there is no facade for an entrance.");
            return fail();
          }
          front.blind = false;
          summary.frontBasis = frontBasis;
          summary.frontEdge = { a: fromUV(front.a), b: fromUV(front.b), lengthM: front.lengthM };
          const lobbyAt = centreOf(t, core.lobby);
          const along = Math.min(front.lengthM - 1.2, Math.max(1.2, (lobbyAt[0] - front.a[0]) * front.d[0] + (lobbyAt[1] - front.a[1]) * front.d[1]));
          const doorCentre = g.add(front.a, front.d, along);
          const doorLine = g.add(doorCentre, front.inward, rules.exteriorWallM / 2);
          const entrance = {
            kind: "glazedDoor",
            a: g.add(doorLine, front.d, -rules.entranceDoorM / 2),
            b: g.add(doorLine, front.d, rules.entranceDoorM / 2),
            depthM: rules.exteriorWallM,
            sillM: 0,
            heightM: Math.min(rules.entranceHeightM, storeyHeightM - rules.slabThicknessM - 0.3),
            room: "entrance"
          };
          front.isFront = true;
          const wallHeightM = storeyHeightM - rules.slabThicknessM;
          const allUV = g.polygonsOf(groundUV).flatMap((rings) => rings[0]);
          const umin = Math.min(...allUV.map((p) => p[0])), umax = Math.max(...allUV.map((p) => p[0]));
          const vmin = Math.min(...allUV.map((p) => p[1])), vmax = Math.max(...allUV.map((p) => p[1]));
          const W = umax - umin, H = vmax - vmin;
          const uv = ([u, v]) => [g.round6(Math.min(1, Math.max(0, (u - umin) / W))), g.round6(Math.min(1, Math.max(0, (v - vmin) / H)))];
          const polygonData = (feature) => g.polygonsOf(feature).filter((rings) => Math.abs(g.ringArea(rings[0])) >= 0.01).map((rings) => rings.filter((ring, index) => index === 0 || Math.abs(g.ringArea(ring)) >= 0.01).map((ring) => g.cleanRing(ring, 4e-3).map(uv)).filter((ring) => ring.length >= 3));
          const openingData = (o) => ({
            kind: o.kind,
            a: uv(o.a),
            b: uv(o.b),
            depthM: o.depthM,
            sillM: o.sillM,
            heightM: Math.min(o.heightM, wallHeightM - o.sillM),
            ...o.hinge ? { hinge: uv(o.hinge), openTip: uv(o.openTip) } : {},
            ...o.room ? { room: o.room } : {}
          });
          const GENERATOR_ID = B.GENERATOR_ID;
          const parameters = {
            scheme: "core",
            storeyHeightM,
            floors,
            coreType: core.split ? "split" : "single",
            lifts: core.lifts,
            stairs,
            highRise,
            frontBasis,
            region: rules.region,
            plates: plateInputs.map((plate) => plate.floors),
            storeyUses: uses,
            rules: {
              maxRiserM: rules.maxRiserM,
              minTreadM: rules.minTreadM,
              flightWidthM: rules.flightWidthM,
              liftShaftOuterM: rules.liftShaftOuterM,
              exteriorWallM: rules.exteriorWallM,
              coreWallM: rules.coreWallM,
              liftM2: rules.liftM2,
              minLeaseDepthM: rules.minLeaseDepthM,
              corridorM: rules.corridorM
            }
          };
          const source = { kind: "generated", generator: GENERATOR_ID, parameters };
          const buildingId = typeof input.buildingId === "string" && input.buildingId ? input.buildingId : "building";
          const layouts = [], layoutIds = /* @__PURE__ */ new Map(), unitsByLayout = /* @__PURE__ */ new Map(), regionsByLayout = /* @__PURE__ */ new Map();
          const layoutFor = (level) => {
            const plateKey = plateKeyAt(level), slabKey = level > 0 ? plateKeyAt(level - 1) : plateKey;
            const use = uses[level], ground = level === 0;
            const key = `${plateKey}|${slabKey}|${use}|${ground ? "g" : "t"}`;
            if (layoutIds.has(key)) return layoutIds.get(key);
            const id = `${buildingId}:core-${layouts.length + 1}`;
            const facades = facadesOf(toUVFeature(plateOf(plateKey))).map((edge, index) => ({ ...edge, index, isFront: ground && near(g, edge, front) }));
            const observedFacades = g.projectFacadeRows(input.observedFacades?.[ground ? "ground" : "typical"], facades, toUV);
            const built = buildLayout({
              t,
              g,
              rules,
              rooms,
              core,
              use,
              ground,
              storeyHeightM,
              wallHeightM,
              observedFacades,
              reconstruct: input.reconstruct,
              plateUV: toUVFeature(plateOf(plateKey)),
              innerUV: withoutSlivers(t, g, insetUV(plateOf(plateKey), rules.exteriorWallM)),
              slabUV: toUVFeature(plateOf(slabKey)),
              facades,
              entrance: ground ? entrance : null,
              doorCentre,
              frontInward: front.inward,
              warnings,
              targets
            });
            layouts.push({ id, source, architecture: {
              schema: B.ARCHITECTURE_SCHEMA,
              dimensionsM: [Math.round(W * 1e4) / 1e4, Math.round(H * 1e4) / 1e4],
              wallHeightM: Math.round(wallHeightM * 1e3) / 1e3,
              slabThicknessM: rules.slabThicknessM,
              walls: polygonData(built.walls),
              slabs: built.slabs.flatMap(polygonData),
              landings: built.landings.flatMap(polygonData),
              openings: built.openings.map(openingData),
              stairs: built.stairs.map((s) => ({ ...s, a: uv(s.a), b: uv(s.b) })),
              railings: built.railings.map((r) => ({ ...r, a: uv(r.a), b: uv(r.b) })),
              // Flats as regions, as the point-core generator gives them (with emitRooms also shops and offices: their kind
              // and rooms).
              apartmentRegions: built.regions.filter((region) => region.polygon && (region.kind === "apartment" || region.targetId || options.emitRooms === true)).map((region) => ({
                id: region.id,
                polygons: polygonData(region.polygon),
                flag: null,
                basis: "Generated apartment partition",
                ...region.targetId ? { targetId: region.targetId, kind: region.kind } : {},
                ...options.emitRooms === true ? { kind: region.kind, rooms: (region.rooms || []).map((room) => ({ kind: room.kind, areaM2: room.areaM2, polygons: polygonData(room.polygon) })) } : {}
              })).filter((region) => region.polygons.length),
              inference: {
                wallFootprints: "generated default",
                openings: "generated default",
                verticalDimensions: "estimated",
                glazingTypes: "assumed",
                stairRise: `${stairCore.stair.risers} risers of ${Math.round(stairCore.stair.riserM * 1e3)} mm, treads ${Math.round(rules.minTreadM * 1e3)} mm`
              },
              quality: { floorAreaM2: g.round2(g.polygonsArea(built.plate)), usableAreaM2: g.round2(built.usableM2), cores: 1, lift: core.lifts > 0, highRise }
            } });
            layoutIds.set(key, id);
            unitsByLayout.set(id, built.units);
            regionsByLayout.set(id, built.regions);
            return id;
          };
          const storeys = [];
          for (let level = 0; level < floors; level++) {
            const layoutId = layoutFor(level);
            storeys.push({
              id: `${buildingId}:core-storey-${level}`,
              level,
              elevationM: Math.round(level * storeyHeightM * 1e3) / 1e3,
              elevationBasis: "estimated",
              layoutId,
              units: unitsByLayout.get(layoutId).map((unit) => ({ ...unit, id: `${unit.id}-${level}` }))
            });
          }
          const officeStoreys = uses.filter((use) => use === "office").length, shopStoreys = uses.filter((use) => use === "shop").length;
          const flatsPerStorey = storeys.map((storey) => storey.units.filter((unit) => unit.kind === "apartment").length);
          const corners = [[umin, vmin], [umax, vmin], [umax, vmax], [umin, vmax]].map((p) => fromUV(p).map((value) => Math.round(value * 1e9) / 1e9));
          const floorPlans = {
            schema: B.PLANS_SCHEMA,
            suggested: true,
            generator: { id: GENERATOR_ID, parameters, warnings: warnings.slice() },
            registration: {
              corners,
              basis: "Generated default layout on the bounding rectangle of the proposed footprint; the u axis follows the long side of the top floor plate.",
              accuracy: "generated",
              frontBasis,
              frontEdge: summary.frontEdge
            },
            layouts,
            storeys,
            notes: [
              `A suggested default layout, not part of the proposal: a central ${core.split ? "split core (two rows of lifts across a lift hall)" : "core"} with ${stairs} stair(s), ${core.lifts} lift(s) and toilets, through all ${floors} storeys.`,
              officeStoreys ? `${officeStoreys} office storey(s): open plan round the core, a reception at the lift lobby.` : null,
              shopStoreys ? `${shopStoreys} shop storey(s), open plan.` : null,
              flatsPerStorey.some(Boolean) ? `Flats off a ${rules.corridorM} m corridor along the lifts: ${Math.min(...flatsPerStorey.filter(Boolean))}\u2013${Math.max(...flatsPerStorey)} per residential storey, the corridor no longer than its doors need; every living room, kitchen and bedroom on a facade, the hall and wet rooms further in.` : null,
              plateInputs.length > 1 ? `Stepped parts: each storey's floor plate is the parts that reach it, so the floor over a lower part's roof is a terrace.` : null,
              `Stair: ${stairCore.stair.risers} risers of ${Math.round(stairCore.stair.riserM * 1e3)} mm with ${Math.round(rules.minTreadM * 1e3)} mm treads and ${Math.round(rules.flightWidthM * 100)} cm flights (${rules.regulationBasis}).`,
              core.lifts ? `Lift shafts ${rules.liftShaftOuterM[0]} \xD7 ${rules.liftShaftOuterM[1]} m, one per ${rules.liftM2} m\xB2 of floor area.` : "No lift: below the storey threshold for one.",
              highRise ? `High-rise above ${rules.highRiseAboveM} m: two protected stairs and a firefighting lift assumed.` : null
            ].filter(Boolean)
          };
          const validate = typeof options.validate === "function" ? options.validate : global.__buildingFloorPlans && global.__buildingFloorPlans.validateFloorPlans;
          if (validate) {
            const errors = validate(floorPlans);
            if (errors.length) throw new Error(`default-floor-plan-core produced an invalid model: ${errors.join("; ")}`);
          }
          summary.heightM = floors * storeyHeightM;
          summary.apartmentsPerFloor = Math.max(0, ...flatsPerStorey);
          summary.apartmentAreasM2 = (storeys.find((storey) => storey.units.some((unit) => unit.kind === "apartment"))?.units || []).filter((unit) => unit.kind === "apartment").map((unit) => unit.areaM2);
          summary.officeStoreys = officeStoreys;
          summary.lifts = core.lifts;
          summary.stairs = stairs;
          summary.coreType = core.split ? "split" : "single";
          if (options.emitRooms) {
            const { split, lifts, orientation, toilets } = core;
            summary.centralCore = well ? { centre: fixed.centre, axis: box2.u, split, lifts, orientation, toilets, stairs, well } : { centre: fromUV(core.centre), axis: box2.u, split, lifts, orientation, toilets, stairs };
          }
          summary.groundFloorUse = uses[0] === "residential" ? "residential" : "commercial";
          const typical = storeys.find((storey) => storey.level >= 1 && storey.units.some((unit) => unit.kind === "apartment")) || storeys.find((storey) => storey.units.some((unit) => unit.kind === "apartment"));
          if (typical) {
            const toLngLat = (p) => fromUV(p).map((value) => Math.round(value * 1e9) / 1e9);
            summary.flats = regionsByLayout.get(typical.layoutId).filter((region) => region.polygon && region.kind !== "void" && (region.kind === "apartment" || region.targetId)).map((region) => ({
              id: region.id,
              type: null,
              areaM2: g.round2(g.polygonsArea(region.polygon)),
              flag: null,
              rings: g.polygonsOf(region.polygon).map((rings) => rings[0].map(toLngLat)),
              ...region.targetId ? { targetId: region.targetId } : {}
            }));
          }
          if (targets) {
            const placed = new Set(summary.flats.map((flat) => flat.targetId).filter(Boolean));
            if (typical) regionsByLayout.get(typical.layoutId).forEach((region) => {
              if (region.targetId) placed.add(region.targetId);
            });
            summary.unplacedTargets = targets.filter((target) => !placed.has(target.id)).map((target) => target.id);
            if (summary.unplacedTargets.length) g.warn(warnings, "unit-targets-not-placed", "notice", `${summary.unplacedTargets.length} of ${targets.length} known units did not fit this layout.`, { ids: summary.unplacedTargets });
          }
          return { floorPlans, warnings, summary };
        }
        function asFeature(t, value) {
          if (!value) return null;
          if (value.type === "Feature") return value;
          if (value.type === "Polygon") return t.polygon(value.coordinates);
          if (value.type === "MultiPolygon") return t.multiPolygon(value.coordinates);
          return null;
        }
        function closeSeams(t, g, feature) {
          try {
            const closed = t.buffer(t.buffer(feature, SEAM_M, { units: "meters" }), -SEAM_M, { units: "meters" });
            return closed && g.polygonsOf(closed).length ? closed : feature;
          } catch (_) {
            return feature;
          }
        }
        const SEAM_M = 0.05;
        function mapFeature(t, g, feature, map) {
          const polygons = g.polygonsOf(feature).map((rings) => rings.map((ring) => ring.map(map)));
          if (!polygons.length) return null;
          return polygons.length === 1 ? t.polygon(polygons[0]) : t.multiPolygon(polygons);
        }
        function largestRing(g, feature) {
          return g.polygonsOf(feature).map((rings) => rings[0]).reduce((best, ring) => {
            const area = Math.abs(g.ringArea(ring.map((p) => [p[0] * 1e5, p[1] * 1e5])));
            return !best || area > best.area ? { ring, area } : best;
          }, null)?.ring || null;
        }
        function centreOf(t, feature) {
          try {
            return t.centroid(t.centerOfMass(feature)).geometry.coordinates;
          } catch (_) {
            return t.centroid(feature).geometry.coordinates;
          }
        }
        const near = (g, edge, other) => g.len(g.vec(edge.a, other.a)) < 0.3 && g.len(g.vec(edge.b, other.b)) < 0.3;
        const box = (t, u0, u1, v0, v1) => t.polygon([[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]);
        function placeCore({ t, g, rules, attempt, stairs, sw, sd, cw, shaftW, shaftD, leaseInner, centroid, fixed }) {
          const { split, lifts, orientation, toilets } = attempt;
          const perRow = split ? lifts / 2 : lifts;
          const stairAlongM = orientation === "long" ? cw + sd : sw;
          const halfDepthM = orientation === "long" ? sw : cw + sd;
          const liftsM = perRow * shaftW;
          const toiletM = orientation === "long" ? toilets ? rules.wcWidthM : 0 : perRow > 0 ? 0 : rules.wcWidthM;
          const widthM = (split ? 1 : stairs) * stairAlongM + liftsM + toiletM;
          const depthM = split ? 2 * halfDepthM + rules.liftHallM : halfDepthM;
          const lobbyM = split ? 0 : rules.liftLobbyM;
          const needs = (uc2, vc2) => box(t, uc2 - widthM / 2, uc2 + widthM / 2, vc2 - depthM / 2 - lobbyM, vc2 + depthM / 2);
          if (!leaseInner) return null;
          const fits = (feature) => {
            const clip = g.intersectOrNull(t, leaseInner, feature);
            return clip && g.polygonsArea(clip) >= 0.995 * g.polygonsArea(feature);
          };
          const candidates = [[0, 0]];
          for (let r = 0.5; !fixed && r <= 8 + 1e-9; r += 0.5) for (const [du, dv] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) candidates.push([du, dv]);
          let found = null;
          for (const [du, dv] of candidates) {
            const uc2 = centroid[0] + du, vc2 = centroid[1] + dv;
            if (fits(needs(uc2, vc2))) {
              found = [uc2, vc2];
              break;
            }
          }
          if (!found) return null;
          const [uc, vc] = found;
          const front = vc - depthM / 2;
          const outline = box(t, uc - widthM / 2, uc + widthM / 2, vc - depthM / 2, vc + depthM / 2);
          return {
            split,
            lifts,
            perRow,
            orientation,
            toilets: toiletM > 0 || orientation === "deep" && perRow > 0 && halfDepthM - shaftD > 1.6,
            widthM,
            depthM,
            halfDepthM,
            stairAlongM,
            liftsM,
            toiletM,
            centre: [uc, vc],
            front,
            outline,
            lobby: split ? box(t, uc - widthM / 2, uc + widthM / 2, vc - rules.liftHallM / 2, vc + rules.liftHallM / 2) : box(t, uc - widthM / 2, uc + widthM / 2, front - lobbyM, front),
            stairs,
            sw,
            sd,
            cw,
            shaftW,
            shaftD
          };
        }
        function coreElements({ t, g, rules, core, storeyHeightM, work }) {
          const B = base();
          const out = { walls: [], openings: [], cuts: [], voids: [], landings: [], stairs: [], railings: [], wcRooms: [] };
          const stairCore = B.coreDimensions(storeyHeightM, core.eyeM ? { ...rules, stairEyeM: core.eyeM } : rules, false, false);
          const { cw, sw, shaftW, shaftD } = core;
          const [uc, vc] = core.centre;
          const strip = B._geometry.strip;
          const doorOn = (pt, x, y, widthM, room, swingY) => {
            const door = {
              kind: "door",
              a: pt(x - widthM / 2, y),
              b: pt(x + widthM / 2, y),
              depthM: cw,
              sillM: 0,
              heightM: rules.doorHeightM,
              hinge: pt(x + widthM / 2, y),
              openTip: pt(x + widthM / 2, y + swingY),
              room
            };
            out.openings.push(door);
            out.cuts.push(strip(t, door.a, door.b, cw + 0.06));
          };
          const half = (faceV, dir, mirror, withSecondStair) => {
            const pt = (x2, y) => [uc + (mirror ? -x2 : x2), faceV + dir * y];
            const bx = (x0, x1, y0, y1) => {
              const a = pt(x0, y0), b = pt(x1, y1);
              return box(t, Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]));
            };
            const keep = (built) => {
              out.walls.push(...built.walls);
              out.voids.push(...built.voids);
              out.landings.push(...built.landings);
              out.stairs.push(...built.stairs);
              out.railings.push(...built.railings);
            };
            const stairAt = (x0, towards) => {
              if (core.orientation === "long") {
                const xAt = (py) => towards > 0 ? x0 + cw + py : x0 + core.stairAlongM - cw - py;
                const map = (px, py) => pt(xAt(py), px);
                keep(B._geometry.coreParts(t, rules, stairCore, storeyHeightM, false, sw / 2, map, (a0, a1, b0, b1) => {
                  const p = map(a0, b0), q = map(a1, b1);
                  return box(t, Math.min(p[0], q[0]), Math.max(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[1], q[1]));
                }));
                out.walls.push(towards > 0 ? bx(x0, x0 + cw, 0, sw) : bx(x0 + core.stairAlongM - cw, x0 + core.stairAlongM, 0, sw));
                doorOn(pt, xAt(stairCore.landingM / 2), cw / 2, 1, "stair", -1);
              } else {
                keep(B._geometry.coreParts(t, rules, stairCore, storeyHeightM, false, x0 + sw / 2, (px, py) => pt(px, py + cw), (a0, a1, b0, b1) => bx(a0, a1, b0 + cw, b1 + cw)));
                out.walls.push(bx(x0, x0 + sw, 0, cw));
                doorOn(pt, x0 + sw / 2, cw / 2, 1, "stair", -1);
              }
            };
            let x = -core.widthM / 2;
            stairAt(x, 1);
            x += core.stairAlongM;
            const lifts0 = x;
            for (let k = 0; k < core.perRow; k++) {
              const s0 = lifts0 + k * shaftW, s1 = s0 + shaftW;
              const shaft = g.differenceOrNull(t, bx(s0, s1, 0, shaftD), bx(s0 + cw, s1 - cw, cw, shaftD - cw));
              if (shaft) out.walls.push(shaft);
              out.voids.push(bx(s0 + cw, s1 - cw, cw, shaftD - cw));
              const door = {
                kind: "slidingDoor",
                a: pt((s0 + s1) / 2 - rules.liftDoorM / 2, cw / 2),
                b: pt((s0 + s1) / 2 + rules.liftDoorM / 2, cw / 2),
                depthM: cw,
                sillM: 0,
                heightM: rules.doorHeightM,
                room: "lift"
              };
              out.openings.push(door);
              out.cuts.push(strip(t, door.a, door.b, cw + 0.06));
            }
            x += core.liftsM;
            if (core.orientation === "long" && core.perRow > 0 && core.halfDepthM - shaftD > 0.05) out.walls.push(bx(lifts0, x, shaftD, core.halfDepthM));
            const toiletBlock = core.orientation === "deep" && core.perRow > 0 ? [lifts0, x, shaftD] : core.toiletM > 0 ? [x, x + core.toiletM, 0] : null;
            if (toiletBlock && core.halfDepthM - toiletBlock[2] > 1.6) {
              const [m0, m1, y0] = toiletBlock, y1 = core.halfDepthM;
              if (y0 === 0) out.walls.push(bx(m0, m1, 0, cw));
              out.walls.push(bx(m0, m1, y1 - cw, y1));
              if (core.orientation === "long") out.walls.push(bx(m1 - cw, m1, 0, y1));
              const rooms = m1 - m0 >= 3.6 ? [[m0, (m0 + m1) / 2 - 0.06], [(m0 + m1) / 2 + 0.06, m1]] : [[m0, m1]];
              if (rooms.length === 2) out.walls.push(bx((m0 + m1) / 2 - 0.06, (m0 + m1) / 2 + 0.06, y0, y1 - cw));
              rooms.forEach(([r0, r1]) => {
                out.wcRooms.push(bx(r0, r1, y0, y1 - cw));
                if (work) doorOn(pt, (r0 + r1) / 2, y1 - cw / 2, 0.9, "wc", -0.9);
              });
            }
            x += core.toiletM;
            if (withSecondStair) stairAt(x, -1);
          };
          if (core.split) {
            half(vc - rules.liftHallM / 2, -1, false, false);
            half(vc + rules.liftHallM / 2, 1, true, false);
          } else {
            half(core.front, 1, false, core.stairs === 2);
          }
          return out;
        }
        function facadeWindows({ t, g, rules, rooms, facades, observedFacades, work, wallHeightM, furnished = [] }) {
          const openings = [], cuts = [];
          const bay = work ? rules.officeBayM : g.finite(rules.facadeBayWidthM) ? rules.facadeBayWidthM : rules.residentialBayM;
          const width = Math.min(bay - 0.3, work ? rules.officeWindowM : rules.residentialWindowM);
          const sillM = work ? 0.3 : 0.9, heightM = work ? Math.max(1.4, wallHeightM - 0.6) : 1.4;
          for (const facade of facades) {
            if (facade.blind || facade.party) continue;
            const taken = furnished.map((polygon) => rooms.facadeRun(t, polygon, facade, rules.exteriorWallM)).filter(Boolean);
            const free = rooms.freeRuns({ ...facade, partyRuns: [...facade.partyRuns || [], ...taken] }, [0.5, facade.lengthM - 0.5], width + 0.2);
            for (const [s0, s1] of free) {
              const count = Math.max(1, Math.floor((s1 - s0) / bay));
              for (let k = 0; k < count; k++) {
                const c = s0 + (s1 - s0) * (k + 0.5) / count;
                if (rooms.documentedRun(observedFacades || [], facade, c - width / 2, c + width / 2)) continue;
                if (facade.isFront && facade.entranceAt !== void 0 && Math.abs(c - facade.entranceAt) < rules.entranceDoorM / 2 + width / 2 + 0.2) continue;
                const line = g.add(facade.a, facade.inward, rules.exteriorWallM / 2);
                const opening = { kind: "window", a: g.add(line, facade.d, c - width / 2), b: g.add(line, facade.d, c + width / 2), depthM: rules.exteriorWallM, sillM, heightM };
                openings.push(opening);
                cuts.push(g.strip(t, opening.a, opening.b, rules.exteriorWallM + 0.06));
              }
            }
          }
          return { openings, cuts };
        }
        function buildLayout(c) {
          const { t, g, rules, rooms, core, use, ground, storeyHeightM, wallHeightM, plateUV, slabUV, facades, entrance, warnings } = c;
          const work = use !== "residential";
          const innerUV = c.innerUV || plateUV;
          const exteriorWalls = g.differenceOrNull(t, plateUV, innerUV);
          const coreParts = coreElements({ t, g, rules, core, storeyHeightM, work });
          if (entrance) {
            const front = facades.find((f) => f.isFront);
            if (front) front.entranceAt = (g.midpoint(entrance.a, entrance.b)[0] - front.a[0]) * front.d[0] + (g.midpoint(entrance.a, entrance.b)[1] - front.a[1]) * front.d[1];
          }
          const walls = [exteriorWalls, ...coreParts.walls];
          const openings = [...coreParts.openings];
          const cuts = [...coreParts.cuts];
          const furnishedFlats = [];
          const railings = [...coreParts.railings];
          const units = [], regions = [];
          let usableM2 = g.polygonsArea(innerUV) - g.polygonsArea(core.outline);
          if (entrance) {
            openings.push(entrance);
            cuts.push(g.strip(t, entrance.a, entrance.b, rules.exteriorWallM + 0.06));
          }
          if (work) {
            const screen = rules.receptionScreenM;
            const [l0, lv0, l1, lv1] = bboxOf(g, core.lobby);
            const sides = core.split ? [[[l0, lv0], [l0, lv1]], [[l1, lv0], [l1, lv1]]] : [[[l0, lv0], [l1, lv0]], [[l0, lv0], [l0, lv1]], [[l1, lv0], [l1, lv1]]];
            sides.forEach(([a, b], index) => {
              walls.push(g.strip(t, a, b, screen));
              const lengthM = g.len(g.vec(a, b)), d = g.unit(g.vec(a, b));
              const doorAt = index === 0 || core.split ? lengthM / 2 : null;
              if (doorAt !== null && lengthM > rules.receptionDoorM + 0.6) {
                const door = {
                  kind: "glazedDoor",
                  a: g.add(a, d, doorAt - rules.receptionDoorM / 2),
                  b: g.add(a, d, doorAt + rules.receptionDoorM / 2),
                  depthM: screen,
                  sillM: 0,
                  heightM: Math.min(2.4, wallHeightM - 0.2),
                  room: "reception"
                };
                openings.push(door);
                cuts.push(g.strip(t, door.a, door.b, screen + 0.06));
              }
              const glassRuns = doorAt !== null && lengthM > rules.receptionDoorM + 0.6 ? [[0.15, doorAt - rules.receptionDoorM / 2 - 0.15], [doorAt + rules.receptionDoorM / 2 + 0.15, lengthM - 0.15]] : [[0.15, lengthM - 0.15]];
              for (const [s0, s1] of glassRuns) {
                if (s1 - s0 < 0.6) continue;
                const pane = { kind: "window", a: g.add(a, d, s0), b: g.add(a, d, s1), depthM: screen, sillM: 0.1, heightM: wallHeightM - 0.3, room: "reception" };
                openings.push(pane);
                cuts.push(g.strip(t, pane.a, pane.b, screen + 0.06));
              }
            });
            regions.push({ id: use === "shop" ? "shop" : "office", kind: use === "shop" ? "shop" : "office", polygon: g.differenceOrNull(t, innerUV, core.outline) });
            units.push({
              id: use === "shop" ? "shop" : "office",
              kind: use === "shop" ? "shop" : "office",
              areaM2: Math.round(usableM2 * 10) / 10,
              rooms: [
                { kind: "reception", areaM2: g.round2(g.polygonsArea(core.lobby)) },
                { kind: use === "shop" ? "shop" : "office", areaM2: Math.round((usableM2 - g.polygonsArea(core.lobby)) * 10) / 10 },
                ...coreParts.wcRooms.map((room) => ({ kind: "wc", areaM2: g.round2(g.polygonsArea(room)) }))
              ]
            });
          } else {
            const flats = residentialFlats({ ...c, innerUV, entrance, warnings });
            walls.push(...flats.walls);
            openings.push(...flats.openings);
            cuts.push(...flats.cuts);
            flats.flats.forEach((flat, index) => {
              const kind = flat.target ? flat.target.kind : flat.void ? "void" : "apartment";
              const targetId = flat.target ? { targetId: flat.target.id } : {};
              const env = {
                t,
                facades,
                observedFacades: c.observedFacades,
                reconstruct: c.reconstruct,
                wallM: rules.exteriorWallM,
                wallHeightM,
                storeyHeightM,
                isGround: ground,
                balconies: false,
                bayWidthM: rules.facadeBayWidthM,
                door: flat.doorU !== void 0 ? [flat.doorU, flat.doorV + flat.side * 0.3] : null,
                bedrooms: flat.target ? flat.target.bedrooms : null
              };
              const furnished = kind === "void" ? null : kind !== "apartment" ? rooms.furnishOffice(flat.polygon, env) : c.reconstruct ? rooms.furnishReconstruction(flat.polygon, env, rooms.furnishByDaylight) : rooms.furnishByDaylight(flat.polygon, env);
              if (furnished) {
                walls.push(...furnished.partitions);
                openings.push(...furnished.openings);
                cuts.push(...furnished.cuts);
                furnishedFlats.push(flat.polygon);
              }
              const roomList = furnished ? furnished.rooms : [];
              if (kind !== "void") units.push({ id: `flat-${index + 1}`, kind, areaM2: Math.round(flat.areaM2 * 10) / 10, ...targetId, rooms: roomList.map((room) => ({ kind: room.kind, areaM2: room.areaM2 })) });
              regions.push({ id: kind === "void" ? `void-${index + 1}` : `flat-${index + 1}`, kind, polygon: flat.polygon, ...targetId, rooms: roomList });
            });
            usableM2 = flats.flats.reduce((sum, flat) => sum + flat.areaM2, 0);
          }
          const windows = facadeWindows({ t, g, rules, rooms, facades, observedFacades: c.observedFacades, work, wallHeightM, furnished: furnishedFlats });
          openings.push(...windows.openings);
          cuts.push(...windows.cuts);
          rooms.completeObservedWindows({ openings, cuts }, { t, facades, observedFacades: c.observedFacades, wallM: rules.exteriorWallM, wallHeightM, storeyHeightM });
          const wallUnion = wallsLessCuts(t, g, walls, cuts);
          const slab = g.differenceOrNull(t, slabUV || plateUV, g.unionAll(t, coreParts.voids.filter(Boolean)));
          return { plate: plateUV, walls: wallUnion, slabs: [slab].filter(Boolean), landings: coreParts.landings.filter(Boolean), openings, stairs: coreParts.stairs, railings, units, regions, usableM2 };
        }
        function wallsLessCuts(t, g, walls, cuts) {
          const all = g.unionAll(t, walls.filter(Boolean)), list = cuts.filter(Boolean);
          if (!all || !list.length) return all;
          const whole = g.differenceOrNull(t, all, g.unionAll(t, list));
          if (whole) return whole;
          const grown = (cut) => {
            const ring = g.polygonsOf(cut)[0][0], c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
            return t.polygon([ring.map((p) => [c[0] + (p[0] - c[0]) * 1.01, c[1] + (p[1] - c[1]) * 1.01])]);
          };
          let rest = all;
          for (const cut of list) rest = g.differenceOrNull(t, rest, cut) || g.differenceOrNull(t, rest, grown(cut)) || rest;
          return rest;
        }
        function bboxOf(g, feature) {
          let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
          for (const rings of g.polygonsOf(feature)) for (const p of rings[0]) {
            u0 = Math.min(u0, p[0]);
            v0 = Math.min(v0, p[1]);
            u1 = Math.max(u1, p[0]);
            v1 = Math.max(v1, p[1]);
          }
          return [u0, v0, u1, v1];
        }
        function residentialFlats({ t, g, rules, core, innerUV, entrance, doorCentre, targets: knownUnits, facades, rooms }) {
          const out = { walls: [], openings: [], cuts: [], flats: [] };
          const wallM = rules.apartmentWallM, doorM = rules.apartmentDoorM;
          const [c0, cv0, c1, cv1] = bboxOf(g, core.outline);
          const [iu0, iv0, iu1, iv1] = bboxOf(g, innerUV);
          const band = core.split ? [core.centre[1] - rules.liftHallM / 2, core.centre[1] + rules.liftHallM / 2] : [core.front - rules.corridorM, core.front];
          const across = (v0, v1) => box(t, iu0 - 1, iu1 + 1, v0, v1);
          const sides = [
            { sign: -1, face: band[0] - wallM, region: g.intersectOrNull(t, innerUV, across(iv0 - 1, band[0] - wallM)), core: core.split || cv0 < band[0] },
            { sign: 1, face: band[1] + wallM, region: g.intersectOrNull(t, innerUV, across(band[1] + wallM, iv1 + 1)), core: true }
          ].map((side) => ({ ...side, region: side.region && g.differenceOrNull(t, side.region, core.outline) }));
          let hallU = null;
          if (entrance) {
            const target = [Math.min(iu1 - 1, Math.max(iu0 + 1, doorCentre[0])), Math.min(band[1], Math.max(band[0], doorCentre[1]))];
            if (g.len(g.vec(doorCentre, target)) > 0.5) {
              const hall = g.strip(t, doorCentre, target, rules.entranceHallM), walled = g.strip(t, doorCentre, target, rules.entranceHallM + 2 * wallM);
              for (const side of sides) {
                if (!side.region) continue;
                const walls = g.differenceOrNull(t, g.intersectOrNull(t, walled, side.region), hall);
                if (walls && g.polygonsArea(walls) > 0.05) out.walls.push(walls);
                side.region = g.differenceOrNull(t, side.region, walled);
              }
              const d = g.unit(g.vec(doorCentre, target));
              out.cuts.push(g.strip(t, g.add(target, d, -1), g.add(target, d, 0.3), rules.entranceHallM));
              hallU = target[0];
            }
          }
          const areaOf = (polygon) => polygon ? g.polygonsArea(polygon) : 0;
          const slice = (region, u0, u1) => g.intersectOrNull(t, region, box(t, u0, u1, iv0 - 1, iv1 + 1));
          const joinAcross = (side, parts, u0, u1) => g.unionAll(t, [
            ...parts,
            slice(side.region, Math.min(u0, u1) - 0.02, Math.max(u0, u1) + 0.02)
          ].filter(Boolean));
          const cornersU = (region) => [...new Set(g.polygonsOf(region).flatMap((rings) => rings.flatMap((ring) => ring.map((p) => Math.round(p[0] * 1e3) / 1e3))))];
          const unslivered = (region, bounds, lo, hi) => {
            const xs = cornersU(region);
            for (let k = 1; k < bounds.length - 1; k++) {
              const cost = (u) => narrowM2(g, slice(region, bounds[k - 1], u), MIN_PART_M) + narrowM2(g, slice(region, u, bounds[k + 1]), MIN_PART_M);
              let best = bounds[k], bestCost = cost(best);
              if (bestCost < SLIVER_M2) continue;
              for (const x of xs.flatMap((u) => [u - 0.02, u + 0.02])) {
                if (Math.abs(x - bounds[k]) > SNAP_M || x <= bounds[k - 1] + 0.5 || x >= bounds[k + 1] - 0.5 || x < lo || x > hi) continue;
                const c = cost(x);
                if (c < bestCost - 0.5) {
                  best = x;
                  bestCost = c;
                }
              }
              bounds[k] = best;
            }
            return bounds;
          };
          const cutAcross = (region, u0, u1) => {
            if (!region || areaOf(region) < 1) return [];
            const n = Math.max(1, Math.round(areaOf(region) / rules.targetFlatM2));
            const bounds = unslivered(region, Array.from({ length: n + 1 }, (_, k) => u0 + (u1 - u0) * k / n), u0, u1);
            return bounds.slice(1).map((b, k) => ({ u0: bounds[k], u1: b, polygon: slice(region, bounds[k], b) }));
          };
          const targets = knownUnits && knownUnits.length ? knownUnits : null;
          const minFlatM2 = targets ? 8 : rules.minApartmentM2;
          const voidTarget = targets ? targets.find((target) => target.kind === "void") || null : null;
          const absolute = !!voidTarget && targets.filter((target) => target.kind !== "void").every((target) => target.areaM2 !== null);
          const units = absolute ? targets.filter((target) => target.kind !== "void") : targets;
          const BEHIND_M = 1;
          const leftShare = (side) => [c0 + BEHIND_M, c1 - BEHIND_M].map((u) => areaLeftOf(g, side.region, u) / areaOf(side.region));
          const runRange = (side, list) => {
            if (!absolute) return leftShare(side);
            const sum = list.reduce((acc, target) => acc + target.weight, 0), A = areaOf(side.region);
            const leftCap = areaLeftOf(g, side.region, c1 - BEHIND_M), rightCap = A - areaLeftOf(g, side.region, c0 + BEHIND_M);
            const lo = 1 - rightCap / sum, hi = leftCap / sum;
            return lo <= hi ? [Math.max(0, lo), Math.min(1, hi)] : (lo + hi) / 2;
          };
          const assign = (mode) => {
            const assigned = /* @__PURE__ */ new Map();
            if (!targets) return assigned;
            const open = sides.filter((side) => side.region && areaOf(side.region) >= minFlatM2);
            const total = units.reduce((sum, target) => sum + target.weight, 0);
            if (open.length === 1 || units.length === 1) {
              const biggest = open.reduce((best, side) => !best || areaOf(side.region) > areaOf(best.region) ? side : best, null);
              if (biggest) assigned.set(biggest, units);
            } else if (open.length === 2) {
              const areas = open.map((side) => areaOf(side.region));
              const share = areas[0] / (areas[0] + areas[1]);
              const depths = open.map((side, i) => {
                const [u0, , u1] = bboxOf(g, side.region);
                return areas[i] / Math.max(1, u1 - u0);
              });
              const sumOf = (list) => list.reduce((acc, target) => acc + target.weight, 0);
              const narrowness = (list, i) => list.filter((target) => target.kind !== "void").reduce((acc, target) => acc + Math.max(0, MIN_FLAT_WIDTH_M - target.weight * (absolute ? 1 : areas[i] / sumOf(list)) / depths[i]) ** 2, 0);
              const runError = (list, i) => open[i].core && list.length > 1 ? bestSplit(list, runRange(open[i], list)).err * sumOf(list) / total : 0;
              const overflow = (list, i) => Math.max(0, sumOf(list) / areas[i] - 0.97);
              let best = null;
              const n = units.length, masks = mode === "fit" && n <= 8 ? Array.from({ length: (1 << n) - 2 }, (_, k) => k + 1) : [];
              for (const mask of masks) {
                const first = units.filter((_, k) => mask & 1 << k), second = units.filter((_, k) => !(mask & 1 << k));
                const fit = absolute ? (10 * overflow(first, 0)) ** 2 + (10 * overflow(second, 1)) ** 2 : (10 * (sumOf(first) / total - share)) ** 2;
                const cost = fit + (10 * runError(first, 0)) ** 2 + (10 * runError(second, 1)) ** 2 + narrowness(first, 0) + narrowness(second, 1);
                if (!best || cost < best.cost - 1e-9) best = { cost, first, second };
              }
              if (!best) {
                let split = 1, acc = 0, bestCost = Infinity;
                for (let k = 1; k < units.length; k++) {
                  acc += units[k - 1].weight;
                  const cost = Math.abs(acc / total - share);
                  if (cost < bestCost) {
                    bestCost = cost;
                    split = k;
                  }
                }
                best = { first: units.slice(0, split), second: units.slice(split) };
              }
              assigned.set(open[0], best.first).set(open[1], best.second);
            }
            return assigned;
          };
          const uAtArea = (region, area) => {
            let lo = iu0 - 1, hi = iu1 + 1;
            for (let i = 0; i < 30; i++) {
              const mid = (lo + hi) / 2;
              if (areaLeftOf(g, region, mid) < area) lo = mid;
              else hi = mid;
            }
            return (lo + hi) / 2;
          };
          const cutRun = (region, list, u0, u1, lo, hi) => {
            const base2 = areaLeftOf(g, region, u0), A = areaLeftOf(g, region, u1) - base2, W = list.reduce((sum, target) => sum + target.weight, 0);
            const bounds = [u0];
            let acc = 0;
            for (let k = 0; k < list.length - 1; k++) {
              acc += list[k].weight;
              bounds.push(Math.max(bounds[bounds.length - 1], Math.min(hi, Math.max(lo, uAtArea(region, base2 + A * acc / W)))));
            }
            bounds.push(u1);
            unslivered(region, bounds, lo, hi);
            return list.map((target, k) => ({ u0: bounds[k], u1: bounds[k + 1], target, polygon: slice(region, bounds[k], bounds[k + 1]) }));
          };
          const packRun = (region, list, u0, u1, lo, hi, voidAt) => {
            const A = areaLeftOf(g, region, u1) - areaLeftOf(g, region, u0);
            const need = list.reduce((sum, target) => sum + target.weight, 0);
            if (!list.length) return A >= minFlatM2 ? [{ u0, u1, target: voidTarget, void: true, polygon: slice(region, u0, u1) }] : [];
            if (need >= A * 0.97) return cutRun(region, list, u0, u1, lo, hi);
            const xs = cornersU(region), forward = voidAt !== "start";
            const pieces = [];
            let prev = forward ? u0 : u1;
            (forward ? list : list.slice().reverse()).forEach((target, k, order) => {
              const last = k === order.length - 1;
              let cut = uAtArea(region, areaLeftOf(g, region, prev) + (forward ? target.weight : -target.weight));
              if (!last) cut = Math.min(hi, Math.max(lo, cut));
              const span = (u) => forward ? [prev, u] : [u, prev];
              const cost = (u) => narrowM2(g, slice(region, ...span(u)), MIN_PART_M);
              let best = cut, bestCost = cost(cut);
              if (bestCost >= SLIVER_M2) {
                const options = [{ x: cut, c: bestCost }];
                for (const x of xs.flatMap((u) => [u - 0.02, u + 0.02])) {
                  if (Math.abs(x - cut) > SNAP_M || (forward ? x <= prev + 0.5 || x >= u1 - 0.5 : x >= prev - 0.5 || x <= u0 + 0.5) || !last && (x < lo || x > hi)) continue;
                  options.push({ x, c: cost(x) });
                }
                const floor = Math.max(SLIVER_M2, Math.min(...options.map((o) => o.c)) + 0.5);
                const miss = (x) => Math.abs(areaOf(slice(region, ...span(x))) - target.weight);
                best = options.filter((o) => o.c < floor).reduce((b2, o) => miss(o.x) < miss(b2.x) ? o : b2).x;
                bestCost = cost(best);
              }
              const [a, b] = span(best);
              pieces.push({ u0: a, u1: b, target });
              prev = best;
            });
            if (!forward) pieces.reverse();
            const [r0, r1] = forward ? [prev, u1] : [u0, prev];
            const restPolygon = slice(region, r0, r1);
            if (!restPolygon || areaOf(restPolygon) < 1) {
              if (forward) pieces[pieces.length - 1].u1 = u1;
              else pieces[0].u0 = u0;
              return pieces.map((piece) => ({ ...piece, polygon: slice(region, piece.u0, piece.u1) }));
            }
            const flats = pieces.map((piece) => ({ ...piece, polygon: slice(region, piece.u0, piece.u1) }));
            const rest = { u0: r0, u1: r1, target: voidTarget, void: true, polygon: restPolygon };
            return forward ? [...flats, rest] : [rest, ...flats];
          };
          const reachM = doorM + 0.5;
          const cutByTargets = (side, list, mode, voidMode) => {
            const uc = (c0 + c1) / 2;
            const twoRuns = side.core || absolute && voidMode === "core";
            if (!twoRuns) return absolute ? packRun(side.region, list, iu0 - 1, iu1 + 1, iu0 - 1, iu1 + 1, "end") : cutRun(side.region, list, iu0 - 1, iu1 + 1, iu0 - 1, iu1 + 1);
            if (list.length === 1 && !absolute) return [{ u0: iu0 - 1, u1: iu1 + 1, target: list[0], polygon: side.region }];
            const split = list.length === 1 ? { first: list, second: [] } : mode === "fit" ? bestSplit(list, side.core ? runRange(side, list) : 0.5) : bestSplit(list, areaLeftOf(g, side.region, uc) / areaOf(side.region), true);
            const largestLast = (run) => {
              if (!run.length) return run;
              const i = run.reduce((best, target, k) => target.weight > run[best].weight ? k : best, 0);
              return [...run.slice(0, i), ...run.slice(i + 1), run[i]];
            };
            const left = largestLast(split.first), right = largestLast(split.second).reverse();
            const weightOf = (run) => run.reduce((sum, target) => sum + target.weight, 0);
            const ub = !side.core ? uc : mode === "fit" && !absolute ? Math.min(c1 - BEHIND_M, Math.max(c0 + BEHIND_M, uAtArea(side.region, areaOf(side.region) * weightOf(left) / weightOf(list)))) : uc;
            const [leftHi, rightLo] = side.core ? [c0 - reachM, c1 + reachM] : [ub, ub];
            if (absolute) return [
              ...packRun(side.region, left, iu0 - 1, ub, iu0 - 1, leftHi, voidMode === "core" ? "end" : "start"),
              ...packRun(side.region, right, ub, iu1 + 1, rightLo, iu1 + 1, voidMode === "core" ? "start" : "end")
            ];
            return [
              ...cutRun(side.region, left, iu0 - 1, ub, iu0 - 1, leftHi),
              ...cutRun(side.region, right, ub, iu1 + 1, rightLo, iu1 + 1)
            ];
          };
          const candidate = (sideMode, runMode, voidMode) => {
            const assigned = assign(sideMode), walls = [];
            const placed2 = [];
            for (const side of sides) {
              if (!side.region || areaOf(side.region) < minFlatM2) continue;
              let flats, between = null;
              if (targets && !assigned.has(side)) {
                placed2.push({ side, u0: iu0 - 1, u1: iu1 + 1, polygon: side.region, target: null, void: true, span: null });
                continue;
              } else if (targets) {
                flats = cutByTargets(side, assigned.get(side), runMode, voidMode);
              } else if (side.core) {
                const uc = (c0 + c1) / 2;
                const left = cutAcross(slice(side.region, iu0 - 1, c0), iu0 - 1, c0);
                const right = cutAcross(slice(side.region, c1, iu1 + 1), c1, iu1 + 1);
                const behindL = slice(side.region, c0, uc - wallM / 2), behindR = slice(side.region, uc + wallM / 2, c1);
                if (left.length) {
                  const last = left[left.length - 1];
                  last.polygon = joinAcross(side, [last.polygon, behindL], c0, c0);
                  last.u1 = uc;
                }
                if (right.length) {
                  right[0].polygon = joinAcross(side, [behindR, right[0].polygon], c1, c1);
                  right[0].u0 = uc;
                }
                between = left.length && right.length ? g.intersectOrNull(t, box(t, uc - wallM / 2, uc + wallM / 2, iv0 - 1, iv1 + 1), side.region) : null;
                if (between) walls.push(between);
                flats = [...left, ...right];
              } else {
                flats = cutAcross(side.region, iu0 - 1, iu1 + 1);
              }
              const reachesCorridor = (flat) => {
                const contact = g.intersectOrNull(t, flat.polygon, across(side.face - (side.sign < 0 ? 0.1 : 0), side.face + (side.sign > 0 ? 0.1 : 0)));
                if (!contact || areaOf(contact) < 0.01) return null;
                const uc = (c0 + c1) / 2, offCore = ([a0, a1]) => uc < a0 ? a0 - uc : uc > a1 ? uc - a1 : 0;
                const stretches = g.polygonsOf(contact).map((rings) => {
                  const [a0, , a1] = bboxOf(g, t.polygon(rings));
                  return [a0, a1];
                }).filter(([a0, a1]) => a1 - a0 >= doorM + 0.4);
                return stretches.length ? stretches.reduce((best, stretch) => offCore(stretch) < offCore(best) ? stretch : best) : null;
              };
              flats = flats.filter((flat) => flat.polygon && areaOf(flat.polygon) > 0.5);
              for (let i = 0; i < flats.length && flats.length > 1; i++) {
                if (flats[i].void || areaOf(flats[i].polygon) >= minFlatM2 && reachesCorridor(flats[i])) continue;
                const j = [i + 1, i - 1].find((k) => flats[k] && !flats[k].void);
                if (j === void 0) continue;
                const [s0, s1] = j > i ? [flats[i].u1, flats[j].u0] : [flats[j].u1, flats[i].u0];
                const seam = [Math.min(s0, s1) - wallM / 2, Math.max(s0, s1) + wallM / 2];
                if (between && bboxOf(g, between)[0] >= seam[0] - 0.01 && bboxOf(g, between)[2] <= seam[1] + 0.01) {
                  walls.splice(walls.indexOf(between), 1);
                  between = null;
                }
                flats[j] = {
                  u0: Math.min(flats[i].u0, flats[j].u0),
                  u1: Math.max(flats[i].u1, flats[j].u1),
                  polygon: joinAcross(side, [flats[i].polygon, flats[j].polygon], ...seam),
                  ...targets ? { target: flats[j].target || flats[i].target } : {}
                };
                flats.splice(i, 1);
                i = -1;
              }
              for (const flat of flats) {
                if (areaOf(flat.polygon) < (flat.void ? 1 : minFlatM2)) continue;
                const before = placed2[placed2.length - 1];
                if (flat.void && before && before.void && before.side === side && Math.abs(before.u1 - flat.u0) < 0.01) {
                  before.polygon = g.unionAll(t, [before.polygon, flat.polygon]);
                  before.u1 = flat.u1;
                  continue;
                }
                placed2.push({ side, u0: flat.u0, u1: flat.u1, polygon: flat.polygon, target: flat.target || null, void: !!flat.void, span: flat.void ? null : reachesCorridor(flat) });
              }
            }
            const ucMid = (c0 + c1) / 2;
            let uL = c0, uR = c1;
            for (const flat of placed2) {
              if (!flat.span) continue;
              const [s0, s1] = flat.span, pad = Math.min(0.3, (s1 - s0 - doorM) / 2);
              flat.doorU = Math.min(s1 - pad - doorM / 2, Math.max(s0 + pad + doorM / 2, ucMid));
              uL = Math.min(uL, flat.doorU - doorM / 2 - CORRIDOR_END_M);
              uR = Math.max(uR, flat.doorU + doorM / 2 + CORRIDOR_END_M);
            }
            if (hallU !== null) {
              uL = Math.min(uL, hallU - rules.entranceHallM / 2 - wallM);
              uR = Math.max(uR, hallU + rules.entranceHallM / 2 + wallM);
            }
            const trimmed = { [-1]: [], [1]: [] }, endWalls = [];
            const [bandV0, bandV1] = band;
            for (const [end, lo, hi] of [[-1, iu0 - 1, uL], [1, uR, iu1 + 1]]) {
              if (end < 0 ? uL <= iu0 + 0.3 : uR >= iu1 - 0.3) continue;
              const spans = placed2.filter((flat) => end < 0 ? flat.u0 <= iu0 && flat.u1 >= uL - 0.01 : flat.u1 >= iu1 && flat.u0 <= uR + 0.01);
              if (!spans.length) continue;
              const deficit = (flat) => flat.void || flat.target && flat.target.kind === "void" ? -Infinity : targets && flat.target ? areaOf(flat.polygon) / flat.target.weight : areaOf(flat.polygon);
              const taker = spans.reduce((best, flat) => deficit(flat) < deficit(best) ? flat : best);
              const v0 = taker.side.sign < 0 ? bandV0 - wallM : bandV0, v1 = taker.side.sign < 0 ? bandV1 : bandV1 + wallM;
              const piece = g.differenceOrNull(t, g.intersectOrNull(t, innerUV, box(t, lo, hi, v0, v1)), core.outline);
              if (!piece || areaOf(piece) < 0.3) continue;
              taker.polygon = g.unionAll(t, [taker.polygon, piece]);
              trimmed[taker.side.sign].push(box(t, lo, hi, v0, v1));
              const wu = end < 0 ? [uL - wallM, uL] : [uR, uR + wallM];
              endWalls.push(g.intersectOrNull(t, innerUV, box(t, wu[0], wu[1], v0, v1)));
              if (taker.void && taker.doorU === void 0 && !taker.endDoor && bandV1 - bandV0 >= doorM + 0.3) {
                taker.endDoor = { u: (wu[0] + wu[1]) / 2, vMid: (bandV0 + bandV1) / 2, dir: end };
              }
            }
            for (const flat of placed2) {
              if (!flat.void || flat.doorU !== void 0) continue;
              const contact = g.intersectOrNull(t, flat.polygon, box(
                t,
                uL,
                uR,
                flat.side.face - (flat.side.sign < 0 ? 0.1 : 0),
                flat.side.face + (flat.side.sign > 0 ? 0.1 : 0)
              ));
              if (!contact || areaOf(contact) < 0.01) continue;
              const stretches = g.polygonsOf(contact).map((rings) => {
                const [a0, , a1] = bboxOf(g, t.polygon(rings));
                return [a0, a1];
              }).filter(([a0, a1]) => a1 - a0 >= doorM + 0.3);
              if (!stretches.length) continue;
              const [s0, s1] = stretches.reduce((best, s) => {
                const d = ([a0, a1]) => ucMid < a0 ? a0 - ucMid : ucMid > a1 ? ucMid - a1 : 0;
                return d(s) < d(best) ? s : best;
              });
              const pad = Math.min(0.3, (s1 - s0 - doorM) / 2);
              flat.doorU = Math.min(s1 - pad - doorM / 2, Math.max(s0 + pad + doorM / 2, ucMid));
              delete flat.endDoor;
            }
            [[-1, across(bandV0 - wallM, bandV0)], [1, across(bandV1, bandV1 + wallM)]].forEach(([sign, wall]) => {
              const piece = g.differenceOrNull(t, g.differenceOrNull(t, g.intersectOrNull(t, wall, innerUV), core.outline), g.unionAll(t, trimmed[sign]));
              if (piece) walls.push(piece);
            });
            walls.push(...endWalls.filter(Boolean));
            const touching = (a, b) => g.polygonsOf(g.unionAll(t, [a, b])).length < g.polygonsOf(a).length + g.polygonsOf(b).length;
            for (const flat of placed2) {
              if (flat.void || flat.doorU === void 0 || g.polygonsOf(flat.polygon).length < 2) continue;
              const door = [flat.doorU, flat.side.face + flat.side.sign * 0.3];
              for (const rings of g.polygonsOf(flat.polygon)) {
                if (insideRing(rings, door)) continue;
                const piece = t.polygon(rings);
                const taker = placed2.find((other) => other !== flat && other.void && touching(other.polygon, piece)) || placed2.filter((other) => other !== flat && touching(other.polygon, piece)).sort((a, b) => areaOf(b.polygon) - areaOf(a.polygon))[0];
                if (!taker) continue;
                flat.polygon = g.differenceOrNull(t, flat.polygon, piece) || flat.polygon;
                taker.polygon = g.unionAll(t, [taker.polygon, piece]);
              }
            }
            return { placed: placed2, walls };
          };
          const darkM2 = (flat) => {
            if (!facades || !rooms) return 0;
            const lit = [];
            for (const f of facades) {
              if (f.blind || f.party) continue;
              const run = rooms.facadeRun(t, flat.polygon, f, rules.exteriorWallM);
              if (!run) continue;
              const at = (along, depth) => g.add(g.add(f.a, f.d, along), f.inward, rules.exteriorWallM + depth);
              lit.push(t.polygon([[at(run[0] - 0.5, -1), at(run[1] + 0.5, -1), at(run[1] + 0.5, LIT_DEPTH_M), at(run[0] - 0.5, LIT_DEPTH_M), at(run[0] - 0.5, -1)]]));
            }
            const sign = flat.side.sign, face = flat.side.face;
            lit.push(box(t, iu0 - 1, iu1 + 1, Math.min(face, face + sign * ACCESS_DEPTH_M), Math.max(face, face + sign * ACCESS_DEPTH_M)));
            return areaOf(g.differenceOrNull(t, flat.polygon, g.unionAll(t, lit)));
          };
          const frontageOf = (flat) => facades && rooms ? facades.filter((f) => !f.blind && !f.party).map((f) => rooms.facadeRun(t, flat.polygon, f, rules.exteriorWallM)).filter(Boolean).reduce((sum, run) => sum + run[1] - run[0], 0) : 0;
          const score = ({ placed: placed2 }) => {
            const flats = placed2.filter((flat) => !flat.void && flat.target && flat.target.kind !== "void");
            const drawn = flats.reduce((sum, flat) => sum + areaOf(flat.polygon), 0), wanted = flats.reduce((sum, flat) => sum + flat.target.weight, 0);
            let cost = 2 * Math.max(0, targets.filter((target) => target.kind !== "void").length - flats.length);
            for (const flat of flats) {
              const area = areaOf(flat.polygon), err = absolute ? area / flat.target.weight - 1 : area / drawn / (flat.target.weight / wanted) - 1;
              cost += 10 * err * err + 3 * darkM2(flat) / area;
              if (flat.doorU === void 0) cost += 3;
              const frontage = frontageOf(flat);
              if (frontage < Math.max(3.5, area / 12)) cost += 2 * (1 - frontage / Math.max(3.5, area / 12));
              cost += narrowM2(g, flat.polygon, NARROW_FLAT_M) / 4;
              const [x0, y0, x1, y1] = bboxOf(g, flat.polygon), long = Math.max(x1 - x0, y1 - y0), short = Math.max(0.5, Math.min(x1 - x0, y1 - y0));
              cost += Math.max(0, long / short - 2.5);
            }
            return cost;
          };
          const groupingKey = (assigned) => [...assigned.entries()].map(([side, list]) => `${side.sign}:${list.map((target) => target.id).join(",")}`).join("|");
          const sideModes = targets ? ["order", "fit"].filter((mode, i, all) => i === 0 || groupingKey(assign(mode)) !== groupingKey(assign(all[0]))) : ["order"];
          const modes = sideModes.flatMap((sideMode) => {
            const splitsRound = targets && [...assign(sideMode).entries()].some(([side, list]) => (side.core || absolute) && list.length > 1);
            return splitsRound ? [[sideMode, "order"], [sideMode, "fit"]] : [[sideMode, "order"]];
          }).flatMap((mode) => absolute ? [[...mode, "core"], [...mode, "far"]] : [[...mode, null]]);
          const chosen = modes.map(([sideMode, runMode, voidMode]) => candidate(sideMode, runMode, voidMode)).reduce((best, layout) => {
            if (!targets) return layout;
            layout.cost = score(layout);
            return !best || layout.cost < best.cost - 1e-9 ? layout : best;
          }, null);
          const placed = chosen.placed;
          out.walls.push(...chosen.walls);
          const within = (point, except) => placed.some((other) => other !== except && g.polygonsOf(other.polygon).some((rings) => insideRing(rings, point)));
          for (const flat of placed) {
            for (const rings of g.polygonsOf(flat.polygon)) for (const ring of rings) {
              const solid = g.ringArea(ring) > 0 ? 1 : -1;
              for (let i = 0; i + 1 < ring.length; i++) {
                const a = ring[i], b = ring[i + 1], L = g.len(g.vec(a, b));
                if (L < 0.3) continue;
                const d = g.unit(g.vec(a, b)), outward = [d[1] * solid, -d[0] * solid];
                if (!within(g.add(g.midpoint(a, b), outward, 0.15), flat)) continue;
                const wall = g.intersectOrNull(t, g.strip(t, g.add(a, d, -wallM / 2), g.add(b, d, wallM / 2), wallM), innerUV);
                if (wall) out.walls.push(wall);
              }
            }
          }
          for (const flat of placed) {
            out.flats.push({
              polygon: flat.polygon,
              areaM2: areaOf(flat.polygon),
              ...targets ? { target: flat.target } : {},
              ...flat.void ? { void: true } : {},
              side: flat.side.sign,
              ...flat.doorU !== void 0 ? { doorU: flat.doorU, doorV: flat.side.face } : {}
            });
            if (flat.doorU !== void 0) {
              const v = flat.side.face - flat.side.sign * wallM / 2, sign = flat.side.sign;
              const a = [flat.doorU - doorM / 2, v], b = [flat.doorU + doorM / 2, v];
              const door = { kind: "door", a, b, depthM: wallM, sillM: 0, heightM: rules.doorHeightM, hinge: b, openTip: [b[0], v + sign * doorM], room: "apartment" };
              out.openings.push(door);
              out.cuts.push(g.strip(t, door.a, door.b, wallM + 0.06));
            } else if (flat.endDoor) {
              const { u, vMid, dir } = flat.endDoor;
              const a = [u, vMid - doorM / 2], b = [u, vMid + doorM / 2];
              const door = { kind: "door", a, b, depthM: wallM, sillM: 0, heightM: rules.doorHeightM, hinge: b, openTip: [u + dir * doorM, b[1]], room: "apartment" };
              out.openings.push(door);
              out.cuts.push(g.strip(t, door.a, door.b, wallM + 0.06));
            }
          }
          return out;
        }
        function withoutSlivers(t, g, feature, minM = 1, stepM = 0.2) {
          if (!feature) return feature;
          const rings = g.polygonsOf(feature).flatMap((r) => r);
          const strips = [];
          for (const axis of [0, 1]) {
            const o = 1 - axis;
            let lo = Infinity, hi = -Infinity;
            for (const ring of rings) for (const p of ring) {
              lo = Math.min(lo, p[o]);
              hi = Math.max(hi, p[o]);
            }
            for (let sv = lo + stepM / 2; sv < hi; sv += stepM) {
              const xs = [];
              for (const ring of rings) for (let i = 0; i < ring.length; i++) {
                const p = ring[i], q = ring[(i + 1) % ring.length];
                if (p[o] <= sv !== q[o] <= sv) xs.push(p[axis] + (sv - p[o]) * (q[axis] - p[axis]) / (q[o] - p[o]));
              }
              xs.sort((a, b) => a - b);
              for (let k = 0; k + 1 < xs.length; k += 2) {
                if (xs[k + 1] - xs[k] >= minM) continue;
                const [a0, a1, b0, b1] = [xs[k] - 0.01, xs[k + 1] + 0.01, sv - stepM / 2 - 0.01, sv + stepM / 2 + 0.01];
                strips.push(axis === 0 ? box(t, a0, a1, b0, b1) : box(t, b0, b1, a0, a1));
              }
            }
          }
          if (!strips.length) return feature;
          const zones = g.polygonsOf(g.unionAll(t, strips)).map((r) => t.polygon(r)).filter((zone) => g.polygonsArea(g.intersectOrNull(t, zone, feature)) >= 0.8);
          if (!zones.length) return feature;
          return g.differenceOrNull(t, feature, g.unionAll(t, zones)) || feature;
        }
        function areaLeftOf(g, feature, x) {
          let total = 0;
          for (const rings of feature ? g.polygonsOf(feature) : []) rings.forEach((ring, index) => {
            const out = [];
            for (let i = 0; i < ring.length; i++) {
              const p = ring[i], q = ring[(i + 1) % ring.length];
              if (p[0] <= x) out.push(p);
              if (p[0] <= x !== q[0] <= x) out.push([x, p[1] + (x - p[0]) * (q[1] - p[1]) / (q[0] - p[0])]);
            }
            let twice = 0;
            for (let i = 0; i < out.length; i++) {
              const a = out[i], b = out[(i + 1) % out.length];
              twice += a[0] * b[1] - b[0] * a[1];
            }
            total += (index === 0 ? 1 : -1) * Math.abs(twice / 2);
          });
          return total;
        }
        function narrowM2(g, feature, minM, stepM = 0.25) {
          const rings = feature ? g.polygonsOf(feature).flatMap((rings2) => rings2) : [];
          if (!rings.length) return 0;
          let total = 0;
          for (const axis of [0, 1]) {
            const o = 1 - axis;
            let lo = Infinity, hi = -Infinity;
            for (const ring of rings) for (const p of ring) {
              lo = Math.min(lo, p[o]);
              hi = Math.max(hi, p[o]);
            }
            for (let s = lo + stepM / 2; s < hi; s += stepM) {
              const xs = [];
              for (const ring of rings) for (let i = 0; i < ring.length; i++) {
                const p = ring[i], q = ring[(i + 1) % ring.length];
                if (p[o] <= s !== q[o] <= s) xs.push(p[axis] + (s - p[o]) * (q[axis] - p[axis]) / (q[o] - p[o]));
              }
              xs.sort((a, b) => a - b);
              for (let k = 0; k + 1 < xs.length; k += 2) {
                const w = xs[k + 1] - xs[k];
                if (w < minM) total += w * stepM;
              }
            }
          }
          return total;
        }
        const MIN_PART_M = 2, SLIVER_M2 = 1, SNAP_M = 3, CORRIDOR_END_M = 0.4;
        const MIN_FLAT_WIDTH_M = 4.5;
        const NARROW_FLAT_M = 3.2;
        function bestSplit(list, wanted, inOrder = false) {
          const [lo, hi] = Array.isArray(wanted) ? [Math.min(...wanted), Math.max(...wanted)] : [wanted, wanted];
          const miss = (value) => Math.max(0, lo - value, value - hi);
          const total = list.reduce((sum, target) => sum + target.weight, 0);
          if (list.length < 2) return { err: miss(1), first: list.slice(), second: [] };
          let best = null;
          if (list.length <= 12 && !inOrder) {
            for (let mask = 1; mask < (1 << list.length) - 1; mask++) {
              let acc2 = 0;
              list.forEach((target, k) => {
                if (mask & 1 << k) acc2 += target.weight;
              });
              const err = miss(acc2 / total);
              if (!best || err < best.err - 1e-9) best = { err, mask };
            }
            return best ? { err: best.err, first: list.filter((_, k) => best.mask & 1 << k), second: list.filter((_, k) => !(best.mask & 1 << k)) } : { err: miss(1), first: list.slice(), second: [] };
          }
          let acc = 0;
          for (let k = 1; k < list.length; k++) {
            acc += list[k - 1].weight;
            const err = miss(acc / total);
            if (!best || err < best.err) best = { err, k };
          }
          return { err: best.err, first: list.slice(0, best.k), second: list.slice(best.k) };
        }
        const LIT_DEPTH_M = 6.4;
        const ACCESS_DEPTH_M = 4;
        function insideRing(rings, p) {
          let hit = false;
          for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[i], b = ring[j];
            if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
          }
          return hit;
        }
        const api = { CORE_RULES, wantsCentralCore, planCoreFloorPlans, stairWellOf, orientedBox, closeSeams };
        global.__defaultFloorPlanCore = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plan-house.js
  var require_default_floor_plan_house = __commonJS({
    "src/planner/default-floor-plan-house.js"(exports, module) {
      (function(global) {
        "use strict";
        const base = () => global && global.__defaultFloorPlans || require_default_floor_plans();
        const roomsApi = () => global && global.__defaultFloorPlanRooms || require_default_floor_plan_rooms();
        const ARCHETYPES = Object.freeze([
          "bungalow",
          "victorian-outrigger",
          "narrow-terrace",
          "suburban-semi",
          "double-fronted"
        ]);
        const HOUSE_RULES = Object.freeze({
          minFootprintM2: 24,
          maxFootprintM2: 165,
          minWidthM: 2.8,
          maxFloors: 4,
          minStoreyHeightM: 2.2,
          maxStoreyHeightM: 6,
          exteriorWallM: 0.28,
          narrowExteriorWallM: 0.24,
          slabThicknessM: 0.2,
          partitionM: 0.12,
          maxRiserM: 0.22,
          targetRiserM: 0.21,
          minGoingM: 0.22,
          targetGoingM: 0.225,
          stairWidthM: 0.9,
          narrowStairWidthM: 0.85,
          railingHeightM: 0.9,
          frontDoorWidthM: 0.9,
          frontDoorHeightM: 2.05,
          gardenDoorWidthM: 1.6,
          gardenDoorHeightM: 2.1,
          regulationBasis: "Approved Document K Table 1.1 (private stairs <= 220 mm rise, >= 220 mm going, 900 mm guarding)"
        });
        const closed = (ring) => ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ? [...ring, ring[0]] : ring;
        const round1 = (value) => Math.round(value * 10) / 10;
        function outerRingAndBox(footprint) {
          const g = base()._geometry;
          const polygons = g.polygonsOf(footprint);
          if (!polygons.length) return null;
          const outerLngLat = polygons.map((rings) => rings[0]).reduce((best, ring) => {
            const area = Math.abs(g.ringArea(ring.map((p) => [p[0] * 1e5, p[1] * 1e5])));
            return !best || area > best.area ? { ring, area } : best;
          }, null).ring;
          const anchor = outerLngLat.reduce((s, p) => [s[0] + p[0] / outerLngLat.length, s[1] + p[1] / outerLngLat.length], [0, 0]);
          const frame = g.makeFrame(anchor[0], anchor[1]);
          let ringM = g.cleanRing(outerLngLat.map(frame.toMeters), 0.02);
          if (ringM.length < 3) return null;
          if (g.ringArea(ringM) < 0) ringM = ringM.slice().reverse();
          const areaM2 = Math.abs(g.ringArea(ringM));
          const axis = g.mainAxis(ringM);
          const perp = g.leftNormal(axis);
          const us = ringM.map((p) => p[0] * axis[0] + p[1] * axis[1]);
          const vs = ringM.map((p) => p[0] * perp[0] + p[1] * perp[1]);
          const spanU = Math.max(...us) - Math.min(...us);
          const spanV = Math.max(...vs) - Math.min(...vs);
          return { outerLngLat, anchor, frame, ringM, areaM2, axis, minSpanM: Math.min(spanU, spanV), maxSpanM: Math.max(spanU, spanV) };
        }
        function wantsHouseLayout(input, rules) {
          if (!input || !rules) return false;
          const region = String(rules.region || "").toUpperCase();
          if (region !== "GB" && rules.scheme !== "house") return false;
          if (rules.scheme === "apartment" || rules.access === "corridor") return false;
          if (Array.isArray(input.unitTargets) && input.unitTargets.length > 1) return false;
          if (input.stairs && input.stairs.count > 1) return false;
          if (Array.isArray(input.plates) && input.plates.length > 1) return false;
          if (input.typology === "block") return false;
          if (Array.isArray(input.storeyUses) && input.storeyUses.length && input.storeyUses.every((u) => u !== "residential")) return false;
          const floors = Number.isInteger(input.floors) ? input.floors : null;
          if (!floors || floors < 1 || floors > HOUSE_RULES.maxFloors) return false;
          const measured = outerRingAndBox(input.footprint);
          if (!measured) return false;
          if (measured.areaM2 < HOUSE_RULES.minFootprintM2 || measured.areaM2 > HOUSE_RULES.maxFootprintM2) return false;
          if (measured.minSpanM < HOUSE_RULES.minWidthM) return false;
          return true;
        }
        function spanAtV(t, feature, v, umin, umax) {
          const g = base()._geometry;
          const band = g.rect(t, umin - 1, umax + 1, v - 0.1, v + 0.1);
          const clip = g.intersectOrNull(t, feature, band);
          if (!clip || g.polygonsArea(clip) < 0.02) return null;
          let lo = Infinity, hi = -Infinity;
          for (const rings of g.polygonsOf(clip)) for (const p of rings[0]) {
            lo = Math.min(lo, p[0]);
            hi = Math.max(hi, p[0]);
          }
          return hi - lo > 0.5 ? [lo, hi] : null;
        }
        function detectOutrigger(t, inner, iu0, iu1, iv0, iv1) {
          const D = iv1 - iv0;
          if (D < 7.6) return null;
          const frontSpan = spanAtV(t, inner, iv0 + 0.2 * D, iu0, iu1);
          const rearSpan = spanAtV(t, inner, iv0 + 0.82 * D, iu0, iu1);
          if (!frontSpan || !rearSpan) return null;
          const Wf = frontSpan[1] - frontSpan[0];
          const Wr = rearSpan[1] - rearSpan[0];
          if (Wf < 3.6 || Wr < 1.8 || Wf - Wr < 1.1) return null;
          let vStep = null;
          for (let v = iv0 + 2.4; v <= iv1 - 1.8; v += 0.25) {
            const s = spanAtV(t, inner, v, iu0, iu1);
            if (s && s[1] - s[0] < Wf - 0.8) {
              vStep = v;
              break;
            }
          }
          if (vStep === null || vStep - iv0 < 4.2 || iv1 - vStep < 2) return null;
          const leftGap = Math.abs(rearSpan[0] - frontSpan[0]);
          const rightGap = Math.abs(frontSpan[1] - rearSpan[1]);
          const side = leftGap <= rightGap ? "left" : "right";
          return { side, vStep, uRange: rearSpan, widthM: Wr, depthM: iv1 - vStep, frontSpan, frontWidthM: Wf };
        }
        function detectArchetype(floors, W, D, outrigger) {
          if (floors === 1) return "bungalow";
          if (outrigger) return "victorian-outrigger";
          if (W >= 7.4) return "double-fronted";
          if (W >= 4.8) return "suburban-semi";
          return "narrow-terrace";
        }
        function pickHallSide(archetype, outrigger, edgesUV) {
          if (archetype === "victorian-outrigger" && outrigger) return outrigger.side;
          const leftEdges = edgesUV.filter((e) => e.inward[0] > 0.6);
          const rightEdges = edgesUV.filter((e) => e.inward[0] < -0.6);
          const partyLeft = leftEdges.some((e) => e.party);
          const partyRight = rightEdges.some((e) => e.party);
          const blindLeft = leftEdges.some((e) => e.blind);
          const blindRight = rightEdges.some((e) => e.blind);
          if (partyLeft && !partyRight) return blindRight ? "left" : "right";
          if (partyRight && !partyLeft) return blindLeft ? "right" : "left";
          return "left";
        }
        function computeStair(storeyHeightM, widthM, D, iv0, iv1, opts = {}) {
          const risers = Math.max(10, Math.min(20, Math.ceil(storeyHeightM / HOUSE_RULES.targetRiserM)));
          const treads = risers - 1;
          const desiredRun = treads * HOUSE_RULES.targetGoingM;
          const maxRun = opts.maxRunM || Math.max(1.8, D - 2.1);
          const runM = Math.min(desiredRun, maxRun);
          const riserM = storeyHeightM / risers;
          const goingM = runM / treads;
          let v0;
          if (opts.v0 !== void 0) v0 = opts.v0;
          else if (D >= 9) v0 = iv0 + Math.min(2.6, Math.max(1.8, (D - runM) * 0.34));
          else if (D >= 6) v0 = iv0 + Math.max(1.15, Math.min(2, (D - runM) * 0.3));
          else v0 = iv0 + Math.max(0.95, (D - runM) / 2);
          const v1 = Math.min(iv1 - 0.95, v0 + runM);
          v0 = Math.max(iv0 + 0.85, v1 - runM);
          return { widthM, risers, treads, riserM, goingM, runM: v1 - v0, v0, v1 };
        }
        function makeXMapper(iu0, iu1, hallSide) {
          const W = iu1 - iu0;
          const toU = (x) => hallSide === "left" ? iu0 + x : iu1 - x;
          const pad = 1;
          return {
            W,
            toU,
            // Pad outer boundaries (x0 <= 0 or x1 >= W) by 1 m so bay windows / skews clip cleanly inside `inner`.
            uRange(x0, x1) {
              const a = x0 <= 1e-6 ? -pad : x0;
              const b = x1 >= W - 1e-6 ? W + pad : x1;
              const u0 = toU(a), u1 = toU(b);
              return u0 <= u1 ? [u0, u1] : [u1, u0];
            },
            exactURange(x0, x1) {
              const u0 = toU(x0), u1 = toU(x1);
              return u0 <= u1 ? [u0, u1] : [u1, u0];
            }
          };
        }
        function padVRange(v0, v1, iv0, iv1) {
          const pad = 1;
          return [v0 <= iv0 + 1e-6 ? iv0 - pad : v0, v1 >= iv1 - 1e-6 ? iv1 + pad : v1];
        }
        function buildArchetypePlan({ archetype, floors, W, D, iu0, iu1, iv0, iv1, hallSide, outrigger, storeyHeightM }) {
          const g = base()._geometry;
          const X = makeXMapper(iu0, iu1, hallSide);
          const vPad = (a, b) => padVRange(a, b, iv0, iv1);
          const boxX = (x0, x1, v0, v1) => [...X.uRange(x0, x1), ...vPad(v0, v1)];
          const boxU = (u0, u1, v0, v1) => [
            u0 <= iu0 + 1e-6 ? iu0 - 1 : u0,
            u1 >= iu1 - 1e-6 ? iu1 + 1 : u1,
            ...vPad(v0, v1)
          ];
          if (archetype === "bungalow") {
            if (W >= 6.5) {
              const hallW3 = Math.min(1.8, Math.max(1.3, W * 0.2));
              const uH0 = iu0 + (W - hallW3) / 2, uH1 = uH0 + hallW3;
              const vBath = D >= 5.6 ? iv1 - Math.min(2.4, D * 0.3) : iv1 - Math.min(2, D * 0.38);
              const vMid2 = iv0 + D * 0.5;
              const groundSpecs3 = [
                { kind: "hall", boxes: [boxU(uH0, uH1, iv0, vBath)] },
                { kind: "bathroom", boxes: [boxU(uH0, uH1, vBath, iv1)] }
              ];
              if (D >= 5.6) {
                groundSpecs3.push(
                  { kind: "living", boxes: [boxU(iu0, uH0, iv0, vMid2)] },
                  { kind: "kitchen", boxes: [boxU(iu0, uH0, vMid2, iv1)] },
                  { kind: "bedroom", boxes: [boxU(uH1, iu1, iv0, vMid2)] },
                  { kind: "bedroom", boxes: [boxU(uH1, iu1, vMid2, iv1)] }
                );
              } else {
                groundSpecs3.push(
                  { kind: "living", boxes: [boxU(iu0, uH0, iv0, iv1)] },
                  { kind: "bedroom", boxes: [boxU(uH1, iu1, iv0, iv1)] }
                );
              }
              return { stair: null, groundSpecs: groundSpecs3, upperSpecs: null, groundDoor: [(uH0 + uH1) / 2, iv0 + 0.5], upperDoor: null };
            }
            const hallW2 = Math.min(1.4, Math.max(1.05, W * 0.26));
            if (D >= 6) {
              const vMid2 = iv0 + D * 0.48;
              const vHallEnd = Math.min(iv1 - 2.2, vMid2 + 1.15);
              const splitX = Math.max(hallW2 + 0.4, Math.min(W - 2.4, W * 0.44));
              const groundSpecs3 = [
                { kind: "hall", boxes: [boxX(0, hallW2, iv0, vHallEnd)] },
                { kind: "living", boxes: [boxX(hallW2, W, iv0, vMid2)] },
                { kind: "kitchen", boxes: [boxX(0, splitX, vHallEnd, iv1)] },
                { kind: "bedroom", boxes: [boxX(splitX, W, vHallEnd, iv1), boxX(hallW2, W, vMid2, vHallEnd)] }
              ];
              if (D >= 8.2 && splitX >= 1.6) {
                const vBath0 = vMid2;
                const vBath1 = Math.min(iv1 - 2.4, vMid2 + 2);
                groundSpecs3.length = 0;
                groundSpecs3.push(
                  { kind: "hall", boxes: [boxX(0, hallW2, iv0, vBath1 + 0.9)] },
                  { kind: "living", boxes: [boxX(hallW2, W, iv0, vBath0)] },
                  { kind: "bathroom", boxes: [boxX(hallW2, W, vBath0, vBath1)] },
                  { kind: "kitchen", boxes: [boxX(0, Math.max(hallW2 + 0.5, W * 0.46), vBath1 + 0.9, iv1)] },
                  { kind: "bedroom", boxes: [boxX(Math.max(hallW2 + 0.5, W * 0.46), W, vBath1 + 0.9, iv1), boxX(hallW2, W, vBath1, vBath1 + 0.9)] }
                );
              }
              return { stair: null, groundSpecs: groundSpecs3, upperSpecs: null, groundDoor: [X.toU(hallW2 / 2), iv0 + 0.5], upperDoor: null };
            }
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW2, iv0, iv1)] },
              { kind: "living", boxes: [boxX(hallW2, W, iv0, iv0 + D * 0.52)] },
              { kind: "bedroom", boxes: [boxX(hallW2, W, iv0 + D * 0.52, iv1)] }
            ];
            return { stair: null, groundSpecs: groundSpecs2, upperSpecs: null, groundDoor: [X.toU(hallW2 / 2), iv0 + 0.5], upperDoor: null };
          }
          if (archetype === "victorian-outrigger" && outrigger) {
            const Wf = Math.max(W, outrigger.frontWidthM);
            const Wout = Math.min(Wf - 1, outrigger.widthM);
            const mainD = outrigger.vStep - iv0;
            const hallW2 = Math.min(1.25, Math.max(0.95, Wout * 0.36));
            const stairW2 = Math.min(HOUSE_RULES.narrowStairWidthM, hallW2 - 0.08);
            const maxStairRun = Math.max(2, mainD - 2.3);
            const vStair0 = iv0 + Math.min(2.7, Math.max(1.2, (mainD - Math.min(2.9, maxStairRun)) * 0.42));
            const st2 = computeStair(storeyHeightM, stairW2, mainD, iv0, outrigger.vStep, { maxRunM: maxStairRun, v0: vStair0 });
            const stairU2 = X.exactURange(0, stairW2);
            const stair2 = { ...st2, u0: stairU2[0], u1: stairU2[1], uMid: (stairU2[0] + stairU2[1]) / 2 };
            const vMid2 = iv0 + mainD * 0.52;
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW2, iv0, outrigger.vStep)] },
              { kind: "living", boxes: [boxX(hallW2, Wf, iv0, vMid2)] },
              { kind: "living", boxes: [boxX(hallW2, Wf, vMid2, outrigger.vStep)] },
              { kind: "kitchen", boxes: [boxX(0, Wf, outrigger.vStep, iv1)] }
              // clipped to outrigger by `inner`
            ];
            const landCorrW = Math.min(1.05, Math.max(0.9, (Wf - hallW2) * 0.28));
            const upperSpecs2 = [];
            if (stair2.v0 - iv0 >= 2.3 && Wf - (hallW2 + landCorrW) >= 2.2) {
              upperSpecs2.push(
                { kind: "bedroom", boxes: [boxX(0, Wf, iv0, stair2.v0)] },
                { kind: "hall", boxes: [boxX(0, hallW2, stair2.v1, outrigger.vStep), boxX(hallW2, hallW2 + landCorrW, stair2.v0, outrigger.vStep)] },
                { kind: "bedroom", boxes: [boxX(hallW2 + landCorrW, Wf, stair2.v0, outrigger.vStep)] }
              );
            } else {
              const vBedSplit = Math.max(stair2.v0 + 0.8, Math.min(stair2.v1 + 0.2, iv0 + mainD * 0.5));
              upperSpecs2.push(
                { kind: "bedroom", boxes: [boxX(hallW2, Wf, iv0, vBedSplit), ...stair2.v0 - iv0 >= 1.5 ? [boxX(0, hallW2, iv0, stair2.v0)] : []] },
                { kind: "hall", boxes: [
                  ...stair2.v0 - iv0 < 1.5 ? [boxX(0, hallW2, iv0, stair2.v0)] : [],
                  boxX(0, hallW2, stair2.v1, outrigger.vStep),
                  boxX(hallW2, hallW2 + landCorrW, Math.max(stair2.v0, vBedSplit - 1), outrigger.vStep)
                ] },
                { kind: "bedroom", boxes: [boxX(hallW2 + landCorrW, Wf, vBedSplit, outrigger.vStep)] }
              );
            }
            if (outrigger.depthM >= 4.8 && Wout >= 2.4) {
              const vOutMid = outrigger.vStep + Math.min(2.4, outrigger.depthM * 0.44);
              const passW = 0.95;
              upperSpecs2[1].boxes.push(boxX(0, passW, outrigger.vStep, vOutMid));
              upperSpecs2.push(
                { kind: "bathroom", boxes: [boxX(passW, Wf, outrigger.vStep, vOutMid)] },
                { kind: "bedroom", boxes: [boxX(0, Wf, vOutMid, iv1)] }
              );
            } else {
              upperSpecs2.push({ kind: "bathroom", boxes: [boxX(0, Wf, outrigger.vStep, iv1)] });
            }
            return {
              stair: stair2,
              groundSpecs: groundSpecs2,
              upperSpecs: upperSpecs2,
              groundDoor: [X.toU(hallW2 / 2), iv0 + 0.45],
              upperDoor: [X.toU(hallW2 / 2), Math.min(outrigger.vStep - 0.35, stair2.v1 + 0.35)]
            };
          }
          if (archetype === "double-fronted") {
            const hallW2 = Math.min(2.2, Math.max(1.85, W * 0.22));
            const uH0 = iu0 + (W - hallW2) / 2, uH1 = uH0 + hallW2;
            const stairW2 = HOUSE_RULES.stairWidthM;
            if (D >= 5.6) {
              const vStair0 = iv0 + Math.min(1.6, Math.max(1.15, (D - 3) * 0.22));
              const maxRun = Math.max(2.2, D - 3.4);
              const st3 = computeStair(storeyHeightM, stairW2, D, iv0, iv1, { maxRunM: maxRun, v0: vStair0 });
              const stair3 = { ...st3, u0: uH0, u1: uH0 + stairW2, uMid: uH0 + stairW2 / 2 };
              const vSplit = iv0 + D * 0.5;
              const vBath0 = Math.max(stair3.v1 + 1.05, Math.min(iv1 - 1.8, iv1 - Math.min(2.5, D * 0.28)));
              const hasRearService = iv1 - vBath0 >= 1.5;
              const groundSpecs3 = [
                { kind: "hall", boxes: [boxU(uH0, uH1, iv0, hasRearService ? vBath0 : iv1)] },
                { kind: "living", boxes: [boxU(iu0, uH0, iv0, vSplit)] },
                { kind: "living", boxes: [boxU(iu0, uH0, vSplit, iv1)] },
                { kind: "living", boxes: [boxU(uH1, iu1, iv0, vSplit)] },
                { kind: "kitchen", boxes: [boxU(uH1, iu1, vSplit, iv1)] },
                ...hasRearService ? [{ kind: "wc", boxes: [boxU(uH0, uH1, vBath0, iv1)] }] : []
              ];
              const upperSpecs3 = [
                { kind: "hall", boxes: [
                  boxU(uH0, uH1, iv0, stair3.v0),
                  boxU(uH0 + stairW2, uH1, stair3.v0, hasRearService ? vBath0 : iv1),
                  boxU(uH0, uH0 + stairW2, stair3.v1, hasRearService ? vBath0 : iv1)
                ] },
                { kind: "bedroom", boxes: [boxU(iu0, uH0, iv0, vSplit)] },
                { kind: "bedroom", boxes: [boxU(iu0, uH0, vSplit, iv1)] },
                { kind: "bedroom", boxes: [boxU(uH1, iu1, iv0, vSplit)] },
                { kind: "bedroom", boxes: [boxU(uH1, iu1, vSplit, iv1)] },
                ...hasRearService ? [{ kind: "bathroom", boxes: [boxU(uH0, uH1, vBath0, iv1)] }] : []
              ];
              return {
                stair: stair3,
                groundSpecs: groundSpecs3,
                upperSpecs: upperSpecs3,
                groundDoor: [(uH0 + uH1) / 2, iv0 + 0.45],
                upperDoor: [uH0 + stairW2 + (hallW2 - stairW2) / 2, Math.min(vBath0 - 0.3, stair3.v1 + 0.35)]
              };
            }
            const st2 = computeStair(storeyHeightM, stairW2, D, iv0, iv1, { maxRunM: Math.max(1.8, D - 1.9), v0: iv0 + 0.95 });
            const stair2 = { ...st2, u0: uH0, u1: uH0 + stairW2, uMid: uH0 + stairW2 / 2 };
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxU(uH0, uH1, iv0, iv1)] },
              { kind: "living", boxes: [boxU(iu0, uH0, iv0, iv1)] },
              { kind: "kitchen", boxes: [boxU(uH1, iu1, iv0, iv1)] }
            ];
            const upperSpecs2 = [
              { kind: "hall", boxes: [
                boxU(uH0, uH1, iv0, stair2.v0),
                boxU(uH0 + stairW2, uH1, stair2.v0, iv1),
                boxU(uH0, uH0 + stairW2, stair2.v1, iv1)
              ] },
              { kind: "bedroom", boxes: [boxU(iu0, uH0, iv0, iv1)] },
              { kind: "bedroom", boxes: [boxU(uH1, iu1, iv0, iv1)] }
            ];
            return {
              stair: stair2,
              groundSpecs: groundSpecs2,
              upperSpecs: upperSpecs2,
              groundDoor: [(uH0 + uH1) / 2, iv0 + 0.45],
              upperDoor: [uH0 + stairW2 + (hallW2 - stairW2) / 2, Math.min(iv1 - 0.3, stair2.v1 + 0.3)]
            };
          }
          if (archetype === "suburban-semi") {
            const hallW2 = Math.min(2.4, Math.max(1.85, W * 0.34));
            const stairW2 = HOUSE_RULES.stairWidthM;
            if (D >= 5.6) {
              const st3 = computeStair(storeyHeightM, stairW2, D, iv0, iv1);
              const stairU3 = X.exactURange(0, stairW2);
              const stair3 = { ...st3, u0: stairU3[0], u1: stairU3[1], uMid: (stairU3[0] + stairU3[1]) / 2 };
              const vKitchen0 = Math.max(stair3.v1 + 0.95, Math.min(iv1 - 2.3, iv1 - Math.min(4.2, D * 0.36)));
              const vFront = Math.min(vKitchen0 - 1.15, iv0 + Math.min(4.8, Math.max(2.9, D * 0.44)));
              const groundSpecs3 = [
                { kind: "hall", boxes: [boxX(0, hallW2, iv0, vKitchen0)] },
                { kind: "kitchen", boxes: [boxX(0, hallW2, vKitchen0, iv1)] },
                { kind: "living", boxes: [boxX(hallW2, W, iv0, vFront)] },
                { kind: "living", boxes: [boxX(hallW2, W, vFront, iv1)] }
              ];
              const hasBoxBed = hallW2 >= 1.85 && stair3.v0 - iv0 >= 2.05;
              const vBath0 = Math.max(stair3.v1 + 1.05, Math.min(iv1 - 2, iv1 - Math.min(3.4, D * 0.31)));
              const vBedSplit = Math.min(vBath0 - 1.15, Math.max(stair3.v0 + 1.15, iv0 + D * 0.46));
              const upperSpecs3 = [];
              if (hasBoxBed) {
                upperSpecs3.push(
                  { kind: "bedroom", boxes: [boxX(0, hallW2, iv0, stair3.v0)] },
                  { kind: "hall", boxes: [boxX(stairW2, hallW2, stair3.v0, vBath0), boxX(0, stairW2, stair3.v1, vBath0)] }
                );
              } else {
                upperSpecs3.push(
                  { kind: "hall", boxes: [boxX(0, hallW2, iv0, stair3.v0), boxX(stairW2, hallW2, stair3.v0, vBath0), boxX(0, stairW2, stair3.v1, vBath0)] }
                );
              }
              upperSpecs3.push(
                { kind: "bathroom", boxes: [boxX(0, hallW2, vBath0, iv1)] },
                { kind: "bedroom", boxes: [boxX(hallW2, W, iv0, vBedSplit)] },
                { kind: "bedroom", boxes: [boxX(hallW2, W, vBedSplit, iv1)] }
              );
              return {
                stair: stair3,
                groundSpecs: groundSpecs3,
                upperSpecs: upperSpecs3,
                groundDoor: [X.toU(hallW2 / 2), iv0 + 0.45],
                upperDoor: [X.toU((stairW2 + hallW2) / 2), Math.min(vBath0 - 0.3, stair3.v1 + 0.3)]
              };
            }
            const st2 = computeStair(storeyHeightM, stairW2, D, iv0, iv1, { maxRunM: Math.max(1.8, D - 1.9), v0: iv0 + 0.95 });
            const stairU2 = X.exactURange(0, stairW2);
            const stair2 = { ...st2, u0: stairU2[0], u1: stairU2[1], uMid: (stairU2[0] + stairU2[1]) / 2 };
            const splitX = hallW2 + (W - hallW2) * 0.55;
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW2, iv0, iv1)] },
              { kind: "living", boxes: [boxX(hallW2, splitX, iv0, iv1)] },
              { kind: "kitchen", boxes: [boxX(splitX, W, iv0, iv1)] }
            ];
            const upperSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW2, iv0, stair2.v0), boxX(stairW2, hallW2, stair2.v0, iv1), boxX(0, stairW2, stair2.v1, iv1)] },
              { kind: "bedroom", boxes: [boxX(hallW2, W, iv0, iv0 + D * 0.52)] },
              { kind: "bedroom", boxes: [boxX(hallW2, W, iv0 + D * 0.52, iv1)] }
            ];
            return {
              stair: stair2,
              groundSpecs: groundSpecs2,
              upperSpecs: upperSpecs2,
              groundDoor: [X.toU(hallW2 / 2), iv0 + 0.45],
              upperDoor: [X.toU((stairW2 + hallW2) / 2), Math.min(iv1 - 0.3, stair2.v1 + 0.3)]
            };
          }
          const hallW = Math.min(1.15, Math.max(0.95, W * 0.27));
          const stairW = Math.min(HOUSE_RULES.narrowStairWidthM, hallW - 0.08);
          if (D >= 7.8) {
            const maxRun = Math.min(3.15, Math.max(2.2, D - 5.5));
            const vStair0 = iv0 + Math.min(3.4, Math.max(2.5, (D - maxRun - 1) * 0.48));
            const st2 = computeStair(storeyHeightM, stairW, D, iv0, iv1, { maxRunM: maxRun, v0: vStair0 });
            const stairU2 = X.exactURange(0, stairW);
            const stair2 = { ...st2, u0: stairU2[0], u1: stairU2[1], uMid: (stairU2[0] + stairU2[1]) / 2 };
            const vKitchen0 = Math.min(iv1 - 2.6, Math.max(stair2.v1 + 0.2, iv0 + D * 0.55));
            const vLandEnd = Math.min(iv1 - 2.4, stair2.v1 + 1.05);
            const landX1 = Math.min(W - 1.25, stairW + 0.95);
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW, iv0, vKitchen0)] },
              { kind: "living", boxes: [boxX(hallW, W, iv0, vKitchen0)] },
              { kind: "kitchen", boxes: [boxX(0, W, vKitchen0, iv1)] }
            ];
            const upperSpecs2 = [
              { kind: "bedroom", boxes: [boxX(0, W, iv0, stair2.v0)] },
              { kind: "hall", boxes: [boxX(stairW, landX1, stair2.v0, vLandEnd), boxX(0, stairW, stair2.v1, vLandEnd)] },
              { kind: "bathroom", boxes: [boxX(landX1, W, stair2.v0, vLandEnd)] },
              { kind: "bedroom", boxes: [boxX(0, W, vLandEnd, iv1)] }
            ];
            return {
              stair: stair2,
              groundSpecs: groundSpecs2,
              upperSpecs: upperSpecs2,
              groundDoor: [X.toU(hallW / 2), iv0 + 0.45],
              upperDoor: [X.toU((stairW + landX1) / 2), Math.min(vLandEnd - 0.25, stair2.v1 + 0.35)]
            };
          }
          if (D >= 5.6) {
            const maxRun = Math.min(2.7, Math.max(2, D - 2.4));
            const vStair0 = iv0 + Math.max(1, Math.min(1.6, (D - maxRun) * 0.28));
            const st2 = computeStair(storeyHeightM, stairW, D, iv0, iv1, { maxRunM: maxRun, v0: vStair0 });
            const stairU2 = X.exactURange(0, stairW);
            const stair2 = { ...st2, u0: stairU2[0], u1: stairU2[1], uMid: (stairU2[0] + stairU2[1]) / 2 };
            const vSplit = Math.max(stair2.v1, iv0 + D * 0.52);
            const vLandEnd = Math.min(iv1 - 1.7, stair2.v1 + 0.95);
            const bathW = Math.min(W - 2, Math.max(1.35, W * 0.4));
            const landX1 = Math.min(W - 1.8, Math.max(hallW, stairW + 0.9));
            const groundSpecs2 = [
              { kind: "hall", boxes: [boxX(0, hallW, iv0, vSplit)] },
              { kind: "living", boxes: [boxX(hallW, W, iv0, vSplit)] },
              { kind: "kitchen", boxes: [boxX(0, W, vSplit, iv1)] }
            ];
            const upperSpecs2 = [
              { kind: "bedroom", boxes: [boxX(hallW, W, iv0, stair2.v1 - 0.4), ...stair2.v0 - iv0 >= 1.2 ? [boxX(0, hallW, iv0, stair2.v0)] : []] },
              { kind: "hall", boxes: [
                ...stair2.v0 - iv0 < 1.2 ? [boxX(0, hallW, iv0, stair2.v0)] : [],
                boxX(0, landX1, stair2.v1, vLandEnd),
                boxX(hallW, landX1, Math.max(stair2.v0, stair2.v1 - 0.9), stair2.v1)
              ] },
              { kind: "bathroom", boxes: [boxX(0, bathW, vLandEnd, iv1)] },
              { kind: "bedroom", boxes: [boxX(bathW, W, vLandEnd, iv1), boxX(landX1, W, stair2.v1 - 0.4, vLandEnd)] }
            ];
            return {
              stair: stair2,
              groundSpecs: groundSpecs2,
              upperSpecs: upperSpecs2,
              groundDoor: [X.toU(hallW / 2), iv0 + 0.45],
              upperDoor: [X.toU(stairW / 2), Math.min(vLandEnd - 0.25, stair2.v1 + 0.3)]
            };
          }
          const st = computeStair(storeyHeightM, stairW, D, iv0, iv1, { maxRunM: Math.max(1.8, D - 1.8), v0: iv0 + 0.9 });
          const stairU = X.exactURange(0, stairW);
          const stair = { ...st, u0: stairU[0], u1: stairU[1], uMid: (stairU[0] + stairU[1]) / 2 };
          const vMid = iv0 + D * 0.52;
          const groundSpecs = [
            { kind: "hall", boxes: [boxX(0, hallW, iv0, iv1)] },
            { kind: "living", boxes: [boxX(hallW, W, iv0, vMid)] },
            { kind: "kitchen", boxes: [boxX(hallW, W, vMid, iv1)] }
          ];
          const upperSpecs = [
            { kind: "hall", boxes: [boxX(0, hallW, iv0, stair.v0), boxX(0, hallW, stair.v1, iv1)] },
            { kind: "bedroom", boxes: [boxX(hallW, W, iv0, iv1)] }
          ];
          return {
            stair,
            groundSpecs,
            upperSpecs,
            groundDoor: [X.toU(hallW / 2), iv0 + 0.45],
            upperDoor: [X.toU(hallW / 2), Math.min(iv1 - 0.3, stair.v1 + 0.3)]
          };
        }
        function materializeTiles(t, floorPoly, specs, rooms) {
          const g = base()._geometry;
          const sense = rooms._sense;
          const nodes = [];
          let claimed = null;
          for (const spec of specs) {
            const boxFeatures = spec.boxes.map(([u0, u1, v0, v1]) => g.rect(t, u0, u1, v0, v1)).filter(Boolean);
            if (!boxFeatures.length) continue;
            let region = g.intersectOrNull(t, floorPoly, g.unionAll(t, boxFeatures));
            if (region && claimed) region = g.differenceOrNull(t, region, claimed);
            if (!region || g.polygonsArea(region) < 0.2) continue;
            const clean = sense.mainPart(t, region);
            if (!clean || g.polygonsArea(clean) < 0.2) continue;
            nodes.push({ kind: spec.kind, polygon: clean });
            claimed = claimed ? g.unionAll(t, [claimed, clean]) : clean;
          }
          const leftover = claimed ? g.differenceOrNull(t, floorPoly, claimed) : null;
          if (leftover && g.polygonsArea(leftover) >= 0.08) {
            for (const rings of g.polygonsOf(leftover)) {
              const piece = t.polygon(rings);
              if (g.polygonsArea(piece) < 0.08) continue;
              let best = null;
              for (const node of nodes) {
                const shared = sense.sharedLength(piece, node.polygon);
                if (shared >= 0.2 && (!best || shared > best.shared)) best = { node, shared };
              }
              if (best) {
                const merged = g.unionAll(t, [best.node.polygon, piece]);
                if (merged && g.polygonsOf(merged).length === 1) best.node.polygon = merged;
              }
            }
          }
          for (let i = nodes.length - 1; i >= 0; i--) {
            if (nodes[i].kind === "hall" || g.polygonsArea(nodes[i].polygon) >= 1 || nodes.length <= 1) continue;
            let best = null;
            for (const other of nodes) {
              if (other === nodes[i]) continue;
              const shared = sense.sharedLength(nodes[i].polygon, other.polygon);
              if (shared >= 0.3 && (!best || shared > best.shared)) best = { node: other, shared };
            }
            if (best) {
              const merged = g.unionAll(t, [best.node.polygon, nodes[i].polygon]);
              if (merged) {
                best.node.polygon = merged;
                nodes.splice(i, 1);
              }
            }
          }
          return nodes;
        }
        function stairEnclosures(t, stair, inner, nodes, rooms) {
          const g = base()._geometry;
          const sense = rooms._sense;
          const P = HOUSE_RULES.partitionM;
          const walls = [], railings = [];
          const hallNodes = nodes.filter((n) => n.kind === "hall");
          const roomNodes = nodes.filter((n) => n.kind !== "hall");
          const inList = (list, pt) => list.some((n) => sense.inside(n.polygon, pt));
          const sides = [
            { a: [stair.u0, stair.v0], b: [stair.u0, stair.v1], out: [-1, 0], mid: [stair.u0, (stair.v0 + stair.v1) / 2] },
            { a: [stair.u1, stair.v0], b: [stair.u1, stair.v1], out: [1, 0], mid: [stair.u1, (stair.v0 + stair.v1) / 2] },
            { a: [stair.u0, stair.v0], b: [stair.u1, stair.v0], out: [0, -1], mid: [(stair.u0 + stair.u1) / 2, stair.v0] }
          ];
          for (const side of sides) {
            const probe = g.add(side.mid, side.out, 0.25);
            if (inList(hallNodes, probe)) {
              railings.push({ a: side.a, b: side.b, heightM: HOUSE_RULES.railingHeightM });
            } else if (inList(roomNodes, probe)) {
              const w = g.intersectOrNull(t, inner, g.strip(t, side.a, side.b, P));
              if (w && g.polygonsArea(w) > 5e-3) walls.push(w);
            }
          }
          return { walls, railings };
        }
        function clampOpening(spec, wallHeightM) {
          const sillM = Math.max(0, Math.min(spec.sillM, Math.max(0, wallHeightM - 0.45)));
          const heightM = Math.max(0.35, Math.min(spec.heightM, wallHeightM - sillM - 0.02));
          return { sillM: Math.round(sillM * 1e3) / 1e3, heightM: Math.round(heightM * 1e3) / 1e3 };
        }
        function glazeHouseStorey(t, out, env, rooms) {
          const g = base()._geometry;
          const sense = rooms._sense;
          const { facades, wallM, wallHeightM, isGround } = env;
          const openFacades = facades.filter((f) => !f.party && !f.blind);
          const cutFor = (opening) => out.cuts.push(g.strip(t, opening.a, opening.b, opening.depthM + 0.06));
          const placedOn = /* @__PURE__ */ new Map();
          const isFree = (fIdx, s0, s1) => !(placedOn.get(fIdx) || []).some(([a, b]) => s0 < b + 0.15 && s1 > a - 0.15);
          const record = (fIdx, s0, s1) => {
            if (!placedOn.has(fIdx)) placedOn.set(fIdx, []);
            placedOn.get(fIdx).push([s0, s1]);
          };
          const placeWindow = (facade, s0, s1, widthM, rawSpec, roomKind, kind = "window") => {
            const span = s1 - s0;
            const w = Math.min(widthM, Math.max(0.55, span - 0.3));
            const mid = (s0 + s1) / 2;
            const a0 = mid - w / 2, b0 = mid + w / 2;
            if (!isFree(facade.index, a0, b0)) return false;
            const spec = clampOpening(rawSpec, wallHeightM);
            const line = (s) => g.add(g.add(facade.a, facade.d, s), facade.inward, wallM / 2);
            const opening = { kind, a: line(a0), b: line(b0), depthM: wallM, sillM: spec.sillM, heightM: spec.heightM, room: roomKind };
            out.openings.push(opening);
            cutFor(opening);
            record(facade.index, a0, b0);
            return true;
          };
          if (isGround) {
            const hall = out.rooms.find((r) => r.kind === "hall") || out.rooms[0];
            const frontFacades = openFacades.slice().sort((a, b) => (b.isFront ? 1 : 0) - (a.isFront ? 1 : 0) || b.inward[1] - a.inward[1]);
            let placed = false;
            for (const f of frontFacades) {
              const run = hall ? rooms.facadeRun(t, hall.polygon, f, wallM) : null;
              if (!run) continue;
              for (const [s0, s1] of rooms.freeRuns(f, run, 0.72)) {
                const w = Math.min(HOUSE_RULES.frontDoorWidthM, Math.max(0.76, s1 - s0 - 0.08));
                const mid = (s0 + s1) / 2;
                const a0 = mid - w / 2, b0 = mid + w / 2;
                const line = (s) => g.add(g.add(f.a, f.d, s), f.inward, wallM / 2);
                const p = line(a0), q = line(b0);
                const h = Math.min(HOUSE_RULES.frontDoorHeightM, wallHeightM - 0.05);
                const door = {
                  kind: "door",
                  a: p,
                  b: q,
                  depthM: wallM,
                  sillM: 0,
                  heightM: Math.round(h * 1e3) / 1e3,
                  hinge: q,
                  openTip: g.add(q, f.inward, w),
                  room: "entrance"
                };
                out.openings.push(door);
                cutFor(door);
                record(f.index, a0, b0);
                placed = true;
                break;
              }
              if (placed) break;
            }
            if (!placed && frontFacades.length) {
              const f = frontFacades[0];
              const runs = rooms.freeRuns(f, [0, f.lengthM], 0.95);
              if (runs.length) {
                const [s0, s1] = runs[0], mid = (s0 + s1) / 2, w = HOUSE_RULES.frontDoorWidthM;
                const line = (s) => g.add(g.add(f.a, f.d, s), f.inward, wallM / 2);
                const p = line(mid - w / 2), q = line(mid + w / 2);
                const h = Math.min(HOUSE_RULES.frontDoorHeightM, wallHeightM - 0.05);
                const door = {
                  kind: "door",
                  a: p,
                  b: q,
                  depthM: wallM,
                  sillM: 0,
                  heightM: Math.round(h * 1e3) / 1e3,
                  hinge: q,
                  openTip: g.add(q, f.inward, w),
                  room: "entrance"
                };
                out.openings.push(door);
                cutFor(door);
                record(f.index, mid - w / 2, mid + w / 2);
              }
            }
          }
          for (const room of out.rooms) {
            if (room.kind === "hall" && isGround) continue;
            const touching = [];
            for (const f of openFacades) {
              const run = rooms.facadeRun(t, room.polygon, f, wallM);
              if (!run) continue;
              for (const piece of rooms.freeRuns(f, run, 0.7)) {
                const primary = Math.abs(f.inward[1]) >= 0.5;
                const isRear = f.inward[1] < -0.5;
                touching.push({ f, s0: piece[0], s1: piece[1], len: piece[1] - piece[0], primary, isRear });
              }
            }
            if (!touching.length) continue;
            touching.sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0) || b.len - a.len);
            if (room.kind === "living") {
              let done = 0;
              for (const item of touching) {
                if (done >= 2) break;
                if (!item.primary && done >= 1 && item.len < 2.2) continue;
                if (isGround && item.isRear && item.len >= 1.9) {
                  if (placeWindow(item.f, item.s0, item.s1, HOUSE_RULES.gardenDoorWidthM, { sillM: 0, heightM: HOUSE_RULES.gardenDoorHeightM }, "living", "glazedDoor")) done++;
                } else if (item.len >= 4.6) {
                  const mid = (item.s0 + item.s1) / 2;
                  const a = placeWindow(item.f, item.s0 + 0.1, mid - 0.1, 1.5, { sillM: 0.8, heightM: 1.45 }, "living");
                  const b = placeWindow(item.f, mid + 0.1, item.s1 - 0.1, 1.5, { sillM: 0.8, heightM: 1.45 }, "living");
                  if (a || b) done++;
                } else if (placeWindow(item.f, item.s0, item.s1, item.primary ? 2.1 : 1.4, { sillM: 0.8, heightM: 1.45 }, "living")) {
                  done++;
                }
              }
            } else if (room.kind === "kitchen") {
              let done = 0;
              for (const item of touching) {
                if (done >= 2) break;
                if (isGround && item.isRear && item.len >= 2.8) {
                  const mid = item.s0 + item.len * 0.56;
                  const a = placeWindow(item.f, item.s0 + 0.1, mid - 0.1, 1.35, { sillM: 1, heightM: 1.2 }, "kitchen");
                  const b = placeWindow(item.f, mid + 0.1, item.s1 - 0.1, 0.9, { sillM: 0, heightM: HOUSE_RULES.frontDoorHeightM }, "kitchen", "glazedDoor");
                  if (a || b) done++;
                } else if (placeWindow(item.f, item.s0, item.s1, 1.45, { sillM: 1, heightM: 1.2 }, "kitchen")) {
                  done++;
                }
              }
            } else if (room.kind === "bedroom") {
              let done = 0;
              for (const item of touching) {
                if (done >= 2) break;
                if (!item.primary && done >= 1) continue;
                if (item.primary && item.len >= 4.4) {
                  const mid = (item.s0 + item.s1) / 2;
                  const a = placeWindow(item.f, item.s0 + 0.1, mid - 0.1, 1.35, { sillM: 0.85, heightM: 1.35 }, "bedroom");
                  const b = placeWindow(item.f, mid + 0.1, item.s1 - 0.1, 1.35, { sillM: 0.85, heightM: 1.35 }, "bedroom");
                  if (a || b) done++;
                } else if (placeWindow(item.f, item.s0, item.s1, 1.55, { sillM: 0.85, heightM: 1.35 }, "bedroom")) {
                  done++;
                }
              }
            } else if (room.kind === "bathroom" || room.kind === "wc") {
              const item = touching[0];
              placeWindow(item.f, item.s0, item.s1, 0.8, { sillM: 1.45, heightM: 0.75 }, room.kind);
            } else if (room.kind === "hall" && !isGround) {
              const item = touching.find((x) => x.len >= 0.9);
              if (item) placeWindow(item.f, item.s0, item.s1, 1, { sillM: 0.95, heightM: 1.25 }, "hall");
            }
          }
        }
        function planHouseFloorPlans(input, options = {}) {
          const api2 = base();
          const g = api2._geometry;
          const t = g.T(options);
          if (!t) throw new Error("default-floor-plan-house: turf is not available");
          const rooms = options && options.rooms || roomsApi();
          const rules = api2.rulesFor(options);
          const emitRooms = options.emitRooms === true;
          const warnings = [];
          const summary = {
            scheme: "house",
            archetype: null,
            cores: 0,
            apartmentsPerFloor: 0,
            dwellings: 0,
            apartmentAreasM2: [],
            lift: false,
            highRise: false,
            coreM: null,
            frontBasis: null,
            frontEdge: null,
            region: rules.region,
            groundFloorUse: "residential",
            garageLevels: 0,
            rooms: 0
          };
          const fail = () => ({ floorPlans: null, warnings, summary });
          const floors = Number.isInteger(input.floors) ? input.floors : null;
          if (!floors || floors < 1 || floors > HOUSE_RULES.maxFloors) {
            g.warn(warnings, "floors-unknown", "error", "The number of storeys is outside the house range (1-4).");
            return fail();
          }
          const storeyHeightM = g.finite(input.storeyHeightM) && input.storeyHeightM > 0 ? input.storeyHeightM : 2.7;
          if (storeyHeightM < HOUSE_RULES.minStoreyHeightM || storeyHeightM > HOUSE_RULES.maxStoreyHeightM) {
            g.warn(warnings, "storey-height-implausible", "error", `A storey height of ${storeyHeightM.toFixed(2)} m is outside 2.2-6 m.`);
            return fail();
          }
          const measured = outerRingAndBox(input.footprint);
          if (!measured) {
            g.warn(warnings, "invalid-footprint", "error", "The footprint is not a polygon.");
            return fail();
          }
          const { frame, ringM, areaM2 } = measured;
          const wallM = measured.minSpanM < 3.8 ? HOUSE_RULES.narrowExteriorWallM : HOUSE_RULES.exteriorWallM;
          const bufferedLngLat = t.buffer(t.polygon([closed(ringM.map(frame.toDegrees))]), -wallM, { units: "meters" });
          const innerPolygons = g.polygonsOf(bufferedLngLat).map((rings) => rings.map((ring) => ring.map(frame.toMeters)));
          if (!innerPolygons.length) {
            g.warn(warnings, "too-small-for-walls", "error", "Too small to hold exterior walls.");
            return fail();
          }
          const neighboursM = (input.neighbours || []).flatMap(g.polygonsOf).map((rings) => t.polygon(rings.map((ring) => ring.map(frame.toMeters))));
          const sunSign = measured.anchor[1] >= 0 ? 1 : -1;
          const edges = ringM.map((a, index) => {
            const b = ringM[(index + 1) % ringM.length];
            const d = g.unit(g.vec(a, b));
            const inward = g.leftNormal(d);
            const lengthM = g.len(g.vec(a, b));
            const partyRuns = g.partyRunsOf(t, a, b, d, inward, lengthM, neighboursM);
            const party = partyRuns.reduce((sum, run) => sum + run[1] - run[0], 0) >= lengthM / 2;
            return { index, a, b, d, inward, lengthM, party, partyRuns, blind: false, sun: sunSign * inward[1] };
          });
          for (const hint of input.blindEdges || []) {
            const edge = g.matchEdge(edges, hint, frame);
            if (edge) edge.blind = true;
          }
          const exterior = edges.filter((e) => !e.party);
          if (!exterior.length) {
            g.warn(warnings, "no-exterior-edge", "error", "Every edge is a party wall; there is no facade for an entrance.");
            return fail();
          }
          let front = null, frontBasis = "longest";
          if (input.front && Array.isArray(input.front.a) && Array.isArray(input.front.b)) {
            const match = g.matchEdge(edges, input.front, frame);
            if (match && !match.party) {
              front = match;
              frontBasis = input.front.basis || "user";
              match.blind = false;
            }
          }
          if (!front) {
            const partyEdges = edges.filter((e) => e.party);
            const open = exterior.filter((e) => !e.blind);
            const pool = open.length ? open : exterior;
            let preferred = pool;
            if (partyEdges.length) {
              const ref = partyEdges.reduce((best, e) => e.lengthM > best.lengthM ? e : best, partyEdges[0]);
              const perp = pool.filter((e) => Math.abs(e.d[0] * ref.d[0] + e.d[1] * ref.d[1]) < 0.5 && e.lengthM >= 2);
              if (perp.length) preferred = perp;
            }
            front = preferred.reduce((best, e) => e.lengthM > best.lengthM ? e : best, preferred[0]);
            front.blind = false;
            if (!input.front) g.warn(warnings, "front-assumed-longest", "notice", "No street data: the entrance faces an open facade.");
          }
          summary.frontBasis = frontBasis;
          summary.frontEdge = { a: frame.toDegrees(front.a), b: frame.toDegrees(front.b), lengthM: front.lengthM };
          const axis = g.finite(input.axisDeg) ? [Math.cos(input.axisDeg * Math.PI / 180), Math.sin(input.axisDeg * Math.PI / 180)] : g.mainAxis(ringM);
          const frameU = g.squareTo(axis, front.d);
          const frameV = g.leftNormal(frameU);
          const toUV = (p) => {
            const r = g.vec(front.a, p);
            return [r[0] * frameU[0] + r[1] * frameU[1], r[0] * frameV[0] + r[1] * frameV[1]];
          };
          const fromUV = ([u, v]) => g.add(g.add(front.a, frameU, u), frameV, v);
          const ringUV = ringM.map(toUV);
          const us = ringUV.map((p) => p[0]), vs = ringUV.map((p) => p[1]);
          const umin = Math.min(...us), umax = Math.max(...us), vmin = Math.min(...vs), vmax = Math.max(...vs);
          const Wbox = umax - umin, Hbox = vmax - vmin;
          if (Wbox < 2.2 || Hbox < 2.2) {
            g.warn(warnings, "invalid-footprint", "error", "The footprint is too narrow for a house layout.");
            return fail();
          }
          const fp = t.polygon([closed(ringUV)]);
          const inner = innerPolygons.length === 1 ? t.polygon(innerPolygons[0].map((ring) => ring.map(toUV))) : t.multiPolygon(innerPolygons.map((rings) => rings.map((ring) => ring.map(toUV))));
          const usableM2 = g.polygonsArea(inner);
          const exteriorWalls = g.differenceOrNull(t, fp, inner);
          const edgesUV = edges.map((edge) => {
            const a = toUV(edge.a), b = toUV(edge.b), d = g.unit(g.vec(a, b));
            return { ...edge, a, b, d, inward: g.leftNormal(d), isFront: edge.index === front.index };
          });
          const facades = edgesUV.map((edge) => ({
            index: edge.index,
            a: edge.a,
            b: edge.b,
            d: edge.d,
            inward: edge.inward,
            lengthM: edge.lengthM,
            party: edge.party,
            partyRuns: edge.partyRuns,
            blind: edge.blind,
            isFront: edge.isFront,
            sun: edge.sun
          }));
          const iu0 = umin + wallM, iu1 = umax - wallM, iv0 = vmin + wallM, iv1 = vmax - wallM;
          const W = iu1 - iu0, D = iv1 - iv0;
          if (W < 2.2 || D < 2.2) {
            g.warn(warnings, "too-small-for-walls", "error", "Too small inside its exterior walls for rooms.");
            return fail();
          }
          const outrigger = floors >= 2 ? detectOutrigger(t, inner, iu0, iu1, iv0, iv1) : null;
          const archetype = detectArchetype(floors, W, D, outrigger);
          const hallSide = pickHallSide(archetype, outrigger, edgesUV);
          const plan = buildArchetypePlan({ archetype, floors, W, D, iu0, iu1, iv0, iv1, hallSide, outrigger, storeyHeightM });
          summary.archetype = archetype;
          const slabThicknessM = HOUSE_RULES.slabThicknessM;
          const wallHeightM = Math.round((storeyHeightM - slabThicknessM) * 1e3) / 1e3;
          const stairVoid = plan.stair ? g.rect(t, plan.stair.u0, plan.stair.u1, plan.stair.v0, plan.stair.v1) : null;
          const upperFloor = stairVoid ? g.differenceOrNull(t, inner, stairVoid) || inner : inner;
          const upperSlab = stairVoid ? g.differenceOrNull(t, fp, stairVoid) || fp : fp;
          const furnishFloor = (floorPoly, specs, doorPt, isGround) => {
            const out = { rooms: [], partitions: [], openings: [], cuts: [], railings: [] };
            const tiles = materializeTiles(t, floorPoly, specs, rooms);
            if (!tiles.length) {
              out.rooms.push({ kind: isGround ? "living" : "bedroom", polygon: floorPoly, areaM2: round1(g.polygonsArea(floorPoly)) });
            } else {
              const env = { t, door: doorPt, facades, wallM, wallHeightM, storeyHeightM, isGround };
              rooms._sense.finishTiles(t, floorPoly, tiles, out, env);
              if (!isGround && plan.stair) {
                const enc = stairEnclosures(t, plan.stair, inner, tiles, rooms);
                out.partitions.push(...enc.walls);
                out.railings.push(...enc.railings);
              }
            }
            glazeHouseStorey(t, out, { facades, wallM, wallHeightM, isGround }, rooms);
            return out;
          };
          const ground = furnishFloor(inner, plan.groundSpecs, plan.groundDoor, true);
          const upper = floors >= 2 ? furnishFloor(upperFloor, plan.upperSpecs, plan.upperDoor, false) : null;
          const uv = ([u, v]) => [g.round6(Math.min(1, Math.max(0, (u - umin) / Wbox))), g.round6(Math.min(1, Math.max(0, (v - vmin) / Hbox)))];
          const polygonData = (feature) => g.polygonsOf(feature).filter((rings) => Math.abs(g.ringArea(rings[0])) >= 0.01).map((rings) => rings.filter((ring, index) => index === 0 || Math.abs(g.ringArea(ring)) >= 0.01).map((ring) => g.cleanRing(ring, 4e-3).map(uv)).filter((ring) => ring.length >= 3));
          const openingData = (o) => ({
            kind: o.kind,
            a: uv(o.a),
            b: uv(o.b),
            depthM: o.depthM,
            sillM: o.sillM,
            heightM: Math.round(Math.min(o.heightM, wallHeightM - o.sillM) * 1e3) / 1e3,
            ...o.hinge ? { hinge: uv(o.hinge), openTip: uv(o.openTip) } : {},
            ...o.room ? { room: o.room } : {}
          });
          const stairEntry = plan.stair ? {
            a: uv([plan.stair.uMid, plan.stair.v0]),
            b: uv([plan.stair.uMid, plan.stair.v1]),
            widthM: g.round2(plan.stair.widthM),
            steps: plan.stair.treads,
            fromM: 0,
            toM: Math.round(storeyHeightM * 1e3) / 1e3
          } : null;
          const parameters = {
            scheme: "house",
            archetype,
            hallSide,
            storeyHeightM,
            floors,
            cores: 0,
            lift: false,
            highRise: false,
            frontBasis,
            region: rules.region,
            groundFloorUse: "residential",
            garageLevels: 0,
            widthM: g.round2(Wbox),
            depthM: g.round2(Hbox),
            rules: {
              exteriorWallM: wallM,
              partitionM: HOUSE_RULES.partitionM,
              stairWidthM: plan.stair ? plan.stair.widthM : null,
              maxRiserM: HOUSE_RULES.maxRiserM,
              minGoingM: HOUSE_RULES.minGoingM
            }
          };
          const source = { kind: "generated", generator: api2.GENERATOR_ID, parameters };
          const buildingId = typeof input.buildingId === "string" && input.buildingId ? input.buildingId : "building";
          const makeArchitecture = (furnished, slabPoly, unitPoly, includeStair) => {
            const walls = g.wallsLessCuts(t, [exteriorWalls, ...furnished.partitions], furnished.cuts);
            const region = {
              id: "house-1",
              polygons: polygonData(unitPoly),
              flag: null,
              basis: `Generated English house layout (${archetype})`,
              ...emitRooms ? {
                kind: "apartment",
                rooms: furnished.rooms.map((room) => ({ kind: room.kind, areaM2: room.areaM2, polygons: polygonData(room.polygon) }))
              } : {}
            };
            return {
              schema: api2.ARCHITECTURE_SCHEMA,
              dimensionsM: [Math.round(Wbox * 1e4) / 1e4, Math.round(Hbox * 1e4) / 1e4],
              wallHeightM,
              slabThicknessM,
              walls: polygonData(walls),
              slabs: polygonData(slabPoly),
              landings: [],
              openings: furnished.openings.map(openingData),
              stairs: includeStair && stairEntry ? [stairEntry] : [],
              railings: furnished.railings.map((r) => ({ a: uv(r.a), b: uv(r.b), heightM: r.heightM })),
              apartmentRegions: [region],
              inference: {
                wallFootprints: "generated house default",
                openings: "generated house default",
                verticalDimensions: "estimated",
                glazingTypes: "assumed",
                stairRise: plan.stair ? `${plan.stair.risers} risers of ${Math.round(plan.stair.riserM * 1e3)} mm, going ${Math.round(plan.stair.goingM * 1e3)} mm` : "single-storey (no stair)"
              },
              quality: { floorAreaM2: g.round2(areaM2), usableAreaM2: g.round2(usableM2), cores: 0, lift: false, highRise: false }
            };
          };
          const layouts = [
            { id: `${buildingId}:house-ground`, source, architecture: makeArchitecture(ground, fp, inner, floors >= 2) }
          ];
          if (floors >= 3) {
            layouts.push({ id: `${buildingId}:house-upper`, source, architecture: makeArchitecture(upper, upperSlab, upperFloor, true) });
          }
          if (floors >= 2) {
            layouts.push({ id: `${buildingId}:house-top`, source, architecture: makeArchitecture(upper, upperSlab, upperFloor, false) });
          }
          const groundAreaM2 = round1(usableM2);
          const upperAreaM2 = round1(g.polygonsArea(upperFloor));
          const roomList = (furnished) => furnished.rooms.map((r) => ({ kind: r.kind, areaM2: r.areaM2 }));
          const storeyList = [];
          for (let level = 0; level < floors; level++) {
            const isGround = level === 0;
            const isTop = level === floors - 1;
            const layoutId = isGround ? `${buildingId}:house-ground` : isTop ? `${buildingId}:house-top` : `${buildingId}:house-upper`;
            const furnished = isGround ? ground : upper;
            storeyList.push({
              id: `${buildingId}:house-storey-${level}`,
              level,
              elevationM: Math.round(level * storeyHeightM * 1e3) / 1e3,
              elevationBasis: "estimated",
              layoutId,
              units: [{
                id: `house-1-${level}`,
                dwellingId: "house-1",
                kind: "apartment",
                areaM2: isGround ? groundAreaM2 : upperAreaM2,
                rooms: roomList(furnished)
              }]
            });
          }
          const corners = [[umin, vmin], [umax, vmin], [umax, vmax], [umin, vmax]].map((p) => frame.toDegrees(fromUV(p)).map((value) => Math.round(value * 1e9) / 1e9));
          const floorPlans = {
            schema: api2.PLANS_SCHEMA,
            suggested: true,
            generator: { id: api2.GENERATOR_ID, parameters, warnings: warnings.slice() },
            registration: {
              corners,
              basis: `Generated English house layout (${archetype}) on the oriented bounding rectangle of the footprint; u follows the street facade.`,
              accuracy: "generated",
              frontBasis,
              frontEdge: summary.frontEdge
            },
            layouts,
            storeys: storeyList,
            notes: [
              `English single-family house (${archetype}, ${g.round2(Wbox)} \xD7 ${g.round2(Hbox)} m, ${floors} storey${floors > 1 ? "s" : ""}).`,
              plan.stair ? `Private straight stair: ${plan.stair.risers} risers of ${Math.round(plan.stair.riserM * 1e3)} mm, going ${Math.round(plan.stair.goingM * 1e3)} mm, ${Math.round(plan.stair.widthM * 100)} cm wide (${HOUSE_RULES.regulationBasis}).` : "Single-storey bungalow (no stair).",
              "Windows are placed on free facades only; party walls and boundary walls stay blind."
            ]
          };
          const validate = typeof options.validate === "function" ? options.validate : global.__buildingFloorPlans && global.__buildingFloorPlans.validateFloorPlans;
          if (validate) {
            const errors = validate(floorPlans);
            if (errors.length) throw new Error(`default-floor-plan-house produced an invalid model: ${errors.join("; ")}`);
          }
          const totalHouseAreaM2 = round1(groundAreaM2 + Math.max(0, floors - 1) * upperAreaM2);
          const totalRooms = ground.rooms.length + (upper ? (floors - 1) * upper.rooms.length : 0);
          const toLngLat = (p) => frame.toDegrees(fromUV(p)).map((value) => Math.round(value * 1e9) / 1e9);
          summary.apartmentsPerFloor = 1;
          summary.dwellings = 1;
          summary.heightM = floors * storeyHeightM;
          summary.apartmentAreasM2 = [totalHouseAreaM2];
          summary.rooms = totalRooms;
          summary.shopsOnGround = 0;
          summary.flats = [{
            id: "house-1",
            dwellingId: "house-1",
            type: archetype,
            areaM2: totalHouseAreaM2,
            flag: null,
            rings: g.polygonsOf(inner).map((rings) => rings[0].map(toLngLat))
          }];
          return { floorPlans, warnings, summary };
        }
        const api = { HOUSE_RULES, ARCHETYPES, wantsHouseLayout, planHouseFloorPlans, detectArchetype };
        global.__defaultFloorPlanHouse = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plans.js
  var require_default_floor_plans = __commonJS({
    "src/planner/default-floor-plans.js"(exports, module) {
      (function(global) {
        "use strict";
        function reportClip(operation, error, site, operands) {
          const api2 = global && global.__parcelArrangement || (typeof __require === "function" ? require_clip_report() : null);
          if (api2) return api2.reportClipFailure(operation, error, { site }, operands);
          console.error(`[${(/* @__PURE__ */ new Date()).toISOString()}] [clip] Polygon ${operation} failed at ${site}: ${error && error.message} \u2014 degraded`);
          return error;
        }
        const buildingUse = () => global && global.BuildingUse || require_building_use();
        const GENERATOR_ID = "consensus-builder.default-floor-plan.v1";
        const PLANS_SCHEMA = "consensus-builder.building-floor-plans.v3";
        const ARCHITECTURE_SCHEMA = "consensus-builder.floor-architecture.v1";
        const REGULATION_PRESETS = Object.freeze({
          HR: Object.freeze({
            region: "HR",
            regulationBasis: "NN 12/2023 \u010Dl. 13, 14, 19, 24; NN 29/2013 \u010Dl. 4, 44",
            maxRiserM: 0.15,
            minTreadM: 0.33,
            flightWidthM: 1.1,
            landingDepthM: 1.5,
            apartmentDoorM: 1.1,
            liftDoorM: 0.9,
            liftCabinM: [1.1, 1.4],
            highRiseAboveM: 22,
            corridorWidthM: 1.5,
            maxDeadEndM: 15,
            maxStairSpacingM: 40
          }),
          GB: Object.freeze({
            region: "GB",
            regulationBasis: "Approved Document K (common/private stairs), Approved Document B (18 m high-rise)",
            maxRiserM: 0.17,
            minTreadM: 0.25,
            flightWidthM: 1.1,
            landingDepthM: 1.2,
            apartmentDoorM: 0.9,
            liftDoorM: 0.9,
            liftCabinM: [1.1, 1.4],
            highRiseAboveM: 18,
            corridorWidthM: 1.2,
            maxDeadEndM: 15,
            maxStairSpacingM: 30
          }),
          generic: Object.freeze({
            region: "generic",
            regulationBasis: "generic practice (no local regulation configured)",
            maxRiserM: 0.17,
            minTreadM: 0.29,
            flightWidthM: 1.2,
            landingDepthM: 1.5,
            apartmentDoorM: 1,
            liftDoorM: 0.9,
            liftCabinM: [1.1, 1.4],
            highRiseAboveM: 22,
            corridorWidthM: 1.5,
            maxDeadEndM: 15,
            maxStairSpacingM: 40
          })
        });
        const CORRIDOR_MIX = Object.freeze([
          Object.freeze({ type: "studio", share: 0.25, widthM: 4.8, areaM2: Object.freeze([30, 38]), bedrooms: 0, north: true }),
          Object.freeze({ type: "one-bed", share: 0.4, widthM: 7, areaM2: Object.freeze([50, 58]), bedrooms: 1 }),
          Object.freeze({ type: "two-bed", share: 0.3, widthM: 9, areaM2: Object.freeze([65, 75]), bedrooms: 2 }),
          Object.freeze({ type: "three-bed", share: 0.05, areaM2: Object.freeze([85, 90]), bedrooms: 3, gable: true })
        ]);
        const COMMON_RULES = Object.freeze({
          halfLandingDepthM: 1.2,
          // the turn between the two flights
          liftShaftOuterM: [2, 2.2],
          // a 110 × 140 cm cabin with its shaft walls
          stairEyeM: 0.25,
          // open well between flights when there is no lift
          fireLobbyDepthM: 1.5,
          // extra landing depth that stands in for a high-rise fire lobby
          entranceDoorM: 1.4,
          doorHeightM: 2.1,
          entranceHeightM: 2.3,
          exteriorWallM: 0.3,
          coreWallM: 0.2,
          apartmentWallM: 0.2,
          // between the two apartments behind the core
          dilatationWallM: 0.25,
          // between two cores' segments of one building
          slabThicknessM: 0.2,
          blindFacadeSetbackM: 3,
          // facades closer than this to the parcel boundary stay blind
          minApartmentM2: 30,
          maxApartmentM2: 120,
          // above this per apartment the floor gets another core
          minApartmentWidthM: 3,
          // a strip beside the core narrower than this is not a room
          deepFloorPlateM: 16,
          // facade-to-facade depth above which rooms lose daylight
          liftPolicy: "auto",
          // 'auto' | 'always' | 'never'
          liftFromFloors: 4,
          // auto: a lift from P+3 upwards ...
          liftFromApartments: 10,
          // ... or once the building reaches ten apartments
          balconies: true,
          groundFloorUse: "auto",
          // 'auto' | 'residential' | 'commercial'
          garage: "auto",
          // 'auto' | 'always' | 'never'
          garageLevels: 1,
          garageFromFloors: 4,
          garageFromUsableM2: 300,
          maxCores: 8,
          maxFloors: 60,
          minFootprintM2: 4,
          access: "auto",
          // 'auto' | 'point' | 'corridor' (building-use.js layoutAccess)
          coreSide: "auto",
          // point access: 'auto' (by the street's orientation) | 'street' | 'yard'
          corridorFromDepthM: 15,
          // auto: a plate this deep inside its walls (two ~6.5 m rows + corridor) gets a corridor
          minCorridorRowDepthM: 5,
          // a corridor row shallower than this holds no flat
          deepCorridorRowM: 10,
          // a corridor row deeper than this leaves rooms far from the facade
          gableFlatDepthM: 4.8,
          // the gable flat's depth from the end facade: hall 1.2 + rooms 3.4
          lobbyWidthM: 1.9,
          // the stair lobby beside each corridor core, facade to corridor
          northFacingWithinDeg: 45,
          // a facade facing within this of the pole is north-facing
          corridorMix: CORRIDOR_MIX
        });
        function rulesFor(options = {}) {
          const overrides = options.rules || {};
          const region = String(overrides.region || options.region || "generic").toUpperCase();
          const preset = REGULATION_PRESETS[region] || REGULATION_PRESETS.generic;
          return Object.freeze({ ...COMMON_RULES, ...preset, ...overrides, region: preset.region });
        }
        const DEFAULT_RULES = rulesFor();
        const finite = (value) => typeof value === "number" && Number.isFinite(value);
        const round6 = (value) => Math.round(value * 1e6) / 1e6;
        const round2 = (value) => Math.round(value * 100) / 100;
        const EARTH_RADIUS_M = 6378137;
        const M_PER_DEG = Math.PI * EARTH_RADIUS_M / 180;
        function T(options) {
          if (options && options.turf) return options.turf;
          if (typeof turf !== "undefined" && turf) return turf;
          if (global && global.turf) return global.turf;
          try {
            return typeof __require === "function" ? __require("@turf/turf") : null;
          } catch (_) {
            return null;
          }
        }
        function coreModule(options) {
          if (options && options.core) return options.core;
          if (global && global.__defaultFloorPlanCore) return global.__defaultFloorPlanCore;
          return typeof __require === "function" ? require_default_floor_plan_core() : null;
        }
        function houseModule(options) {
          if (options && options.house) return options.house;
          if (global && global.__defaultFloorPlanHouse) return global.__defaultFloorPlanHouse;
          try {
            return typeof __require === "function" ? require_default_floor_plan_house() : null;
          } catch (_) {
            return null;
          }
        }
        function roomsModule(options) {
          if (options && options.rooms) return options.rooms;
          if (global && global.__defaultFloorPlanRooms) return global.__defaultFloorPlanRooms;
          try {
            return typeof __require === "function" ? require_default_floor_plan_rooms() : null;
          } catch (_) {
            return null;
          }
        }
        function makeFrame(anchorLng, anchorLat) {
          const mx = M_PER_DEG * Math.cos(anchorLat * Math.PI / 180);
          return {
            toMeters: ([lng, lat]) => [(lng - anchorLng) * mx, (lat - anchorLat) * M_PER_DEG],
            toDegrees: ([x, y]) => [anchorLng + x / mx, anchorLat + y / M_PER_DEG]
          };
        }
        function geometryOf(value) {
          const g = value && value.type === "Feature" ? value.geometry : value;
          return g && (g.type === "Polygon" || g.type === "MultiPolygon") ? g : null;
        }
        function polygonsOf(value) {
          const g = geometryOf(value);
          if (!g) return [];
          return g.type === "Polygon" ? [g.coordinates] : g.coordinates;
        }
        function ringArea(ring) {
          let twice = 0;
          const n = ring.length;
          for (let i = 0; i < n; i++) {
            const p = ring[i], q = ring[(i + 1) % n];
            twice += p[0] * q[1] - q[0] * p[1];
          }
          return twice / 2;
        }
        const AXIS_SNAP_DEG = 3;
        function mainAxis(ring) {
          const edges = [];
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (l > 1e-6) edges.push({ deg: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI % 90 + 90) % 90, l });
          }
          if (!edges.length) return null;
          const signed = (x, from) => {
            const d = ((x - from) % 90 + 135) % 90 - 45;
            return d;
          };
          let best = null;
          for (const candidate of edges) {
            const near = edges.filter((e) => Math.abs(signed(e.deg, candidate.deg)) <= AXIS_SNAP_DEG);
            const weight = near.reduce((sum, e) => sum + e.l, 0);
            if (!best || weight > best.weight + 1e-9) best = { weight, near, from: candidate.deg };
          }
          const deg = best.from + best.near.reduce((sum, e) => sum + signed(e.deg, best.from) * e.l, 0) / best.weight;
          return [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)];
        }
        function squareTo(axis, d) {
          if (!axis) return d;
          const dot = (c) => c[0] * d[0] + c[1] * d[1];
          const nearest = [axis, [-axis[1], axis[0]], [-axis[0], -axis[1]], [axis[1], -axis[0]]].reduce((best, c) => dot(c) > dot(best) ? c : best);
          return dot(nearest) > Math.cos(0.5 * Math.PI / 180) ? d : nearest;
        }
        function polygonsArea(value) {
          let area = 0;
          for (const rings of polygonsOf(value)) {
            rings.forEach((ring, index) => {
              area += (index === 0 ? 1 : -1) * Math.abs(ringArea(ring));
            });
          }
          return area;
        }
        function stripArea(value, axis) {
          const edges = [];
          for (const rings of polygonsOf(value)) rings.forEach((ring, index) => {
            const sign = Math.sign(ringArea(ring)) * (axis === 0 ? 1 : -1) * (index === 0 ? 1 : -1);
            for (let i = 1; i < ring.length; i++) {
              const a = ring[i - 1], b = ring[i];
              const ds = b[axis] - a[axis];
              if (Math.abs(ds) < 1e-9) continue;
              edges.push({
                from: Math.min(a[axis], b[axis]),
                to: Math.max(a[axis], b[axis]),
                s: a[axis],
                r: a[1 - axis],
                slope: (b[1 - axis] - a[1 - axis]) / ds,
                sign: -sign * Math.sign(ds)
              });
            }
          });
          return (a, b) => {
            let area = 0;
            const from = Math.min(a, b), to = Math.max(a, b);
            for (const edge of edges) {
              const lo = Math.max(from, edge.from), hi = Math.min(to, edge.to);
              if (hi > lo) area += edge.sign * (hi - lo) * (edge.r + edge.slope * ((lo + hi) / 2 - edge.s));
            }
            return Math.max(0, area);
          };
        }
        function cleanRing(ring, eps) {
          const out = [];
          for (const p of ring) {
            const prev = out[out.length - 1];
            if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < eps) continue;
            out.push([p[0], p[1]]);
          }
          while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < eps) out.pop();
          return out;
        }
        const closed = (ring) => [...ring, ring[0]];
        const rect = (t, u0, u1, v0, v1) => t.polygon([[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]);
        const vec = (a, b) => [b[0] - a[0], b[1] - a[1]];
        const add = (p, d, k = 1) => [p[0] + d[0] * k, p[1] + d[1] * k];
        const len = (d) => Math.hypot(d[0], d[1]);
        const unit = (d) => {
          const l = len(d);
          return [d[0] / l, d[1] / l];
        };
        const leftNormal = (d) => [-d[1], d[0]];
        function strip(t, a, b, width) {
          const n = leftNormal(unit(vec(a, b)));
          return t.polygon([[add(a, n, width / 2), add(b, n, width / 2), add(b, n, -width / 2), add(a, n, -width / 2), add(a, n, width / 2)]]);
        }
        function swingInto(t, polygon, hinge, into, widthM) {
          let holds = false;
          try {
            holds = !!polygon && t.booleanPointInPolygon(t.point(add(hinge, into, 0.95 * widthM)), polygon);
          } catch (_) {
            holds = false;
          }
          return holds ? into : [-into[0], -into[1]];
        }
        function unionAll(t, features) {
          let acc = null;
          for (const feature of features) {
            if (!feature || !feature.geometry) continue;
            if (!acc) {
              acc = feature;
              continue;
            }
            try {
              const merged = clipOrRetry((x, y) => t.union(x, y), acc, feature);
              if (merged && merged.geometry) acc = merged;
            } catch (error) {
              reportClip("union", error, "default-floor-plans.unionAll", [acc, feature]);
            }
          }
          return acc;
        }
        function snapped(feature) {
          const round = (value) => Array.isArray(value) ? value.map(round) : Math.round(value * 1e9) / 1e9;
          return { type: "Feature", properties: {}, geometry: { type: feature.geometry.type, coordinates: round(feature.geometry.coordinates) } };
        }
        function withoutDegenerateRings(result) {
          const geometry = result && result.geometry;
          const polygons = geometry && (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : null);
          if (!polygons || polygons.every((rings) => rings.every((ring) => ring.length >= 4))) return result;
          const kept = polygons.filter((rings) => rings[0] && rings[0].length >= 4).map((rings) => rings.filter((ring) => ring.length >= 4));
          if (!kept.length) return null;
          return { ...result, geometry: kept.length === 1 ? { type: "Polygon", coordinates: kept[0] } : { type: "MultiPolygon", coordinates: kept } };
        }
        function clipOrRetry(op, a, b) {
          try {
            return withoutDegenerateRings(op(a, b));
          } catch (first) {
            try {
              return withoutDegenerateRings(op(snapped(a), snapped(b)));
            } catch (_) {
              throw first;
            }
          }
        }
        function differenceOrNull(t, a, b) {
          if (!a || !a.geometry) return null;
          if (!b || !b.geometry) return a;
          try {
            return clipOrRetry((x, y) => t.difference(x, y), a, b);
          } catch (error) {
            reportClip("difference", error, "default-floor-plans.difference", [a, b]);
            return null;
          }
        }
        function wallsLessCuts(t, walls, cuts) {
          const bundle = (features) => {
            const parts = features.flatMap(polygonsOf);
            return parts.length ? t.multiPolygon(parts) : null;
          };
          const solid = walls.filter((wall) => wall && wall.geometry), holes = cuts.filter((cut) => cut && cut.geometry);
          if (solid.length && holes.length) {
            try {
              const whole = clipOrRetry((x, y) => t.difference(x, y), bundle(solid), bundle(holes));
              if (whole && whole.geometry) return whole;
            } catch (_) {
            }
          }
          return differenceOrNull(t, unionAll(t, solid), unionAll(t, holes));
        }
        function intersectOrNull(t, a, b) {
          if (!a || !a.geometry || !b || !b.geometry) return null;
          try {
            return clipOrRetry((x, y) => t.intersect(x, y), a, b);
          } catch (error) {
            reportClip("intersect", error, "default-floor-plans.intersect", [a, b]);
            return null;
          }
        }
        function uExtent(feature) {
          let lo = Infinity, hi = -Infinity;
          for (const rings of polygonsOf(feature)) for (const p of rings[0]) {
            lo = Math.min(lo, p[0]);
            hi = Math.max(hi, p[0]);
          }
          return hi - lo;
        }
        const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        function partyRunsOf(t, a, b, d, inward, lengthM, neighboursM) {
          const out = [-inward[0], -inward[1]];
          const band = t.polygon([[add(a, out, 0.05), add(b, out, 0.05), add(b, out, 0.7), add(a, out, 0.7), add(a, out, 0.05)]]);
          const runs = [];
          for (const neighbour of neighboursM) {
            for (const rings of polygonsOf(intersectOrNull(t, band, neighbour))) {
              let s0 = Infinity, s1 = -Infinity;
              for (const p of rings[0]) {
                const s = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1];
                s0 = Math.min(s0, s);
                s1 = Math.max(s1, s);
              }
              s0 = Math.max(0, s0);
              s1 = Math.min(lengthM, s1);
              if (s1 - s0 > 0.05) runs.push([s0, s1]);
            }
          }
          runs.sort((x, y) => x[0] - y[0]);
          const merged = [];
          for (const run of runs) {
            const last = merged[merged.length - 1];
            if (last && run[0] <= last[1] + 0.3) last[1] = Math.max(last[1], run[1]);
            else merged.push(run.slice());
          }
          return merged;
        }
        function stairRun(storeyHeightM, rules) {
          const risers = Math.max(2, Math.ceil(storeyHeightM / rules.maxRiserM - 1e-9));
          const riserM = storeyHeightM / risers;
          const first = Math.ceil(risers / 2), second = risers - first;
          return {
            risers,
            riserM,
            flights: [first, second],
            // The last riser of a flight steps onto its landing: a flight of R risers has R-1 treads.
            runM: (first - 1) * rules.minTreadM
          };
        }
        function doorSlots(nominal, observed) {
          const slots = nominal.map(() => null);
          const sorted = observed.slice().sort((a, b) => a - b).slice(0, slots.length);
          let first = 0;
          sorted.forEach((value, i) => {
            let best = first;
            for (let k = first + 1; k <= slots.length - sorted.length + i; k++) {
              if (Math.abs(nominal[k] - value) < Math.abs(nominal[best] - value)) best = k;
            }
            slots[best] = value;
            first = best + 1;
          });
          return slots;
        }
        function pierCut(openings, axis, centre, width, lo, hi, side = 0) {
          const spans = openings.filter((o) => o.axis === axis && (!side || side === o.side)).map((o) => [o.lo - width / 2 - 0.06, o.hi + width / 2 + 0.06]);
          const clear = (x) => spans.every(([a, b]) => x <= a || x >= b);
          if (clear(centre)) return centre;
          return spans.flat().filter((x) => x >= lo && x <= hi && Math.abs(x - centre) <= 1.25 && clear(x)).sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre))[0] ?? centre;
        }
        function wantsLift(rules, floors, cores, highRise = false, perFloor = 2 * cores) {
          if (highRise) return true;
          if (rules.liftPolicy === "always") return true;
          if (rules.liftPolicy === "never") return false;
          return floors >= rules.liftFromFloors || floors * perFloor >= rules.liftFromApartments;
        }
        function coreDimensions(storeyHeightM, rules, lift, highRise = false) {
          const stair = stairRun(storeyHeightM, rules);
          const eyeM = lift ? rules.liftShaftOuterM[0] : rules.stairEyeM;
          const flightZoneM = Math.max(stair.runM, lift ? rules.liftShaftOuterM[1] : 0);
          const landingM = rules.landingDepthM + (highRise ? rules.fireLobbyDepthM : 0);
          const innerWidthM = 2 * rules.flightWidthM + eyeM;
          const innerDepthM = landingM + flightZoneM + rules.halfLandingDepthM;
          return {
            stair,
            lift,
            highRise,
            eyeM,
            flightZoneM,
            landingM,
            innerWidthM,
            innerDepthM,
            widthM: innerWidthM + 2 * rules.coreWallM,
            depthM: innerDepthM + rules.coreWallM
            // the front wall of the core is the facade itself
          };
        }
        function warn(list, code, severity, message, data) {
          list.push({ code, severity, message, ...data ? { data } : {} });
        }
        const TARGET_KINDS = ["apartment", "shop", "office", "void"];
        const COMPASS = {
          north: [0, 1],
          south: [0, -1],
          east: [1, 0],
          west: [-1, 0],
          northeast: [Math.SQRT1_2, Math.SQRT1_2],
          northwest: [-Math.SQRT1_2, Math.SQRT1_2],
          southeast: [Math.SQRT1_2, -Math.SQRT1_2],
          southwest: [-Math.SQRT1_2, -Math.SQRT1_2]
        };
        function normaliseTargets(list) {
          if (!Array.isArray(list) || !list.length) return null;
          const out = list.map((target, index) => {
            const area = target && finite(target.areaM2) && target.areaM2 > 0 ? target.areaM2 : null;
            const beds = target && finite(target.bedrooms) && target.bedrooms >= 0 ? Math.floor(target.bedrooms) : null;
            return {
              id: target && target.id !== void 0 && target.id !== null ? String(target.id) : `t${index + 1}`,
              index,
              areaM2: area,
              bedrooms: beds,
              side: target && typeof target.side === "string" && target.side ? target.side.toLowerCase() : null,
              // at: a point ([lng, lat]) the flat stands over, its part on the floor below (a duplex's upper part)
              ...target && Array.isArray(target.at) && target.at.length === 2 && target.at.every(finite) ? { at: target.at.slice() } : {},
              kind: target && TARGET_KINDS.includes(target.kind) ? target.kind : "apartment"
            };
          });
          const known = out.filter((target) => target.areaM2 !== null);
          const fill = known.length ? known.reduce((sum, target) => sum + target.areaM2, 0) / known.length : 1;
          out.forEach((target) => {
            target.weight = target.areaM2 !== null ? target.areaM2 : fill;
          });
          return out;
        }
        function sideVector(side, front) {
          if (!side) return null;
          if (COMPASS[side]) return COMPASS[side];
          if (side === "street" || side === "front") return [-front.inward[0], -front.inward[1]];
          if (side === "courtyard" || side === "back" || side === "yard") return front.inward.slice();
          return null;
        }
        const typeForBedrooms = (beds) => beds === 0 ? "studio" : beds === 1 ? "one-bed" : beds === 2 ? "two-bed" : "three-bed";
        const bedroomsForArea = (area) => area < 40 ? 0 : area < 60 ? 1 : area < 80 ? 2 : 3;
        function describe(result) {
          if (result.floorPlans && result.summary.scheme === "core") {
            return `a central core with ${result.summary.lifts} lift(s)${result.summary.officeStoreys ? `, ${result.summary.officeStoreys} office storeys` : ""}, up to ${result.summary.apartmentsPerFloor} apartments per storey`;
          }
          if (result.floorPlans) return `${result.summary.cores} core(s), ${result.summary.apartmentsPerFloor} apartments per storey`;
          return result.warnings.filter((w) => w.severity === "error").map((w) => w.message).join(" ") || "No layout generated.";
        }
        function matchEdge(edges, hint, frame) {
          if (!hint || !Array.isArray(hint.a) || !Array.isArray(hint.b)) return null;
          const a = frame.toMeters(hint.a), b = frame.toMeters(hint.b), hintMid = midpoint(a, b);
          const exact = edges.reduce((best2, edge) => {
            const distance = len(vec(midpoint(edge.a, edge.b), hintMid));
            return distance < 0.5 && (!best2 || distance < best2.distance) ? { edge, distance } : best2;
          }, null)?.edge;
          if (exact) return exact;
          const L = len(vec(a, b));
          if (L < 1e-6) return null;
          const d = unit(vec(a, b)), along = (p) => (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1], off = (p) => Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]);
          let best = null;
          for (const edge of edges) {
            const l = len(vec(edge.a, edge.b));
            if (l < 1e-6) continue;
            const e = unit(vec(edge.a, edge.b));
            if (Math.abs(e[0] * d[0] + e[1] * d[1]) < Math.cos(5 * Math.PI / 180) || off(edge.a) > 0.5 || off(edge.b) > 0.5) continue;
            const overlap = Math.min(L, Math.max(along(edge.a), along(edge.b))) - Math.max(0, Math.min(along(edge.a), along(edge.b)));
            if (overlap > 0.5 && (!best || overlap > best.overlap)) best = { edge, overlap };
          }
          return best ? best.edge : null;
        }
        function coreParts(t, rules, core, storeyHeightM, lift, uc, pt, bx) {
          const out = { walls: [], openings: [], cuts: [], voids: [], landings: [], stairs: [], railings: [] };
          const x0 = uc - core.innerWidthM / 2, x1 = uc + core.innerWidthM / 2;
          const y0 = core.landingM;
          const y1 = y0 + core.flightZoneM;
          const y2 = y1 + rules.halfLandingDepthM;
          out.walls.push(bx(x0 - rules.coreWallM, x0, 0, y2 + rules.coreWallM));
          out.walls.push(bx(x1, x1 + rules.coreWallM, 0, y2 + rules.coreWallM));
          out.walls.push(bx(x0, x1, y2, y2 + rules.coreWallM));
          out.rect = bx(x0 - rules.coreWallM, x1 + rules.coreWallM, 0, y2 + rules.coreWallM);
          const run = core.stair.runM;
          const leftX = x0 + rules.flightWidthM / 2, rightX = x1 - rules.flightWidthM / 2;
          const half = core.stair.flights[0] * core.stair.riserM;
          out.stairs.push({ a: pt(leftX, y0), b: pt(leftX, y0 + run), widthM: rules.flightWidthM, steps: core.stair.flights[0], fromM: 0, toM: half });
          if (core.stair.flights[1] > 0) {
            const run2 = (core.stair.flights[1] - 1) * rules.minTreadM;
            out.stairs.push({
              a: pt(rightX, y1),
              b: pt(rightX, Math.max(y0 + 0.05, y1 - run2)),
              widthM: rules.flightWidthM,
              steps: core.stair.flights[1],
              fromM: half,
              toM: storeyHeightM
            });
          }
          out.landings.push(bx(x0, x1, y1, y2));
          out.voids.push(bx(x0, x1, y0, y2));
          if (lift) {
            const [shaftW, shaftD] = rules.liftShaftOuterM;
            const sx0 = uc - shaftW / 2, sx1 = uc + shaftW / 2, sy0 = y0, sy1 = y0 + shaftD;
            const shaft = differenceOrNull(
              t,
              bx(sx0, sx1, sy0, sy1),
              bx(sx0 + rules.coreWallM, sx1 - rules.coreWallM, sy0 + rules.coreWallM, sy1 - rules.coreWallM)
            );
            if (shaft) out.walls.push(shaft);
            const doorY = sy0 + rules.coreWallM / 2;
            const liftDoor = {
              kind: "slidingDoor",
              a: pt(uc - rules.liftDoorM / 2, doorY),
              b: pt(uc + rules.liftDoorM / 2, doorY),
              depthM: rules.coreWallM,
              sillM: 0,
              heightM: rules.doorHeightM,
              room: "lift"
            };
            out.openings.push(liftDoor);
            out.cuts.push(strip(t, liftDoor.a, liftDoor.b, rules.coreWallM + 0.06));
          } else {
            out.railings.push({ a: pt(x0 + rules.flightWidthM, y0), b: pt(x0 + rules.flightWidthM, y1), heightM: 1 });
            out.railings.push({ a: pt(x1 - rules.flightWidthM, y0), b: pt(x1 - rules.flightWidthM, y1), heightM: 1 });
            out.railings.push({ a: pt(x0 + rules.flightWidthM, y0), b: pt(x1 - rules.flightWidthM, y0), heightM: 1 });
          }
          return { ...out, x0, x1, y0, y2 };
        }
        function decideCoreSide(rules, outward, sunSign, frontBasis) {
          const streetBearing = Math.round((Math.atan2(outward[0], outward[1]) * 180 / Math.PI + 360) % 360) % 360;
          if (rules.coreSide === "street" || rules.coreSide === "yard") return { side: rules.coreSide, basis: "rule", streetBearing };
          if (frontBasis === "longest") return { side: "street", basis: "no-street", streetBearing };
          const sunnyBearing = sunSign >= 0 ? 225 : 315;
          const sunny = Math.cos((streetBearing - sunnyBearing) * Math.PI / 180) > 1e-9;
          return { side: sunny ? "yard" : "street", basis: "orientation", streetBearing };
        }
        function decideAccess(rules, plateDepthM) {
          const requested = rules.access === "point" || rules.access === "corridor" ? rules.access : null;
          if (requested) return { access: requested, basis: rules.accessBasis === "view" ? "view" : "design", plateDepthM: round2(plateDepthM) };
          return { access: plateDepthM >= rules.corridorFromDepthM - 1e-9 ? "corridor" : "point", basis: "depth", plateDepthM: round2(plateDepthM) };
        }
        function fillRows(segments, mix, wallM) {
          const shares = mix.reduce((sum, m) => sum + m.share, 0);
          const meanW = mix.reduce((sum, m) => sum + m.share * m.widthM, 0) / shares;
          const minW = Math.min(...mix.map((m) => m.widthM));
          const lengthOf = (seg) => seg.to - seg.from;
          const guess = segments.map((seg) => lengthOf(seg) < 0.5 * minW ? 0 : Math.max(1, Math.round((lengthOf(seg) + wallM) / (meanW + wallM))));
          const total = guess.reduce((sum, k) => sum + k, 0);
          const quotas = mix.map((m) => m.share / shares * total);
          const pool = quotas.map(Math.floor);
          quotas.map((q, j) => [q - Math.floor(q), j]).sort((a, b) => b[0] - a[0]).slice(0, total - pool.reduce((s, n) => s + n, 0)).forEach(([, j]) => {
            pool[j]++;
          });
          const compositions = (k, parts) => parts === 1 ? [[k]] : Array.from({ length: k + 1 }, (_, a) => compositions(k - a, parts - 1).map((rest) => [a, ...rest])).flat();
          const results = new Array(segments.length);
          const order = segments.map((_, i) => i).sort((a, b) => (segments[b].prefer ? 1 : 0) - (segments[a].prefer ? 1 : 0) || a - b);
          for (const i of order) {
            const seg = segments[i];
            if (!guess[i]) {
              results[i] = { flats: [], walls: [] };
              continue;
            }
            let best = null;
            for (const k of [guess[i] - 1, guess[i], guess[i] + 1]) {
              const net = lengthOf(seg) - (k - 1) * wallM;
              if (k < 1 || net <= 0) continue;
              for (const counts of compositions(k, mix.length)) {
                const sumW = counts.reduce((sum, n, j) => sum + n * mix[j].widthM, 0);
                const over = counts.reduce((sum, n, j) => sum + Math.max(0, n - pool[j]), 0);
                const preferred = counts.reduce((sum, n, j) => sum + (mix[j].type === seg.prefer ? Math.min(n, pool[j]) : 0), 0);
                const cost = Math.abs(Math.log(net / sumW)) + 0.6 * over - 0.02 * preferred;
                if (!best || cost < best.cost - 1e-12) best = { cost, counts, scale: net / sumW };
              }
            }
            best.counts.forEach((n, j) => {
              pool[j] = Math.max(0, pool[j] - n);
            });
            const left = best.counts.slice(), picks = [];
            while (left.some((n) => n > 0)) mix.map((m, j) => j).sort((a, b) => left[b] - left[a] || a - b).forEach((j) => {
              if (left[j] > 0) {
                picks.push(mix[j]);
                left[j]--;
              }
            });
            const flats = [], walls = [];
            let cursor = seg.from;
            picks.forEach((entry, index) => {
              const s1 = index === picks.length - 1 ? seg.to : cursor + entry.widthM * best.scale;
              flats.push({ entry, s0: cursor, s1 });
              if (index < picks.length - 1) walls.push([s1, s1 + wallM]);
              cursor = s1 + wallM;
            });
            results[i] = { flats, walls };
          }
          return results;
        }
        function fillRowsWithTargets(rows, sideTargets, wallM, entryFor, areaInRow, canVoid) {
          const allowVoid = (seg, s0, s1) => canVoid ? canVoid(seg, s0, s1) : s1 - s0 > 1.5;
          const results = rows.map(() => ({ flats: [], walls: [] }));
          for (const [key, targets] of Object.entries(sideTargets)) {
            const indices = rows.map((row, i) => i).filter((i) => rows[i].rowSide.key === key).sort((a, b) => rows[a].from - rows[b].from);
            if (!indices.length) continue;
            if (!targets.length) {
              indices.forEach((i, j) => {
                if (allowVoid(rows[i], rows[i].from, rows[i].to)) results[i].flats.push({ entry: entryFor({ id: `void-${key}-${j}`, index: Infinity, kind: "void", areaM2: null, bedrooms: null, side: null, weight: 0 }), s0: rows[i].from, s1: rows[i].to });
              });
              continue;
            }
            const areas = indices.map((i) => areaInRow(rows[i], rows[i].from, rows[i].to));
            const total = areas.reduce((sum, area) => sum + area, 0);
            const weights = targets.reduce((sum, target) => sum + target.weight, 0);
            const knownAreas = targets.some((target) => target.areaM2 !== null);
            const scale = knownAreas ? 1 : total / weights;
            const wanted = [0];
            for (const target of targets) wanted.push(wanted.at(-1) + scale * target.weight);
            const meanArea = total / targets.length;
            const n = targets.length, m = indices.length;
            const netArea = (j, count) => {
              const { from: from2, to } = rows[indices[j]];
              return areas[j] * Math.max(0, 1 - (count - 1) * wallM / (to - from2));
            };
            const runCost = (j, a, b) => {
              if (b === a) return meanArea > 0 ? 0.25 * (areas[j] / meanArea) : 0;
              const want = wanted[b] - wanted[a], room = netArea(j, b - a);
              if (room <= 0) return Infinity;
              return (b - a) * Math.log(Math.min(1.15, room / want)) ** 2;
            };
            const best = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(Infinity));
            const from = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
            best[0][0] = 0;
            for (let j = 1; j <= m; j++) for (let i = 0; i <= n; i++) for (let a = 0; a <= i; a++) {
              const cost = best[j - 1][a] + runCost(j - 1, a, i);
              if (cost < best[j][i]) {
                best[j][i] = cost;
                from[j][i] = a;
              }
            }
            if (!Number.isFinite(best[m][n])) continue;
            const bySegment = indices.map(() => []);
            for (let j = m, i = n; j > 0; j--) {
              const a = from[j][i];
              bySegment[j - 1] = targets.slice(a, i);
              i = a;
            }
            indices.forEach((i, j) => {
              const seg = rows[i], list = bySegment[j];
              if (!list.length) {
                if (allowVoid(seg, seg.from, seg.to)) results[i].flats.push({ entry: entryFor({ id: `void-${key}-${j}`, index: Infinity, kind: "void", areaM2: null, bedrooms: null, side: null, weight: 0 }), s0: seg.from, s1: seg.to });
                return;
              }
              const sum = list.reduce((s, target) => s + target.weight, 0);
              const available = netArea(j, list.length);
              const draw = Math.min(available, sum * scale * 1.07);
              const fromHigh = j > 0 && j === indices.length - 1;
              const dir = fromHigh ? -1 : 1;
              const bound = fromHigh ? seg.from : seg.to;
              let start = fromHigh ? seg.to : seg.from;
              const ordered = fromHigh ? list.slice().reverse() : list;
              for (const [index, target] of ordered.entries()) {
                const last = index === ordered.length - 1;
                const remaining = ordered.length - index - 1;
                const limit = bound - remaining * wallM * dir;
                const want = draw * target.weight / sum;
                let end = limit;
                if ((!last || available - draw >= 2) && areaInRow(seg, start, limit) > want) {
                  let a = start, b = limit;
                  while (Math.abs(b - a) > 0.02) {
                    const mid = (a + b) / 2;
                    if (areaInRow(seg, start, mid) < want) a = mid;
                    else b = mid;
                  }
                  end = (a + b) / 2;
                }
                let surplus = null;
                if (last && Math.abs(bound - end) >= wallM) {
                  const next = end + wallM * dir;
                  const rem0 = Math.min(next, bound), rem1 = Math.max(next, bound);
                  if (allowVoid(seg, rem0, rem1)) surplus = [rem0, rem1];
                  else end = limit;
                }
                const s0 = Math.min(start, end), s1 = Math.max(start, end);
                results[i].flats.push({ entry: entryFor(target), s0, s1 });
                if (Math.abs(bound - end) >= wallM) {
                  const next = end + wallM * dir;
                  results[i].walls.push([Math.min(end, next), Math.max(end, next)]);
                  start = next;
                } else start = end;
                if (surplus) {
                  results[i].flats.push({ entry: entryFor({ id: `void-${key}-${j}-rest`, index: Infinity, kind: "void", areaM2: null, bedrooms: null, side: null, weight: 0 }), s0: surplus[0], s1: surplus[1] });
                }
              }
            });
          }
          return results;
        }
        function planCorridorParts(c) {
          const { t, rules, inner, edgesUV, front, frameUV, sunSign, ext, storeyHeightM, floors, highRise, facadeRun, runInside } = c;
          const failWith = (code, message) => ({ error: { code, message } });
          const spine = c.drawing?.corridor || c.fixed?.spine;
          const spineD = spine ? vec(spine[0], spine[1]) : null;
          const alongU = spineD ? Math.abs(spineD[0]) >= Math.abs(spineD[1]) : ext.u1 - ext.u0 >= ext.v1 - ext.v0;
          const P = (s, r) => alongU ? [s, r] : [r, s];
          const sAxis = alongU ? [1, 0] : [0, 1], rAxis = alongU ? [0, 1] : [1, 0];
          const box = (s0, s1, r0, r1) => {
            const a = P(Math.min(s0, s1), Math.min(r0, r1)), b = P(Math.max(s0, s1), Math.max(r0, r1));
            return rect(t, Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]));
          };
          const clip = (feature) => intersectOrNull(t, inner, feature);
          const wall = rules.exteriorWallM, wc = rules.apartmentWallM, cw = rules.corridorWidthM, doorM = rules.apartmentDoorM;
          const [sLo, sHi] = alongU ? [ext.u0, ext.u1] : [ext.v0, ext.v1];
          const [rLo, rHi] = alongU ? [ext.v0, ext.v1] : [ext.u0, ext.u1];
          const S0 = sLo + wall, S1 = sHi - wall, R0 = rLo + wall, R1 = rHi - wall;
          const fixed = c.fixed && (() => {
            const [a, b] = c.fixed.spine, sOf2 = (p) => alongU ? p[0] : p[1], rOf2 = (p) => alongU ? p[1] : p[0];
            return { rMid: (rOf2(a) + rOf2(b)) / 2, centres: c.fixed.centres.map(sOf2).sort((x, y) => x - y) };
          })();
          const anchors = c.drawing && [...c.drawing.stairCores, ...c.drawing.apartmentDividers, ...c.drawing.corridor || []];
          if (anchors?.some((p) => !t.booleanPointInPolygon(p, inner)))
            return failWith("anchor-outside", "A drawing anchor is outside the usable floor.");
          const measured = c.drawing?.corridor?.map((p) => alongU ? p[1] : p[0]);
          if (measured && Math.abs(measured[0] - measured[1]) > 0.25)
            return failWith("corridor-axis", "The supplied corridor does not follow a building axis.");
          const offCentre = finite(c.loDepthM) || !!fixed || !!measured;
          const c0 = measured ? (measured[0] + measured[1] - cw) / 2 : fixed ? fixed.rMid - cw / 2 : offCentre ? R0 + wc + c.loDepthM : (R0 + R1) / 2 - cw / 2, c1 = c0 + cw, rMid = (c0 + c1) / 2;
          const rowDepthM = c0 - wc - R0;
          const depthOfSide = (side2) => offCentre ? side2.rowR[1] - side2.rowR[0] : rowDepthM;
          if ((offCentre ? Math.min(rowDepthM, R1 - c1 - wc) : rowDepthM) < rules.minCorridorRowDepthM - 1e-3) {
            return failWith("corridor-too-shallow", `The floor plate is too shallow for a corridor: each side keeps ${rowDepthM.toFixed(1)} m, under ${rules.minCorridorRowDepthM} m.`);
          }
          const cos30 = Math.cos(30 * Math.PI / 180);
          const facing = (axis, sign) => edgesUV.filter((edge) => sign * (edge.inward[0] * axis[0] + edge.inward[1] * axis[1]) >= cos30);
          const mostly = (list, key) => {
            const total = list.reduce((sum, e) => sum + e.lengthM, 0);
            return total > 0 && list.reduce((sum, e) => sum + (e[key] ? e.lengthM : 0), 0) >= total / 2;
          };
          const rWorld = alongU ? frameUV.v : frameUV.u;
          const northCos = Math.cos(rules.northFacingWithinDeg * Math.PI / 180);
          const sides = [-1, 1].map((sign) => {
            const edges = facing(rAxis, -sign);
            return {
              sign,
              key: sign < 0 ? "lo" : "hi",
              party: !edges.length || mostly(edges, "party"),
              front: edges.some((e) => e.isFront),
              pole: sunSign * sign * rWorld[1],
              facadeR: sign < 0 ? R0 : R1,
              edgeR: sign < 0 ? c0 : c1,
              rowR: sign < 0 ? [R0, c0 - wc] : [c1 + wc, R1],
              ey: [-sign * rAxis[0], -sign * rAxis[1]]
            };
          });
          const open = sides.filter((side2) => !side2.party);
          if (!open.length) return failWith("corridor-no-facade", "Neighbours stand against both long sides; a corridor building needs a free facade.");
          const sOf = (p) => alongU ? p[0] : p[1], rOf = (p) => alongU ? p[1] : p[0];
          const facadeOf = (p) => edgesUV.reduce((best, edge) => {
            const w = vec(edge.a, p), k = Math.max(0, Math.min(edge.lengthM, w[0] * edge.d[0] + w[1] * edge.d[1])), off = len(vec(add(edge.a, edge.d, k), p));
            return !best || off < best.off ? { edge, off } : best;
          }, null).edge;
          const onGable = (p) => Math.abs(facadeOf(p).d[0] * sAxis[0] + facadeOf(p).d[1] * sAxis[1]) < 0.5;
          const doorsOn = (side2) => (fixed ? [] : c.doors || []).filter((p) => !onGable(p) && rOf(p) < rMid === side2.sign < 0).map(sOf).sort((a, b) => a - b);
          let coreSide = fixed && c.fixed.corePoint ? open.find((side2) => rOf(c.fixed.corePoint) < rMid === side2.sign < 0) || null : null, coreBasis = "fixed";
          const cores = c.drawing?.stairCores;
          if (cores?.length) {
            coreSide = open.find((side2) => cores.every((p) => rOf(p) >= side2.rowR[0] && rOf(p) <= side2.rowR[1]));
            if (!coreSide) return failWith("core-side", "Stair anchors must fit one side of the corridor.");
          }
          if (!coreSide && ["street", "yard"].includes(rules.coreSide) && c.reconstruct) {
            coreSide = open.find((side2) => !!side2.front === (rules.coreSide === "street"));
            coreBasis = "observed";
          }
          if (!coreSide) {
            coreSide = open.filter((side2) => doorsOn(side2).length).sort((a, b) => doorsOn(b).length - doorsOn(a).length)[0] || null;
            coreBasis = "entrances";
          }
          if (!coreSide) {
            coreSide = open.find((side2) => side2.pole >= northCos) || null;
            coreBasis = "north";
          }
          if (!coreSide) {
            const [a, b] = open;
            if (b && Math.abs(a.pole - b.pole) > 0.2) {
              coreSide = a.pole > b.pole ? a : b;
              coreBasis = "less-sunny";
            } else {
              coreSide = open.find((side2) => side2.front) || a;
              coreBasis = "street";
            }
          }
          const otherSide = sides.find((side2) => side2 !== coreSide);
          const targets = c.targets || null;
          const sWorld = alongU ? frameUV.u : frameUV.v;
          const slotDirs = [["lo", [-rWorld[0], -rWorld[1]]], ["hi", rWorld], ["g0", [-sWorld[0], -sWorld[1]]], ["g1", sWorld]];
          const slots = targets ? targets.map((target) => {
            if (target.atUV) return (alongU ? target.atUV[1] : target.atUV[0]) < rMid ? "lo" : "hi";
            const dir = sideVector(target.side, front);
            if (!dir) return null;
            const best = slotDirs.reduce((b, [slot, v]) => {
              const dot = v[0] * dir[0] + v[1] * dir[1];
              return !b || dot > b.dot ? { slot, dot } : b;
            }, null);
            return best.dot >= Math.cos(50 * Math.PI / 180) ? best.slot : null;
          }) : null;
          const rowMix = (rules.corridorMix || CORRIDOR_MIX).filter((m) => !m.gable && m.share > 0).map((m) => ({ ...m, widthM: Math.min(m.widthM * 1.3, Math.max(m.widthM, (m.areaM2[0] + m.areaM2[1]) / 2 / rowDepthM)) }));
          const gableEntry = (rules.corridorMix || CORRIDOR_MIX).find((m) => m.gable) || null;
          if (!rowMix.length) return failWith("corridor-no-mix", "The corridor flat mix names no row flats.");
          const minW = Math.min(...rowMix.map((m) => m.widthM));
          const perFloorGuess = targets ? targets.length : Math.max(2, Math.round(2 * (S1 - S0) / 7));
          const lift = c.fixedLift !== null && c.fixedLift !== void 0 ? c.fixedLift : wantsLift(rules, floors, 1, highRise, perFloorGuess);
          const core = coreDimensions(storeyHeightM, rules, lift, highRise);
          if (core.depthM > depthOfSide(coreSide) + wc + 1e-3) {
            return failWith("corridor-core-too-deep", `A ${core.widthM.toFixed(1)} \xD7 ${core.depthM.toFixed(1)} m stair core does not fit a ${rowDepthM.toFixed(1)} m corridor row.`);
          }
          const bayW = core.widthM + rules.lobbyWidthM;
          const ends = [-1, 1].map((sign) => {
            const edges = facing(sAxis, -sign);
            return edges.length > 0 && !mostly(edges, "party") && !mostly(edges, "blind");
          });
          const gW = rules.gableFlatDepthM;
          const roomForGables = (count) => S1 - S0 - count * (gW + wc) >= bayW + 2 * minW;
          let gables = gableEntry ? [ends[0] && roomForGables(ends[1] ? 2 : 1), ends[1] && roomForGables(ends[0] ? 2 : 1)] : [false, false];
          const gableTargets = targets ? [0, 1].map((i) => targets.filter((_, j) => slots[j] === `g${i}`).sort((a, b) => b.weight - a.weight)[0] || null) : [null, null];
          const gWs = gableTargets.map((target) => target ? Math.min(8, Math.max(3.6, target.weight / (R1 - R0))) : gW);
          if (targets) {
            const room = S1 - S0 - gableTargets.reduce((sum, target, i) => sum + (target && ends[i] ? gWs[i] + wc : 0), 0) >= bayW + 2 * minW;
            gables = [!!(gableTargets[0] && ends[0] && room), !!(gableTargets[1] && ends[1] && room)];
          }
          if (fixed || c.drawing) gables = [false, false];
          const endDoor = fixed ? [0, 1].map((end) => !!(c.fixed.endDoors && c.fixed.endDoors[end])) : [0, 1].map((end) => (c.doors || []).some((p) => onGable(p) && sOf(p) - sLo < sHi - sOf(p) === (end === 0) && Math.abs(rOf(p) - rMid) < END_DOOR_OFF_M));
          gables = gables.map((gable, end) => gable && !endDoor[end]);
          const Sa = S0 + (gables[0] ? gWs[0] + wc : 0), Sb = S1 - (gables[1] ? gWs[1] + wc : 0), Lc = Sb - Sa;
          if (Lc < bayW + minW) return failWith("corridor-too-short", `A ${Lc.toFixed(1)} m corridor holds no stair core and flat.`);
          const D = rules.maxDeadEndM, Smax = rules.maxStairSpacingM;
          let stairs = Lc <= 2 * D ? 1 : 1 + Math.ceil((Lc - 2 * D) / Smax - 1e-9);
          if (highRise || Lc > Smax) stairs = Math.max(2, stairs);
          stairs = Math.min(stairs, rules.maxCores);
          if (c.stairCount) stairs = c.stairCount;
          if (fixed) stairs = fixed.centres.length;
          if (cores?.length) stairs = cores.length;
          const endGap = stairs === 1 ? Lc / 2 : Math.min(D, Lc / (2 * stairs));
          const known = doorsOn(coreSide), beside = (core.widthM + rules.lobbyWidthM - wc) / 2, mid = Sa + Lc / 2;
          const even = stairs === 1 ? [mid] : Array.from({ length: stairs }, (_, i) => Sa + endGap + i * (Lc - 2 * endGap) / (stairs - 1));
          const byDoor = !c.evenSpacing && known.length ? doorSlots(even, known).map((s, k) => {
            if (s === null) return even[k];
            const lobby = Math.min(s + KNOWN_DOOR_WITHIN_M, Math.max(s - KNOWN_DOOR_WITHIN_M, even[k] + (even[k] <= mid ? beside : -beside)));
            return lobby - beside <= mid ? lobby - beside : lobby + beside;
          }) : null;
          const evenCentres = cores?.length ? cores.map(sOf).sort((a, b) => a - b) : fixed ? fixed.centres : byDoor || even;
          const bayClear = (q) => !c.inPassage || !c.inPassage(box(q - bayW / 2, q + bayW / 2, R0, R1));
          const centres = fixed || cores?.length || !c.inPassage ? evenCentres : evenCentres.map((q) => {
            if (bayClear(q)) return q;
            for (let d = 0.25; d <= Lc; d += 0.25) {
              for (const r of [q + d, q - d]) if (r - bayW / 2 >= Sa && r + bayW / 2 <= Sb && bayClear(r)) return r;
            }
            return q;
          });
          const bays = centres.map((p) => {
            const lobbyHigh = p <= Sa + Lc / 2;
            let q0 = lobbyHigh ? p - core.widthM / 2 : p - core.widthM / 2 - rules.lobbyWidthM;
            let q1 = q0 + bayW;
            if (q0 < Sa) {
              q1 += Sa - q0;
              q0 = Sa;
            }
            if (q1 > Sb) {
              q0 -= q1 - Sb;
              q1 = Sb;
            }
            const cs0 = lobbyHigh ? q0 : q1 - core.widthM;
            return { q0, q1, cs0, cs1: cs0 + core.widthM, uc: cs0 + core.widthM / 2, lobbyHigh };
          });
          if (cores?.length && bays.some((bay, i) => Math.abs(bay.uc - centres[i]) > 0.01 || !bayClear(bay.uc)))
            return failWith("core-position", "A stair anchor conflicts with the envelope or passage.");
          for (let i = 1; i < bays.length; i++) {
            if (bays[i].q0 < bays[i - 1].q1 + minW) {
              if (byDoor && known.length < stairs) return planCorridorParts({ ...c, evenSpacing: true });
              return failWith("corridor-cores-crowded", "The stair cores the corridor needs leave no room for flats between them.");
            }
          }
          const gapLimit = 0.6 * minW;
          if (bays[0].q0 - Sa > 1e-6 && bays[0].q0 - Sa < gapLimit) bays[0].q0 = Sa;
          if (Sb - bays[bays.length - 1].q1 > 1e-6 && Sb - bays[bays.length - 1].q1 < gapLimit) bays[bays.length - 1].q1 = Sb;
          for (let i = 1; i < bays.length; i++) if (bays[i].q0 - bays[i - 1].q1 < gapLimit) bays[i - 1].q1 = bays[i].q0;
          const entranceAt = (doorS, side2) => {
            const half = rules.entranceDoorM / 2, rFace = side2.facadeR, rOut = side2.facadeR + side2.sign * wall;
            const reaches = (s) => {
              const run2 = runInside(inner, P(s, rMid), P(s, rFace));
              return run2 && run2[0] <= 0.01 && run2[1] >= Math.abs(rFace - rMid) - 0.01;
            };
            if (!runInside || reaches(doorS - half) && reaches(doorS + half)) {
              const r = side2.facadeR + side2.sign * wall / 2;
              return [P(doorS - half, r), P(doorS + half, r)];
            }
            const run = runInside(inner, P(doorS, rMid), P(doorS, rOut));
            if (!run || run[0] > 1e-6) return null;
            const exit = P(doorS, rMid + side2.sign * run[1]);
            let best = null;
            for (const edge2 of edgesUV) {
              if (edge2.party || edge2.lengthM < 2 * half + 0.2) continue;
              const face = add(edge2.a, edge2.inward, wall), w = vec(face, exit);
              const along = w[0] * edge2.d[0] + w[1] * edge2.d[1], off = Math.abs(w[0] * edge2.inward[0] + w[1] * edge2.inward[1]);
              if (along < -0.05 || along > edge2.lengthM + 0.05 || off > 0.05) continue;
              if (!best || off < best.off) best = { edge: edge2, along, off };
            }
            if (!best) return null;
            const { edge } = best, at = Math.min(edge.lengthM - half - 0.1, Math.max(half + 0.1, best.along)), line = add(edge.a, edge.inward, wall / 2);
            return [add(line, edge.d, at - half), add(line, edge.d, at + half)];
          };
          const parts = {
            coreWalls: [],
            coreOpenings: [],
            coreCuts: [],
            entranceOpenings: [],
            entranceCuts: [],
            voids: [],
            landings: [],
            stairs: [],
            coreRailings: [],
            coreRects: [],
            dividerWalls: [],
            apartmentDoors: [],
            apartmentDoorCuts: []
          };
          const side = coreSide;
          const pt = (x, y) => P(x, side.edgeR + side.sign * y);
          const bx = (x0, x1, y0, y1) => box(x0, x1, side.edgeR + side.sign * y0, side.edgeR + side.sign * y1);
          const rowBox = (rowSide, s0, s1) => box(s0, s1, rowSide.rowR[0], rowSide.rowR[1]);
          for (const bay of bays) {
            const built = coreParts(t, rules, core, storeyHeightM, lift, bay.uc, pt, bx);
            parts.coreWalls.push(...built.walls);
            parts.coreOpenings.push(...built.openings);
            parts.coreCuts.push(...built.cuts);
            parts.voids.push(...built.voids);
            parts.landings.push(...built.landings);
            parts.stairs.push(...built.stairs);
            parts.coreRailings.push(...built.railings);
            parts.coreRects.push(built.rect);
            const fullRow = [side.rowR[0], side.rowR[1]];
            if (bay.q0 > Sa + 1e-6) parts.dividerWalls.push(differenceOrNull(t, clip(box(bay.q0, bay.q0 + wc, fullRow[0], fullRow[1])), built.rect));
            if (bay.q1 < Sb - 1e-6) parts.dividerWalls.push(differenceOrNull(t, clip(box(bay.q1 - wc, bay.q1, fullRow[0], fullRow[1])), built.rect));
            const lobby = bay.lobbyHigh ? [bay.cs1, bay.q1 - wc] : [bay.q0 + wc, bay.cs0];
            const ends2 = entranceAt((lobby[0] + lobby[1]) / 2, side);
            if (!ends2 || endDoor.some(Boolean) && !known.length) continue;
            const entrance = {
              kind: "glazedDoor",
              a: ends2[0],
              b: ends2[1],
              depthM: wall,
              sillM: 0,
              heightM: Math.min(rules.entranceHeightM, storeyHeightM - rules.slabThicknessM - 0.3),
              room: "entrance"
            };
            parts.entranceOpenings.push(entrance);
            parts.entranceCuts.push(strip(t, entrance.a, entrance.b, wall + 0.06));
          }
          endDoor.forEach((present, end) => {
            if (!present) return;
            const sFace = end ? S1 : S0, sMid = (Sa + Sb) / 2, half = rules.entranceDoorM / 2, dir = end ? 1 : -1;
            const run = runInside ? runInside(inner, P(sMid, rMid), P(sFace + dir, rMid)) : [0, Math.abs(sFace - sMid)];
            if (!run || run[0] > 0.01) return;
            const sWall = sMid + dir * (run[1] + wall / 2);
            const entrance = {
              kind: "glazedDoor",
              a: P(sWall, rMid - half),
              b: P(sWall, rMid + half),
              depthM: wall,
              sillM: 0,
              heightM: Math.min(rules.entranceHeightM, storeyHeightM - rules.slabThicknessM - 0.3),
              room: "entrance"
            };
            parts.entranceOpenings.push(entrance);
            parts.entranceCuts.push(strip(t, entrance.a, entrance.b, wall + 0.06));
          });
          const coreSegments = [];
          let cursor = Sa;
          for (const bay of bays) {
            if (bay.q0 - cursor > 1e-6) coreSegments.push({ from: cursor, to: bay.q0 });
            cursor = bay.q1;
          }
          if (Sb - cursor > 1e-6) coreSegments.push({ from: cursor, to: Sb });
          const corridorWall = (rowSide, s0, s1) => clip(box(s0, s1, rowSide.sign < 0 ? c0 - wc : c1, rowSide.sign < 0 ? c0 : c1 + wc));
          const corridorReach = (rowSide, polygon, s0, s1) => {
            if (!runInside) return [0, s1 - s0];
            const rEdge = rowSide.edgeR + rowSide.sign * (wc + 0.05), rDoor = rowSide.edgeR + rowSide.sign * wc / 2;
            const a = runInside(polygon, P(s0, rEdge), P(s1, rEdge)), b = runInside(inner, P(s0, rDoor), P(s1, rDoor));
            if (!a || !b) return null;
            const from = Math.max(a[0], b[0]), to = Math.min(a[1], b[1]);
            return to > from ? [from, to] : null;
          };
          const canVoid = (row, s0, s1) => {
            if (s1 - s0 < Math.max(1.5, doorM + 0.3)) return false;
            const polygon = clip(rowBox(row.rowSide, s0, s1));
            if (!polygon || polygonsArea(polygon) < 4) return false;
            const reach = corridorReach(row.rowSide, polygon, s0, s1);
            return !!(reach && reach[1] - reach[0] >= doorM + 0.1);
          };
          if (gables[0]) parts.dividerWalls.push(clip(box(Sa - wc, Sa, R0, R1)));
          if (gables[1]) parts.dividerWalls.push(clip(box(Sb, Sb + wc, R0, R1)));
          const studio = rowMix.find((m) => m.north) || null;
          const northCore = coreBasis === "north";
          const rows = [
            ...coreSegments.map((seg) => ({ ...seg, rowSide: coreSide, prefer: northCore && studio ? studio.type : null })),
            { from: Sa, to: Sb, rowSide: otherSide, prefer: null }
          ];
          for (const point of c.drawing?.apartmentDividers || []) {
            const s = sOf(point), r = rOf(point);
            const index = rows.findIndex((row2) => r >= row2.rowSide.rowR[0] && r <= row2.rowSide.rowR[1] && s - row2.from >= minW + wc / 2 && row2.to - s >= minW + wc / 2);
            if (index < 0) return failWith("divider-position", "A measured divider would leave no usable row.");
            const row = rows[index];
            const wall2 = clip(rowBox(row.rowSide, s - wc / 2, s + wc / 2));
            if (!wall2) return failWith("divider-outside", "A measured divider misses the floor.");
            parts.dividerWalls.push(wall2);
            rows.splice(index, 1, { ...row, to: s - wc / 2 }, { ...row, from: s + wc / 2 });
          }
          let filled, balance = null;
          if (targets) {
            const sideTargets = { lo: [], hi: [] };
            const capacity = { lo: 0, hi: 0 }, load = { lo: 0, hi: 0 };
            const stripAreas = new Map(rows.map((row) => [row, stripArea(clip(rowBox(row.rowSide, row.from, row.to)), alongU ? 0 : 1)]));
            const areaInRow = (row, a, b) => stripAreas.get(row)(a, b);
            rows.forEach((row) => {
              capacity[row.rowSide.key] += areaInRow(row, row.from, row.to);
            });
            const taken = new Set(gableTargets.filter((target, i) => target && gables[i]).map((target) => target.id));
            targets.forEach((target, j) => {
              if (taken.has(target.id)) return;
              let key = slots[j] === "lo" || slots[j] === "hi" ? slots[j] : null;
              if (key && !sides.find((side2) => side2.key === key).party && capacity[key] > 0) {
                sideTargets[key].push(target);
                load[key] += target.weight;
              }
            });
            targets.forEach((target, j) => {
              if (taken.has(target.id) || sideTargets.lo.includes(target) || sideTargets.hi.includes(target)) return;
              const key = (load.lo + target.weight) / Math.max(1e-9, capacity.lo) <= (load.hi + target.weight) / Math.max(1e-9, capacity.hi) ? "lo" : "hi";
              sideTargets[key].push(target);
              load[key] += target.weight;
            });
            const fixed2 = new Set(targets.filter((target, j) => (slots[j] === "lo" || slots[j] === "hi") && sideTargets[slots[j]].includes(target)).map((target) => target.id));
            const imbalance = () => Math.abs(load.lo / Math.max(1e-9, capacity.lo) - load.hi / Math.max(1e-9, capacity.hi));
            for (let pass = 0, improved = true; improved && pass < 50; pass++) {
              improved = false;
              for (const [a, b] of [["lo", "hi"], ["hi", "lo"]]) {
                for (const x of sideTargets[a].filter((target) => !fixed2.has(target.id))) {
                  const before = imbalance();
                  load[a] -= x.weight;
                  load[b] += x.weight;
                  if (sideTargets[a].length > 1 && imbalance() < before - 1e-9) {
                    sideTargets[a].splice(sideTargets[a].indexOf(x), 1);
                    sideTargets[b].push(x);
                    improved = true;
                    continue;
                  }
                  let swapped = false;
                  for (const y of sideTargets[b].filter((target) => !fixed2.has(target.id) && target !== x)) {
                    load[b] -= y.weight;
                    load[a] += y.weight;
                    if (imbalance() < before - 1e-9) {
                      sideTargets[a].splice(sideTargets[a].indexOf(x), 1, y);
                      sideTargets[b].splice(sideTargets[b].indexOf(y), 1, x);
                      swapped = improved = true;
                      break;
                    }
                    load[b] += y.weight;
                    load[a] -= y.weight;
                  }
                  if (!swapped) {
                    load[a] += x.weight;
                    load[b] -= x.weight;
                  }
                }
              }
            }
            for (const key of ["lo", "hi"]) sideTargets[key].sort((a, b) => a.index - b.index);
            balance = {
              lo: load.lo / Math.max(1e-9, capacity.lo) * depthOfSide(sides[0]),
              hi: load.hi / Math.max(1e-9, capacity.hi) * depthOfSide(sides[1]),
              spanM: R1 - R0 - cw - 2 * wc,
              minLoM: Math.max(rules.minCorridorRowDepthM, coreSide.key === "lo" ? core.depthM - wc : 0),
              minHiM: Math.max(rules.minCorridorRowDepthM, coreSide.key === "hi" ? core.depthM - wc : 0)
            };
            filled = fillRowsWithTargets(rows, sideTargets, wc, (target) => {
              const beds = target.bedrooms !== null ? target.bedrooms : bedroomsForArea(target.weight);
              return { type: typeForBedrooms(beds), bedrooms: beds, target };
            }, areaInRow, canVoid);
          } else filled = fillRows(rows, rowMix, wc);
          const apartments = [];
          const facadeFlag = (polygon) => {
            if (!facadeRun) return null;
            const touched = c.facades.filter((f) => !f.party && !f.blind && facadeRun(t, polygon, f, wall));
            return touched.length && touched.every((f) => -f.sun >= northCos) ? "north-single-aspect" : null;
          };
          const addFlat = (entry, polygon, env, door, into) => {
            if (!polygon || polygonsArea(polygon) < (entry.target ? 4 : rules.minApartmentM2 * 0.5)) return null;
            let type = entry.type;
            if (!entry.target && Number.isInteger(env.bedrooms) && env.bedrooms > bedroomsForArea(polygonsArea(polygon))) {
              env.bedrooms = bedroomsForArea(polygonsArea(polygon));
              type = typeForBedrooms(env.bedrooms);
            }
            const apartment = {
              unitId: `flat-${apartments.length + 1}`,
              type,
              polygon,
              areaM2: polygonsArea(polygon),
              env,
              flag: facadeFlag(polygon),
              ...entry.target ? { target: entry.target } : {}
            };
            apartments.push(apartment);
            if (!door) return apartment;
            env.door = add(add(door.a, vec(door.a, door.b), 0.5), into, wc / 2 + 0.2);
            const opening = {
              kind: "door",
              ...door,
              depthM: wc,
              sillM: 0,
              heightM: rules.doorHeightM,
              hinge: door.b,
              openTip: add(door.b, swingInto(t, polygon, door.b, into, doorM), doorM),
              room: "apartment"
            };
            parts.apartmentDoors.push(opening);
            parts.apartmentDoorCuts.push(strip(t, opening.a, opening.b, wc + 0.06));
            return apartment;
          };
          const nearestCore = (a, b) => {
            const dist = (uc) => uc < a ? a - uc : uc > b ? uc - b : 0;
            const midS = (a + b) / 2;
            return bays.reduce((best, bay) => {
              const d = dist(bay.uc), bd = dist(best.uc);
              return d < bd - 1e-6 || Math.abs(d - bd) <= 1e-6 && Math.abs(bay.uc - midS) < Math.abs(best.uc - midS) ? bay : best;
            }).uc;
          };
          const chooseDoor = (flat, reach) => {
            if (!reach || reach[1] - reach[0] < doorM + 0.1) return null;
            const W = flat.s1 - flat.s0, a = flat.s0 + reach[0], b = flat.s0 + reach[1], span = b - a;
            const uc = nearestCore(a, b);
            let doorS0, fromHigh;
            if (uc > a + 0.5 && uc < b - 0.5) {
              doorS0 = Math.min(b - 0.1 - doorM, Math.max(a + 0.1, uc - doorM / 2));
              fromHigh = flat.s1 - (doorS0 + doorM / 2) < doorS0 + doorM / 2 - flat.s0;
            } else if (Math.abs(b - uc) < Math.abs(a - uc)) {
              fromHigh = true;
              if (W - reach[1] <= 0.36 && span >= 0.35 + doorM - 0.01) doorS0 = flat.s1 - 0.35 - doorM;
              else if (span >= 0.35 + doorM + 0.1) doorS0 = b - 0.35 - doorM;
              else doorS0 = a + (span - doorM) / 2;
            } else {
              fromHigh = false;
              if (reach[0] <= 0.36 && reach[1] >= 0.35 + doorM - 0.01) doorS0 = flat.s0 + 0.35;
              else if (span >= 0.35 + doorM + 0.1) doorS0 = a + 0.35;
              else doorS0 = a + (span - doorM) / 2;
            }
            return { s0: doorS0, s1: doorS0 + doorM, fromHigh };
          };
          const rowPlaced = [];
          rows.forEach((row, index) => {
            const rowSide = row.rowSide, rDoor = rowSide.edgeR + rowSide.sign * wc / 2;
            const placedSpans = [];
            if (c.openings.length) for (const wall2 of filled[index].walls) {
              const before = filled[index].flats.find((f) => Math.abs(f.s1 - wall2[0]) < 0.01);
              const after = filled[index].flats.find((f) => Math.abs(f.s0 - wall2[1]) < 0.01);
              if (!before || !after) continue;
              const cut = pierCut(
                c.openings,
                alongU ? 0 : 1,
                (wall2[0] + wall2[1]) / 2,
                wc,
                before.s0 + rules.minApartmentWidthM + wc / 2,
                after.s1 - rules.minApartmentWidthM - wc / 2,
                rowSide.sign
              );
              before.s1 = wall2[0] = cut - wc / 2;
              after.s0 = wall2[1] = cut + wc / 2;
            }
            for (const flat of filled[index].flats) {
              const polygon = clip(rowBox(rowSide, flat.s0, flat.s1));
              const reach = polygon ? corridorReach(rowSide, polygon, flat.s0, flat.s1) : null;
              const chosen = chooseDoor(flat, reach);
              const fromHigh = chosen?.fromHigh === true;
              const doorX = !chosen ? null : fromHigh ? [flat.s1 - chosen.s1, flat.s1 - chosen.s0] : [chosen.s0 - flat.s0, chosen.s1 - flat.s0];
              const midDoor = !!(doorX && doorX[0] > 1);
              const env = {
                layout: midDoor ? "wrapped" : "row",
                origin: P(fromHigh ? flat.s1 : flat.s0, rowSide.facadeR),
                ex: fromHigh ? [-sAxis[0], -sAxis[1]] : sAxis,
                ey: rowSide.ey,
                widthM: flat.s1 - flat.s0,
                depthM: depthOfSide(rowSide),
                doorX,
                bedrooms: flat.entry.bedrooms,
                balconyOnFront: true
              };
              const apartment = addFlat(flat.entry, polygon, env, chosen ? { a: P(chosen.s0, rDoor), b: P(chosen.s1, rDoor) } : null, [-rowSide.ey[0], -rowSide.ey[1]]);
              if (apartment) {
                placedSpans.push([flat.s0, flat.s1]);
                rowPlaced.push({ row, rowSide, s0: flat.s0, s1: flat.s1, doorS0: chosen ? chosen.s0 : null, doorS1: chosen ? chosen.s1 : null, apartment, entry: flat.entry, origLayout: env.layout });
              }
            }
            for (const [w0, w1] of filled[index].walls) {
              if (placedSpans.some(([s0, s1]) => Math.abs(s1 - w0) < 0.05 || Math.abs(s0 - w1) < 0.05)) {
                parts.dividerWalls.push(clip(rowBox(rowSide, w0, w1)));
              }
            }
          });
          const CORRIDOR_END_M = 0.35;
          let uL = Math.min(...bays.map((b) => b.q0)), uR = Math.max(...bays.map((b) => b.q1));
          for (const item of rowPlaced) {
            if (item.doorS0 === null) continue;
            uL = Math.min(uL, item.doorS0 - CORRIDOR_END_M);
            uR = Math.max(uR, item.doorS1 + CORRIDOR_END_M);
          }
          if (gables[0]) uL = Sa;
          if (gables[1]) uR = Sb;
          uL = Math.max(Sa, uL);
          uR = Math.min(Sb, uR);
          let spineLo = Sa, spineHi = Sb;
          const groundCuts = [], groundExtraWalls = [], groundRemovedWalls = /* @__PURE__ */ new Set();
          const scoreTaker = (item) => {
            const isVoid = item.entry.target?.kind === "void";
            if (targets && !isVoid && item.entry.target?.weight) {
              const ratio = item.apartment.areaM2 / item.entry.target.weight;
              if (ratio < 0.98) return ratio - 1;
            }
            if (isVoid) return 0;
            return targets && item.entry.target?.weight ? item.apartment.areaM2 / item.entry.target.weight : item.apartment.areaM2 / 1e3;
          };
          for (const [end, lo, hi, cut, hasEndDoor] of [[-1, Sa, uL - wc, uL, endDoor[0]], [1, uR + wc, Sb, uR, endDoor[1]]]) {
            if (hi - lo < 0.5) continue;
            const spans = rowPlaced.filter((item) => item.doorS0 !== null && (end < 0 ? item.s0 <= Sa + 0.05 && item.s1 >= cut - 0.05 : item.s1 >= Sb - 0.05 && item.s0 <= cut + 0.05));
            if (!spans.length) continue;
            const taker = spans.reduce((best, item) => scoreTaker(item) < scoreTaker(best) ? item : best);
            const [r0, r1] = taker.rowSide.sign < 0 ? [c0 - wc, c1] : [c0, c1 + wc];
            const piece = clip(box(lo, hi, r0, r1));
            if (!piece || polygonsArea(piece) < 0.5) continue;
            taker.apartment.polygon = unionAll(t, [taker.apartment.polygon, piece]);
            taker.apartment.areaM2 = polygonsArea(taker.apartment.polygon);
            taker.apartment.flag = facadeFlag(taker.apartment.polygon);
            taker.apartment.env.layout = "wrapped";
            if (end < 0) {
              taker.trimmedLo = cut - wc;
              spineLo = cut;
            } else {
              taker.trimmedHi = cut + wc;
              spineHi = cut;
            }
            const [w0, w1] = end < 0 ? [cut - wc, cut] : [cut, cut + wc];
            const closeWall = clip(box(w0, w1, c0 - wc, c1 + wc));
            if (closeWall) parts.dividerWalls.push(closeWall);
            const opposite = sides.find((s) => s !== taker.rowSide);
            parts.dividerWalls.push(corridorWall(opposite, end < 0 ? Sa : cut, end < 0 ? cut : Sb));
            if (hasEndDoor) {
              const cutBox = clip(box(end < 0 ? Sa : cut, end < 0 ? cut : Sb, r0, r1));
              if (cutBox) groundCuts.push(cutBox);
              if (closeWall) groundRemovedWalls.add(closeWall);
              const gWall = corridorWall(taker.rowSide, end < 0 ? Sa : cut, end < 0 ? cut : Sb);
              if (gWall) groundExtraWalls.push(gWall);
              taker.groundEndDoor = true;
            } else {
              taker.wrappedOnGround = true;
            }
          }
          for (const item of rowPlaced) {
            if (item.groundEndDoor && !item.wrappedOnGround && item.origLayout === "row") {
              item.apartment.envGround = { layout: "row" };
            }
            const wFrom = item.trimmedLo !== void 0 ? item.trimmedLo : Math.max(item.row.from, item.s0 - wc);
            const wTo = item.trimmedHi !== void 0 ? item.trimmedHi : Math.min(item.row.to, item.s1 + wc);
            if (wTo > wFrom + 1e-6) parts.dividerWalls.push(corridorWall(item.rowSide, wFrom, wTo));
          }
          const livingAtEnd = sides[1].pole < sides[0].pole;
          [[gables[0], S0, Sa - wc, Sa - wc / 2, sAxis], [gables[1], S1, Sb + wc, Sb + wc / 2, [-sAxis[0], -sAxis[1]]]].forEach(([present, facadeS, wallS, doorS, ey], end) => {
            if (!present) return;
            const gt = gableTargets[end];
            const entry = gt ? { type: typeForBedrooms(gt.bedrooms !== null ? gt.bedrooms : bedroomsForArea(gt.weight)), bedrooms: gt.bedrooms !== null ? gt.bedrooms : bedroomsForArea(gt.weight), target: gt } : gableEntry;
            const env = {
              layout: "gable",
              origin: P(facadeS, R0),
              ex: rAxis,
              ey,
              widthM: R1 - R0,
              depthM: Math.abs(wallS - facadeS),
              doorX: [rMid - R0 - doorM / 2, rMid - R0 + doorM / 2],
              bedrooms: entry.bedrooms,
              livingAtEnd,
              balconyOnFront: true
            };
            addFlat(
              entry,
              clip(box(facadeS, wallS, R0, R1)),
              env,
              { a: P(doorS, rMid - doorM / 2), b: P(doorS, rMid + doorM / 2) },
              [-ey[0], -ey[1]]
            );
          });
          if (!apartments.length) return failWith("corridor-no-flats", "No corridor flat fits this floor plate.");
          const deadEndM = Math.max(bays[0].uc - spineLo, spineHi - bays[bays.length - 1].uc);
          const maxStairGapM = bays.slice(1).reduce((max, bay, i) => Math.max(max, bay.uc - bays[i].uc), 0);
          const mix = {};
          apartments.forEach((apartment) => {
            mix[apartment.type] = (mix[apartment.type] || 0) + 1;
          });
          const dividerWalls = parts.dividerWalls.filter(Boolean);
          const ground = groundCuts.length || groundExtraWalls.length || groundRemovedWalls.size ? { cut: unionAll(t, groundCuts), walls: groundExtraWalls, dividerWalls: dividerWalls.filter((w) => !groundRemovedWalls.has(w)) } : null;
          return {
            ...parts,
            dividerWalls,
            ground,
            access: "corridor",
            ...balance ? { balance } : {},
            cores: bays.length,
            lift,
            core,
            dilatations: [],
            apartments,
            corridor: {
              lengthM: round2(spineHi - spineLo),
              widthM: cw,
              stairs: bays.length,
              deadEndM: round2(deadEndM),
              maxStairGapM: round2(maxStairGapM),
              rowDepthM: round2(rowDepthM),
              coreSide: coreBasis,
              gables: gables.filter(Boolean).length,
              mix,
              spine: [P(spineLo, rMid), P(spineHi, rMid)],
              stairCentres: bays.map((bay) => P(bay.uc, rMid)),
              endDoors: endDoor,
              corePoint: P(bays[0].uc, coreSide.facadeR)
            },
            garageVRange: [ext.v0 + wall, ext.v1 - wall]
          };
        }
        const KNOWN_DOOR_WITHIN_M = 3;
        const END_DOOR_OFF_M = 3;
        function planDefaultFloorPlans(input, options = {}) {
          const t = T(options);
          if (!t) throw new Error("default-floor-plans: turf is not available");
          const rooms = roomsModule(options);
          const rules = rulesFor(options);
          const yardCore = input._yardCore || null;
          let targets = normaliseTargets(input.unitTargets);
          if (targets && yardCore) targets = targets.slice().reverse();
          const emitRooms = options.emitRooms === true;
          const central = input.drawing ? null : coreModule(options);
          if (central && central.wantsCentralCore(input, rules)) return central.planCoreFloorPlans(input, options);
          const house = input.drawing ? null : houseModule(options);
          if (!yardCore && house && house.wantsHouseLayout(input, rules)) return house.planHouseFloorPlans(input, options);
          const well = central && typeof central.stairWellOf === "function" && !yardCore && !(Array.isArray(input.passages) && input.passages.length) && !(input.stairs && (input.stairs.fixed || input.stairs.count > 1)) ? central.stairWellOf(input.footprint, { ...central.CORE_RULES, ...rules }) : null;
          if (well) {
            const roundWell = central.planCoreFloorPlans({ ...input, stairs: {
              ...input.stairs || {},
              central: { centre: well.centre, axis: well.axis, split: false, lifts: 0, orientation: "long", toilets: false, stairs: 1, well }
            } }, options);
            if (roundWell.floorPlans) return roundWell;
          }
          const warnings = yardCore ? yardCore.warnings.slice() : [];
          if (well) warn(warnings, "stair-well-core-does-not-fit", "notice", `No stair fits round the ${well.widthM} \xD7 ${well.lengthM} m well; it stays an open shaft.`);
          const summary = {
            cores: 0,
            apartmentsPerFloor: 0,
            apartmentAreasM2: [],
            lift: false,
            highRise: false,
            coreM: null,
            frontBasis: null,
            frontEdge: null,
            region: rules.region,
            groundFloorUse: "residential",
            garageLevels: 0,
            rooms: 0
          };
          const fail = () => ({ floorPlans: null, warnings, summary });
          const floors = Number.isInteger(input.floors) ? input.floors : null;
          if (!floors || floors < 1) {
            warn(warnings, "floors-unknown", "error", "The number of storeys is unknown.");
            return fail();
          }
          if (floors > rules.maxFloors) {
            warn(warnings, "too-many-floors", "error", `More than ${rules.maxFloors} storeys are not modelled.`);
            return fail();
          }
          const storeyHeightM = finite(input.storeyHeightM) && input.storeyHeightM > 0 ? input.storeyHeightM : 3;
          if (storeyHeightM < 2.5 || storeyHeightM > 6) {
            warn(warnings, "storey-height-implausible", "error", `A storey height of ${storeyHeightM.toFixed(2)} m is outside 2.5\u20136 m.`);
            return fail();
          }
          const topFloorM = (floors - 1) * storeyHeightM;
          const highRise = topFloorM > rules.highRiseAboveM;
          summary.highRise = highRise;
          const polygons = polygonsOf(input.footprint);
          if (!polygons.length) {
            warn(warnings, "invalid-footprint", "error", "The footprint is not a polygon.");
            return fail();
          }
          if (polygons.length > 1 && !yardCore) warn(warnings, "multipolygon-largest-part", "notice", "Only the largest part of a multi-part footprint is laid out.");
          const outerLngLat = polygons.map((rings) => rings[0]).reduce((best, ring) => {
            const area = Math.abs(ringArea(ring.map((p) => [p[0] * 1e5, p[1] * 1e5])));
            return !best || area > best.area ? { ring, area } : best;
          }, null).ring;
          const anchor = outerLngLat.reduce((s, p) => [s[0] + p[0] / outerLngLat.length, s[1] + p[1] / outerLngLat.length], [0, 0]);
          const frame = makeFrame(anchor[0], anchor[1]);
          const sunSign = anchor[1] >= 0 ? 1 : -1;
          let ringM = cleanRing(outerLngLat.map(frame.toMeters), 0.02);
          if (ringM.length < 3 || Math.abs(ringArea(ringM)) < rules.minFootprintM2) {
            warn(warnings, "invalid-footprint", "error", "The footprint is too small or degenerate.");
            return fail();
          }
          if (ringArea(ringM) < 0) ringM = ringM.slice().reverse();
          const bufferedLngLat = t.buffer(t.polygon([closed(ringM.map(frame.toDegrees))]), -rules.exteriorWallM, { units: "meters" });
          const innerPolygons = polygonsOf(bufferedLngLat).map((rings) => rings.map((ring) => ring.map(frame.toMeters)));
          if (!innerPolygons.length) {
            warn(warnings, "too-small-for-walls", "error", "Too small to hold exterior walls.");
            return fail();
          }
          const neighboursM = (input.neighbours || []).flatMap(polygonsOf).map((rings) => t.polygon(rings.map((ring) => ring.map(frame.toMeters))));
          const edges = ringM.map((a, index) => {
            const b = ringM[(index + 1) % ringM.length];
            const d = unit(vec(a, b));
            const inward = leftNormal(d);
            const lengthM = len(vec(a, b));
            const partyRuns = partyRunsOf(t, a, b, d, inward, lengthM, neighboursM);
            const party = partyRuns.reduce((sum, run) => sum + run[1] - run[0], 0) >= lengthM / 2;
            return { index, a, b, d, inward, lengthM, party, partyRuns, blind: false, sun: sunSign * inward[1] };
          });
          for (const hint of input.blindEdges || []) {
            const edge = matchEdge(edges, hint, frame);
            if (edge) edge.blind = true;
          }
          const exterior = edges.filter((edge) => !edge.party);
          if (!exterior.length) {
            warn(warnings, "no-exterior-edge", "error", "Every edge is a party wall; there is no facade for an entrance.");
            return fail();
          }
          let front = null, frontBasis = "longest";
          if (input.front && Array.isArray(input.front.a) && Array.isArray(input.front.b)) {
            const match = matchEdge(edges, input.front, frame);
            if (match && !match.party) {
              front = match;
              frontBasis = input.front.basis || "user";
              match.blind = false;
            } else if (match) warn(warnings, "front-is-party-wall", "notice", "The chosen front is a party wall; the longest facade is used instead.");
            else warn(warnings, "front-not-found", "notice", "The chosen front does not match an edge of this building; the longest facade is used instead.");
          }
          if (!front) {
            const open = exterior.filter((edge) => !edge.blind);
            front = (open.length ? open : exterior).reduce((best, edge) => edge.lengthM > best.lengthM ? edge : best, (open.length ? open : exterior)[0]);
            front.blind = false;
            if (!input.front) warn(warnings, "front-assumed-longest", "notice", "No street data: the entrance faces the longest facade.");
          }
          let street = front;
          if (yardCore) {
            const match = matchEdge(edges, yardCore.street, frame);
            if (match) street = match;
            frontBasis = yardCore.street.basis || frontBasis;
          }
          summary.frontBasis = frontBasis;
          summary.frontEdge = { a: frame.toDegrees(street.a), b: frame.toDegrees(street.b), lengthM: street.lengthM };
          const axis = finite(input.axisDeg) ? [Math.cos(input.axisDeg * Math.PI / 180), Math.sin(input.axisDeg * Math.PI / 180)] : mainAxis(ringM);
          const frameU = squareTo(axis, front.d), frameV = leftNormal(frameU);
          const toUV = (p) => {
            const r = vec(front.a, p);
            return [r[0] * frameU[0] + r[1] * frameU[1], r[0] * frameV[0] + r[1] * frameV[1]];
          };
          const fromUV = ([u, v]) => add(add(front.a, frameU, u), frameV, v);
          const knownStairs = input.stairs && finite(input.stairs.count) && input.stairs.count >= 1 ? Math.round(input.stairs.count) : null;
          const fixedLift = knownStairs && input.stairs.fixed && typeof input.stairs.lift === "boolean" ? input.stairs.lift : null;
          const knownDoorsUV = knownStairs && Array.isArray(input.stairs.at) ? input.stairs.at.filter((p) => Array.isArray(p)).map((p) => toUV(frame.toMeters(p))) : [];
          if (knownStairs) summary.stairsBasis = knownDoorsUV.length ? "entrances-seen" : "house-numbers";
          const ringUV = ringM.map(toUV);
          const us = ringUV.map((p) => p[0]), vs = ringUV.map((p) => p[1]);
          const observedBalcony = input.observedFacades?.typical?.some((row) => row.bays.some((bay) => bay.kind === "balcony_door" && bay.confidence >= 0.75));
          const margin = rules.balconies || observedBalcony ? 1.7 : 0;
          const umin = Math.min(...us) - margin, umax = Math.max(...us) + margin, vmin = Math.min(...vs) - margin, vmax = Math.max(...vs) + margin;
          const W = umax - umin, H = vmax - vmin;
          if (W - 2 * margin < 1 || H - 2 * margin < 1) {
            warn(warnings, "invalid-footprint", "error", "The footprint is narrower than one metre.");
            return fail();
          }
          const fp = t.polygon([closed(ringUV)]);
          const inner = innerPolygons.length === 1 ? t.polygon(innerPolygons[0].map((ring) => ring.map(toUV))) : t.multiPolygon(innerPolygons.map((rings) => rings.map((ring) => ring.map(toUV))));
          const edgesUV = edges.map((edge) => {
            const a = toUV(edge.a), b = toUV(edge.b), d = unit(vec(a, b));
            return { ...edge, a, b, d, inward: leftNormal(d), isFront: edge.index === street.index };
          });
          const footprintUmin = Math.min(...us), footprintUmax = Math.max(...us), footprintVmin = Math.min(...vs), footprintVmax = Math.max(...vs);
          const usableM2 = polygonsArea(inner);
          if (input.reconstruct && targets?.some((t2) => t2.areaM2 != null)) {
            const unknown = targets.filter((t2) => t2.areaM2 == null && t2.kind === "apartment");
            if (unknown.length) {
              const remaining2 = usableM2 * 0.85 - targets.reduce((sum, t2) => sum + (t2.areaM2 || 0), 0);
              for (const t2 of unknown) t2.weight = Math.max(25, remaining2 / unknown.length);
            }
          }
          const exteriorWalls = differenceOrNull(t, fp, inner);
          const facades = edgesUV.map((edge) => ({
            index: edge.index,
            a: edge.a,
            b: edge.b,
            d: edge.d,
            inward: edge.inward,
            lengthM: edge.lengthM,
            party: edge.party,
            partyRuns: edge.partyRuns,
            blind: edge.blind,
            isFront: edge.isFront,
            sun: edge.sun
          }));
          const observationFrame = (point) => toUV(frame.toMeters(point));
          const groundEvidence = projectFacadeRows(input.observedFacades?.ground, facades, observationFrame);
          const upperEvidence = projectFacadeRows(input.observedFacades?.typical, facades, observationFrame);
          const openings = (input.reconstruct ? upperEvidence.length ? upperEvidence : groundEvidence : []).flatMap((o) => {
            if (o.kind === "window_coverage" || o.confidence < 0.65 || !o.run && !["window", "stair_window", "balcony_door"].includes(o.kind)) return [];
            const f = facades.find((edge) => edge.index === o.facadeIndex);
            const axis2 = Math.abs(f.d[0]) > 0.85 ? 0 : Math.abs(f.d[1]) > 0.85 ? 1 : null;
            if (axis2 === null) return [];
            const ends = (o.run || [o.centre - 0.45, o.centre + 0.45]).map((s) => add(f.a, f.d, s)[axis2]);
            return [{ axis: axis2, side: -Math.sign(f.inward[1 - axis2]), lo: Math.min(...ends), hi: Math.max(...ends), kind: o.kind }];
          });
          const stairWalls = new Set(upperEvidence.filter((o) => o.kind === "stair_window" && o.confidence >= 0.75).map((o) => facades.find((edge) => edge.index === o.facadeIndex)).filter((f) => Math.abs(f.inward[1]) > 0.85).map((f) => f.isFront || f.inward[1] > 0 ? "street" : "yard"));
          const stairWall = input.reconstruct && !yardCore && !input.stairs?.fixed && stairWalls.size === 1 ? [...stairWalls][0] : null;
          const passageBandsUV = passageBands(input.passages, (p) => toUV(frame.toMeters(p)));
          const passageBlock = passageBandsUV.length ? unionAll(t, passageBandsUV.map((band) => bandArea(t, band, band.widthM))) : null;
          const inPassage = (feature) => {
            const hit = passageBlock && intersectOrNull(t, passageBlock, feature);
            return !!hit && polygonsArea(hit) > 0.1;
          };
          if (passageBandsUV.length) summary.passages = passageBandsUV.length;
          const decision = yardCore ? { ...yardCore.decision } : decideAccess(
            input.drawing ? { ...rules, access: input.drawing.access } : rules,
            Math.min(footprintUmax - footprintUmin, footprintVmax - footprintVmin) - 2 * rules.exteriorWallM
          );
          let coreSide = null, yardMode = false;
          if (decision.access === "corridor" && !yardCore) {
            if (targets) {
              for (const target of targets) if (target.at) target.atUV = toUV(frame.toMeters(target.at));
            }
            const corridorInput = {
              t,
              rules: stairWall ? { ...rules, coreSide: stairWall } : rules,
              openings,
              inner,
              edgesUV,
              facades,
              front,
              frameUV: { u: frameU, v: frameV },
              stairCount: knownStairs,
              doors: knownDoorsUV,
              sunSign,
              storeyHeightM,
              floors,
              highRise,
              targets,
              reconstruct: input.reconstruct,
              // targets
              ext: { u0: footprintUmin, u1: footprintUmax, v0: footprintVmin, v1: footprintVmax },
              facadeRun: rooms ? rooms.facadeRun : null,
              inPassage,
              runInside: rooms ? rooms.runInside : null,
              fixedLift,
              // The building's corridor and stairs as laid out on another storey: kept where they are.
              fixed: knownStairs && input.stairs.fixed && input.stairs.corridor ? {
                spine: input.stairs.corridor.spine.map((p) => toUV(frame.toMeters(p))),
                centres: input.stairs.corridor.centres.map((p) => toUV(frame.toMeters(p))),
                endDoors: input.stairs.corridor.endDoors || null,
                corePoint: input.stairs.corridor.corePoint ? toUV(frame.toMeters(input.stairs.corridor.corePoint)) : null
              } : null
            };
            if (input.drawing) {
              const uv = (p) => toUV(frame.toMeters(p));
              corridorInput.drawing = {
                stairCores: input.drawing.stairCores.map(uv),
                corridor: input.drawing.corridor?.map(uv),
                apartmentDividers: input.drawing.apartmentDividers.map(uv)
              };
            }
            let corridorParts = planCorridorParts(corridorInput);
            const b = corridorParts.balance;
            if (!input.drawing && !corridorInput.fixed && b && b.lo > 0 && b.hi > 0 && Math.abs(b.lo / b.hi - 1) > 0.05) {
              const loDepthM = Math.min(b.spanM - b.minHiM, Math.max(b.minLoM, b.spanM * b.lo / (b.lo + b.hi)));
              const shifted = planCorridorParts({ ...corridorInput, loDepthM });
              if (!shifted.error) corridorParts = shifted;
            }
            if (!corridorParts.error) {
              const rowM = corridorParts.corridor.rowDepthM;
              if (rowM > rules.deepCorridorRowM) warn(warnings, "deep-corridor-rows", "notice", `Each corridor row is ${Math.round(rowM)} m deep; rooms far from the facade get little daylight.`);
              return finish(corridorParts);
            }
            if (input.drawing) {
              warn(warnings, corridorParts.error.code, "error", corridorParts.error.message);
              return fail();
            }
            warn(warnings, corridorParts.error.code, "notice", `${corridorParts.error.message} The layout uses point access instead.`);
            decision.fallback = corridorParts.error.code;
          }
          const capacity = input.stairs?.landingCapacity ?? rules.landingCapacity;
          const compact = input.reconstruct && (capacity === 3 || capacity === 4);
          const reserve = compact && (input.stairs?.reserveDepthM ?? rules.reserveDepthM);
          if (compact && !input.stairs?.fixed && footprintVmax - footprintVmin < 11.99) return fail();
          if (yardCore) coreSide = { ...yardCore.coreSide };
          else {
            coreSide = decideCoreSide(rules, [-front.inward[0], -front.inward[1]], sunSign, frontBasis);
            if (stairWall) coreSide = { ...coreSide, side: stairWall, basis: "observed" };
            else if (compact && rules.coreSide === "auto") coreSide = { side: "yard", basis: "inward-landing" };
            if (coreSide.side === "yard") {
              const yard = exterior.filter((edge) => !edge.blind && edge.lengthM >= 3 && edge.inward[0] * front.inward[0] + edge.inward[1] * front.inward[1] < -Math.cos(30 * Math.PI / 180)).reduce((best, edge) => !best || edge.lengthM > best.lengthM ? edge : best, null);
              if (yard) {
                const degrees = (edge) => ({ a: frame.toDegrees(edge.a), b: frame.toDegrees(edge.b) });
                const yardPass = planDefaultFloorPlans({
                  ...input,
                  front: { ...degrees(yard), basis: "yard" },
                  _yardCore: { street: { ...degrees(front), basis: frontBasis }, coreSide, decision, warnings }
                }, options);
                if (yardPass.floorPlans) return yardPass;
                coreSide = { ...coreSide, side: "street", basis: "yard-core-does-not-fit" };
                warn(warnings, "yard-core-does-not-fit", "notice", "The street is sunny, but no stair core fits on the yard facade; it stands on the street facade.");
              } else {
                coreSide = { ...coreSide, side: "street", basis: "no-yard-facade" };
                warn(warnings, "no-yard-facade", "notice", "The street is sunny, but no open facade faces the yard; the stair core stands on the street facade.");
              }
            }
          }
          yardMode = coreSide.side === "yard";
          summary.coreSide = coreSide.side;
          summary.coreSideBasis = coreSide.basis;
          let cores = Math.max(1, Math.min(rules.maxCores, Math.ceil(usableM2 / (2 * rules.maxApartmentM2))));
          if (targets) cores = Math.ceil(targets.length / (compact ? capacity : 2));
          else if (compact) cores = Math.max(1, Math.round(usableM2 / (capacity * 76 + 35)));
          if (knownStairs) cores = knownStairs;
          const lift = fixedLift !== null ? fixedLift : wantsLift(rules, floors, cores, highRise, targets ? targets.length : (compact ? capacity : 2) * cores);
          const core = coreDimensions(storeyHeightM, rules, lift, highRise);
          if (compact) {
            const minimum = 2 * (rules.apartmentDoorM + 0.55) + (reserve || 0);
            if (reserve) summary.reserveDepthM = reserve;
            const extra = Math.max(0, minimum - core.landingM);
            core.depthM += extra;
            core.landingM += extra;
            summary.landingCapacity = capacity;
          }
          summary.lift = lift;
          summary.coreM = [round2(core.widthM), round2(core.depthM)];
          if (highRise) warn(warnings, "high-rise", "notice", `The top floor lies ${Math.round(topFloorM)} m up, above ${rules.highRiseAboveM} m: a protected stair with a fire lobby and a firefighting lift are assumed.`);
          const noCoreFits = (detail) => {
            warn(
              warnings,
              "core-does-not-fit",
              "error",
              `Too small to fit a minimum ${lift ? "stair and lift" : "stair"} core of ${summary.coreM[0]} \xD7 ${summary.coreM[1]} m behind the front facade.`,
              { coreM: summary.coreM, cores, ...detail }
            );
            return fail();
          };
          const spans = edgesUV.filter((edge) => !edge.blind && edge.inward[1] > Math.cos(30 * Math.PI / 180)).flatMap((edge) => rooms.freeRuns(edge, [0, edge.lengthM], core.widthM).map(([s0, s1]) => {
            const ends = [add(edge.a, edge.d, s0), add(edge.a, edge.d, s1)];
            const [p, q] = ends[0][0] <= ends[1][0] ? ends : [ends[1], ends[0]];
            return {
              index: edge.index,
              from: p[0],
              to: q[0],
              length: q[0] - p[0],
              vAt: (u) => p[1] + (u - p[0]) * (q[1] - p[1]) / Math.max(1e-9, q[0] - p[0])
            };
          })).sort((a, b) => a.from - b.from);
          const frontLengthM = spans.reduce((sum, span) => sum + span.length, 0);
          if (!spans.length) return noCoreFits({ frontLengthM });
          const byFrontage = Math.max(1, Math.floor(frontLengthM / (core.widthM + 2 * rules.minApartmentWidthM)));
          if (cores > byFrontage && !knownStairs) {
            cores = byFrontage;
            if (targets) warn(warnings, "unit-targets-limited-by-frontage", "notice", `The street facade takes ${cores} core(s): ${Math.min(targets.length, 2 * cores)} of ${targets.length} known flats fit.`);
            else warn(warnings, "cores-limited-by-frontage", "notice", `The street facade takes ${cores} core(s); apartments run larger than ${rules.maxApartmentM2} m\xB2.`);
          }
          let groups = null, bounds = null, desiredU = null;
          if (targets) {
            groups = [];
            if (!compact && Math.ceil(targets.length / 2) >= cores) for (let i = 0; i < targets.length && groups.length < cores; i += 2) groups.push(targets.slice(i, i + 2));
            else for (let k = 0; k < cores; k++) groups.push(targets.slice(Math.floor(targets.length * k / cores), Math.floor(targets.length * (k + 1) / cores)));
            if (compact && yardMode) for (const group of groups) {
              for (const i of group.length === 4 ? [0, 2] : group.length === 3 ? [0] : []) {
                if (!group[i].side && !group[i + 1].side && group[i].weight > group[i + 1].weight) {
                  [group[i], group[i + 1]] = [group[i + 1], group[i]];
                }
              }
            }
            const coreA = core.widthM * core.depthM;
            const innerStrip = stripArea(inner, 0);
            const areaLeftOf = (u) => innerStrip(umin - 1, u);
            const uAtArea = (area) => {
              let lo = footprintUmin, hi = footprintUmax;
              for (let i = 0; i < 40; i++) {
                const mid = (lo + hi) / 2;
                if (areaLeftOf(mid) < area) lo = mid;
                else hi = mid;
              }
              return (lo + hi) / 2;
            };
            const weights = groups.map((group) => group.reduce((sum, target) => sum + target.weight, 0) + coreA);
            const total = weights.reduce((sum, w) => sum + w, 0);
            const cum = [0];
            weights.forEach((w) => cum.push(cum[cum.length - 1] + w / total * usableM2));
            bounds = cum.map((area, i) => i === 0 ? footprintUmin : i === groups.length ? footprintUmax : uAtArea(area));
            desiredU = groups.map((group, k) => {
              const segA = cum[k + 1] - cum[k];
              const weight = (list) => list.reduce((sum, target) => sum + target.weight, 0);
              const share = group.length >= 2 ? weight(group.slice(0, Math.ceil(group.length / 2))) / weight(group) : 0.5;
              return uAtArea(cum[k] + share * Math.max(0, segA - coreA) + coreA / 2);
            });
          }
          if (knownStairs && knownDoorsUV.length) {
            const cos30 = Math.cos(30 * Math.PI / 180);
            const nearLongFacade = (p) => edgesUV.some((edge) => Math.abs(edge.d[0]) > cos30 && (() => {
              const ab = vec(edge.a, edge.b), l2 = ab[0] * ab[0] + ab[1] * ab[1];
              const s = Math.max(0, Math.min(1, ((p[0] - edge.a[0]) * ab[0] + (p[1] - edge.a[1]) * ab[1]) / l2));
              return Math.hypot(p[0] - edge.a[0] - s * ab[0], p[1] - edge.a[1] - s * ab[1]) < 3;
            })());
            const along = input.stairs.fixed ? knownDoorsUV : knownDoorsUV.filter(nearLongFacade);
            if (along.length) {
              const nominal = desiredU || Array.from({ length: cores }, (_, i) => footprintUmin + (i + 0.5) * (footprintUmax - footprintUmin) / cores);
              const doorsU = doorSlots(nominal, along.map((p) => p[0]));
              const measured = knownDoorsUV.slice(0, input.stairs.photographed || 0).map((p) => p[0]);
              desiredU = doorsU.map((u, k) => u === null ? nominal[k] : desiredU && !input.stairs.fixed && !input.stairs.verified && !measured.includes(u) && !(groups && groups[k]?.length <= 1) ? Math.min(u + KNOWN_DOOR_WITHIN_M, Math.max(u - KNOWN_DOOR_WITHIN_M, desiredU[k])) : u);
            } else summary.stairsBasis = "house-numbers";
          }
          if (input.reconstruct && !knownDoorsUV.length && !input.stairs?.fixed) {
            const columns = upperEvidence.flatMap((o) => {
              const f = facades.find((edge) => edge.index === o.facadeIndex);
              return o.kind === "stair_window" && o.confidence >= 0.75 && f.inward[1] > 0.85 ? [add(f.a, f.d, o.centre)[0]] : [];
            });
            if (columns.length && columns.length <= cores) {
              const nominal = desiredU || Array.from({ length: cores }, (_, i) => footprintUmin + (i + 0.5) * (footprintUmax - footprintUmin) / cores);
              desiredU = doorSlots(nominal, columns).map((u, k) => u ?? nominal[k]);
            }
          }
          const coreDepthM = core.depthM + (yardMode ? rules.coreWallM : 0);
          const coreOuter = (uc, vFront) => rect(t, uc - core.widthM / 2, uc + core.widthM / 2, vFront, vFront + coreDepthM);
          let avoidPassage = !!passageBlock;
          const plateKey = options.stairFits && JSON.stringify(polygonsOf(inner));
          if (plateKey && !options.stairFits.has(plateKey)) options.stairFits.set(plateKey, /* @__PURE__ */ new Map());
          const fitsOnPlate = options.stairFits?.get(plateKey);
          const fits = (feature) => {
            const key = fitsOnPlate && JSON.stringify(polygonsOf(feature));
            let inside = fitsOnPlate?.get(key);
            if (inside === void 0) {
              const clip = intersectOrNull(t, inner, feature);
              inside = !!clip && polygonsArea(clip) >= 0.995 * polygonsArea(feature);
              fitsOnPlate?.set(key, inside);
            }
            return inside && !(avoidPassage && inPassage(feature));
          };
          const placed = [];
          const fixedCoresUV = knownStairs && input.stairs.fixed && knownDoorsUV.length === cores ? knownDoorsUV.slice().sort((a, b) => a[0] - b[0]) : null;
          for (let k = 0; k < cores; k++) {
            const target = frontLengthM * (k + 0.5) / cores;
            let offset = 0, home = spans[spans.length - 1], local = home.length / 2;
            for (const span of spans) {
              if (target <= offset + span.length) {
                home = span;
                local = target - offset;
                break;
              }
              offset += span.length;
            }
            if (desiredU) {
              const u = desiredU[k];
              home = spans.reduce((best, span) => {
                const d = u < span.from ? span.from - u : u > span.to ? u - span.to : 0;
                return !best || d < best.d ? { span, d } : best;
              }, null).span;
              local = Math.min(home.length, Math.max(0, u - home.from));
            }
            const minU = placed.length ? placed[placed.length - 1].uc + core.widthM + 1 : -Infinity;
            let found = null;
            if (fixedCoresUV && fixedCoresUV[k] && fixedCoresUV[k][0] >= minU - 1e-9) {
              const [u, v] = fixedCoresUV[k];
              for (let step = 0; step <= (input.drawing ? 0 : 20) && !found; step++) {
                const vFront = input.drawing ? v - core.depthM / 2 : v + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 0.1;
                if (fits(coreOuter(u, vFront))) found = { k, uc: u, vFront, edgeIndex: home.index };
              }
            }
            if (input.drawing && !found) return noCoreFits({ segment: k, frontLengthM });
            const stepM = desiredU ? 0.1 : 0.5;
            const deadGapLimit = groups && groups[k]?.length <= 1 ? 2.2 : 1.5;
            const hasDeadEndGap = (u) => {
              const leftGap = u - core.widthM / 2 - (footprintUmin + rules.exteriorWallM);
              const rightGap = footprintUmax - rules.exteriorWallM - (u + core.widthM / 2);
              return leftGap > 0.2 && leftGap < deadGapLimit || rightGap > 0.2 && rightGap < deadGapLimit;
            };
            for (const span of found ? [] : [home, ...spans.filter((span2) => span2 !== home)]) {
              const lo = span.from + core.widthM / 2, hi = span.to - core.widthM / 2;
              if (hi < lo - 1e-9 || hi < minU - 1e-9) continue;
              const centre = Math.min(hi, Math.max(lo, minU, span === home ? span.from + local : lo));
              const rawCandidates = [centre];
              for (let step = stepM; step <= hi - lo + 1e-9; step += stepM) rawCandidates.push(centre + step, centre - step);
              const valid = rawCandidates.filter((u) => u >= lo - 1e-9 && u <= hi + 1e-9 && u >= minU - 1e-9);
              const candidates = hasDeadEndGap(centre) ? [...valid.filter((u) => !hasDeadEndGap(u)), ...valid.filter(hasDeadEndGap)] : valid;
              for (const u of candidates) {
                const vFront = Math.max(span.vAt(u - core.widthM / 2), span.vAt(u + core.widthM / 2)) + rules.exteriorWallM;
                if (fits(coreOuter(u, vFront))) {
                  found = { k, uc: u, vFront, edgeIndex: span.index };
                  break;
                }
              }
              if (found) break;
            }
            if (!found && avoidPassage) {
              avoidPassage = false;
              warn(warnings, "core-in-passage", "notice", "No stair core fits clear of the building passage; a core stands across it.");
              placed.length = 0;
              k = -1;
              continue;
            }
            if (!found) return noCoreFits({ segment: k, frontLengthM });
            if (compact && yardMode && !fixedCoresUV && !openings.some((o) => o.kind === "stair_window" && o.side < 0)) {
              const group = groups?.[k];
              const near = group?.length === 4 ? group[0].weight + group[2].weight : 1;
              const far = group?.length === 4 ? group[1].weight + group[3].weight : 1;
              const balance = Math.max(-1.3, Math.min(1.3, (near / (near + far) - 0.5) * (footprintVmax - footprintVmin - (reserve || 0)) + 0.6));
              const inset = (footprintVmin + footprintVmax) / 2 + balance - core.depthM + core.landingM / 2;
              if (inset > found.vFront + 0.5 && fits(coreOuter(found.uc, inset))) found.vFront = inset;
            }
            placed.push(found);
          }
          placed.forEach((block, i) => {
            block.s0 = i === 0 ? footprintUmin : (placed[i - 1].uc + block.uc) / 2;
            block.s1 = i === placed.length - 1 ? footprintUmax : (block.uc + placed[i + 1].uc) / 2;
          });
          if (bounds) {
            const cut = (i) => Math.min(placed[i].uc - core.widthM / 2 - 0.5, Math.max(placed[i - 1].uc + core.widthM / 2 + 0.5, bounds[i]));
            placed.forEach((block, i) => {
              if (i > 0) block.s0 = cut(i);
              if (i < placed.length - 1) block.s1 = cut(i + 1);
            });
          }
          for (let i = 1; i < placed.length && openings.length; i++) {
            const a = placed[i - 1], b = placed[i], margin2 = core.widthM / 2 + rules.minApartmentWidthM;
            a.s1 = b.s0 = pierCut(openings, 0, b.s0, rules.dilatationWallM, a.uc + margin2, b.uc - margin2);
          }
          summary.coreCentres = placed.map((block) => frame.toDegrees(fromUV([block.uc, block.vFront])));
          const coreWalls = [], coreOpenings = [], coreCuts = [], entranceOpenings = [], entranceCuts = [];
          const voids = [], landings = [], stairs = [], coreRailings = [], blocks = [], coreRects = [];
          const entranceHeightM = Math.min(rules.entranceHeightM, storeyHeightM - rules.slabThicknessM - 0.3);
          const streetUV = edgesUV.find((edge) => edge.isFront);
          for (const { k, uc, vFront, edgeIndex, s0, s1 } of placed) {
            const D = core.depthM;
            const built = yardMode ? coreParts(t, rules, core, storeyHeightM, lift, uc, (x, y) => [x, vFront + D - y], (x02, x12, y0, y1) => rect(t, x02, x12, vFront + D - y1, vFront + D - y0)) : coreParts(t, rules, core, storeyHeightM, lift, uc, (x, y) => [x, vFront + y], (x02, x12, y0, y1) => rect(t, x02, x12, vFront + y0, vFront + y1));
            coreWalls.push(...built.walls);
            coreOpenings.push(...built.openings);
            coreCuts.push(...built.cuts);
            voids.push(...built.voids);
            landings.push(...built.landings);
            stairs.push(...built.stairs);
            coreRailings.push(...built.railings);
            coreRects.push(yardMode ? coreOuter(uc, vFront) : built.rect);
            const { x0, x1 } = built;
            const glazedDoor = (a, b, depthM2) => ({ kind: "glazedDoor", a, b, depthM: depthM2, sillM: 0, heightM: entranceHeightM, room: "entrance" });
            const enter = (opening) => {
              entranceOpenings.push(opening);
              entranceCuts.push(strip(t, opening.a, opening.b, opening.depthM + 0.06));
            };
            if (yardMode) {
              coreWalls.push(rect(t, x0 - rules.coreWallM, x1 + rules.coreWallM, vFront + D, vFront + D + rules.coreWallM));
              const doorV = vFront + D + rules.coreWallM / 2;
              enter(glazedDoor([uc - rules.entranceDoorM / 2, doorV], [uc + rules.entranceDoorM / 2, doorV], rules.coreWallM));
              const half = rules.entranceDoorM / 2;
              const along = Math.abs(streetUV.d[0]) > 0.3 ? (uc - streetUV.a[0]) / streetUV.d[0] : streetUV.lengthM / 2;
              const centre = add(add(streetUV.a, streetUV.d, Math.min(streetUV.lengthM - half - 0.1, Math.max(half + 0.1, along))), streetUV.inward, rules.exteriorWallM / 2);
              enter(glazedDoor(add(centre, streetUV.d, -half), add(centre, streetUV.d, half), rules.exteriorWallM));
            } else {
              const doorV = vFront - rules.exteriorWallM / 2;
              enter(glazedDoor([uc - rules.entranceDoorM / 2, doorV], [uc + rules.entranceDoorM / 2, doorV], rules.exteriorWallM));
            }
            blocks.push({
              k,
              uc,
              s0,
              s1,
              x0,
              x1,
              edgeIndex,
              backY: vFront + coreDepthM,
              hallY0: vFront,
              doorY0: yardMode ? vFront + D - core.landingM : vFront,
              doorY1: yardMode ? vFront + D : vFront + core.landingM
            });
          }
          const dilatations = placed.slice(1).map(({ s0 }) => intersectOrNull(t, inner, rect(t, s0 - rules.dilatationWallM / 2, s0 + rules.dilatationWallM / 2, vmin - 1, vmax + 1))).filter(Boolean);
          let remaining = inner;
          for (const block of blocks) remaining = differenceOrNull(t, remaining, rect(t, block.x0 - rules.coreWallM, block.x1 + rules.coreWallM, block.hallY0, block.backY));
          for (const wall of dilatations) remaining = differenceOrNull(t, remaining, wall);
          const apartments = [], dividerWalls = [], apartmentDoors = [], apartmentDoorCuts = [];
          for (const block of blocks) {
            const half = rules.apartmentWallM / 2;
            const split = block.split = pierCut(openings, 0, block.uc, 2 * half, block.x0 + half, block.x1 - half);
            const divider = intersectOrNull(t, inner, rect(t, split - half, split + half, block.backY, vmax + 1));
            const segment = rect(t, block.s0, block.s1, vmin - 1, vmax + 1);
            const inSegment = intersectOrNull(t, remaining, segment);
            const left = intersectOrNull(t, inSegment, rect(t, block.s0, split - half, vmin - 1, vmax + 1));
            const right = intersectOrNull(t, inSegment, rect(t, split + half, block.s1, vmin - 1, vmax + 1));
            const areaL = left ? polygonsArea(left) : 0, areaR = right ? polygonsArea(right) : 0;
            const besideCore = (side) => {
              const clip = intersectOrNull(t, side, rect(t, block.s0, block.s1, block.hallY0, block.backY));
              return clip ? uExtent(clip) : 0;
            };
            const wideEnough = (side) => {
              const w = besideCore(side);
              return w === 0 || w >= rules.minApartmentWidthM;
            };
            const group = groups ? groups[block.k] : null;
            const minA = group ? 8 : rules.minApartmentM2;
            const two = (!group || group.length === 2) && left && right && areaL >= minA && areaR >= minA && wideEnough(left) && wideEnough(right);
            const withTarget = (apartment, target) => target ? { ...apartment, target } : apartment;
            const doors = group ? group.length : capacity;
            if (compact && (doors >= 3 || two)) {
              if (!left || !right || doors > 4) return fail();
              const behind = intersectOrNull(t, inner, rect(t, split - half, split + half, vmin - 1, block.hallY0));
              if (behind) dividerWalls.push(behind);
              if (divider) dividerWalls.push(divider);
              let index = 0;
              for (const [side, polygon, pair] of [["left", left, doors >= 3], ["right", right, doors === 4]]) {
                const pieces = [];
                if (pair && reserve && yardMode && group?.[index]?.areaM2 && group[index + 1]?.areaM2) {
                  const near = block.doorY0 + rules.apartmentDoorM + 0.35;
                  const far = block.doorY1 - rules.apartmentDoorM - 0.35;
                  const clip = (a, b) => intersectOrNull(t, polygon, rect(t, block.s0, block.s1, a, b));
                  const bay = clip(near + 2 * half, far - 2 * half);
                  if (!bay || bay.geometry.type !== "Polygon") return fail();
                  dividerWalls.push(clip(near, near + 2 * half), clip(far - 2 * half, far));
                  apartments.push({
                    block,
                    side,
                    part: 2,
                    polygon: bay,
                    areaM2: polygonsArea(bay),
                    target: { kind: "void", id: "reserve-" + block.k + "-" + side }
                  });
                  pieces.push(clip(vmin - 1, near), clip(far, vmax + 1));
                } else if (pair) {
                  const centre = (block.doorY0 + block.doorY1) / 2;
                  const sign = side === "left" ? -1 : 1;
                  const cheek = sign < 0 ? block.x0 - rules.coreWallM : block.x1 + rules.coreWallM;
                  const x = cheek + sign * (1.45 + half);
                  const start = footprintVmin + rules.exteriorWallM, end = footprintVmax - rules.exteriorWallM;
                  const fraction = group ? group[index].weight / (group[index].weight + group[index + 1].weight) : 0.5;
                  const nominal = start + (end - start) * Math.max(0.35, Math.min(0.65, fraction));
                  const aim = yardMode ? centre : Math.min(block.backY - 0.25, nominal + 0.6);
                  const y = pierCut(openings, 1, aim, 2 * half, start + 3.5, end - 3.5, sign);
                  const turn = Math.abs(y - centre) > 0.22;
                  const cut = (shift) => {
                    const low = Math.min(centre, y) + shift, high = Math.max(centre, y) + shift;
                    if (!turn) return rect(t, block.s0, block.s1, vmin - 1, centre + shift);
                    const left2 = y > centre === sign < 0;
                    const joint = x + (left2 ? shift : -shift);
                    if (joint <= block.s0 || joint >= block.s1) return null;
                    return unionAll(t, [
                      rect(t, block.s0, block.s1, vmin - 1, low),
                      rect(t, left2 ? block.s0 : joint, left2 ? joint : block.s1, low - 0.1, high)
                    ]);
                  };
                  const near = cut(-half), far = cut(half);
                  if (!near || !far) return fail();
                  const before = intersectOrNull(t, polygon, near), after = differenceOrNull(t, polygon, far);
                  const wall = intersectOrNull(t, polygon, differenceOrNull(t, far, near));
                  if (!wall) return fail();
                  dividerWalls.push(wall);
                  pieces.push(before, after);
                } else pieces.push(polygon);
                for (const [part, piece] of pieces.entries()) {
                  if (!piece || piece.geometry.type !== "Polygon" || polygonsArea(piece) < minA) return fail();
                  apartments.push(withTarget({ block, side, part, polygon: piece, areaM2: polygonsArea(piece) }, group?.[index++]));
                }
              }
            } else if (two) {
              if (divider) {
                dividerWalls.push(divider);
                remaining = differenceOrNull(t, remaining, divider);
              }
              apartments.push(withTarget({ block, side: "left", polygon: left, areaM2: areaL }, group && group[0]), withTarget({ block, side: "right", polygon: right, areaM2: areaR }, group && group[1]));
            } else if (inSegment && polygonsArea(inSegment) >= minA) {
              apartments.push(withTarget({ block, side: "whole", polygon: inSegment, areaM2: polygonsArea(inSegment) }, group && group[0]));
              if (!group) warn(warnings, "single-apartment-per-core", "notice", "Too narrow for two apartments beside the core; one apartment per floor.");
            } else {
              warn(
                warnings,
                "no-room-for-apartments",
                "error",
                `Only ${Math.round(inSegment ? polygonsArea(inSegment) : 0)} m\xB2 remain beside the core; no apartment of ${rules.minApartmentM2} m\xB2 fits.`
              );
              return fail();
            }
            for (const apartment of apartments.filter((apartment2) => apartment2.block === block)) {
              const onLeft = apartment.side !== "right";
              const wallX = onLeft ? block.x0 - rules.coreWallM / 2 : block.x1 + rules.coreWallM / 2;
              let y0 = apartment.part === 2 ? (block.doorY0 + block.doorY1 - rules.apartmentDoorM) / 2 : apartment.part === 1 ? block.doorY1 - rules.apartmentDoorM - 0.15 : block.doorY0 + (compact ? 0.15 : 0.35), y1 = y0 + rules.apartmentDoorM;
              if (y1 > block.doorY1 - 0.05 + 1e-6) continue;
              const besideX = wallX + (onLeft ? -1 : 1) * (rules.coreWallM / 2 + 0.05);
              const run = rooms ? rooms.runInside(apartment.polygon, [besideX, block.doorY0], [besideX, block.doorY1]) : [0, block.doorY1 - block.doorY0];
              if (!run) continue;
              if (run[0] > y0 - block.doorY0 + 0.01 || run[1] < y1 - block.doorY0 - 0.01) {
                y0 = block.doorY0 + run[0] + 0.1;
                y1 = y0 + rules.apartmentDoorM;
                if (y1 > block.doorY0 + run[1] + 0.01) continue;
              }
              const into = swingInto(t, apartment.polygon, [wallX, y1], [onLeft ? -1 : 1, 0], rules.apartmentDoorM);
              const door = {
                kind: "door",
                a: [wallX, y0],
                b: [wallX, y1],
                depthM: rules.coreWallM,
                sillM: 0,
                heightM: rules.doorHeightM,
                hinge: [wallX, y1],
                openTip: add([wallX, y1], into, rules.apartmentDoorM),
                room: apartment.part === 2 ? "storage" : "apartment"
              };
              apartmentDoors.push(door);
              apartment.entryPoint = [besideX, (y0 + y1) / 2];
              apartmentDoorCuts.push(strip(t, door.a, door.b, rules.coreWallM + 0.06));
            }
          }
          if (compact && apartments.some((a) => !a.entryPoint)) return fail();
          const depthM = footprintVmax - blocks[0].hallY0;
          if (depthM > rules.deepFloorPlateM) warn(warnings, "deep-floor-plate", "notice", `The floor plate is ${Math.round(depthM)} m deep; rooms in the middle get little daylight.`);
          for (const apartment of apartments) {
            const block = apartment.block, right = apartment.side === "right";
            apartment.unitId = `core-${block.k + 1}-${apartment.side}`;
            if (apartment.part != null) apartment.unitId += "-" + (apartment.part + 1);
            apartment.env = {
              ...compact ? { layout: "wrapped", landingFlat: true, landingPart: apartment.part } : {},
              side: apartment.side,
              door: apartment.entryPoint,
              coreSideU: right ? block.x1 + rules.coreWallM : block.x0 - rules.coreWallM,
              dividerU: right ? block.split + rules.apartmentWallM / 2 : block.split - rules.apartmentWallM / 2,
              farU: right ? block.s1 : block.s0,
              vFront: block.hallY0,
              backY: block.backY,
              vb: footprintVmax - rules.exteriorWallM,
              doorNearU: block.uc,
              ...apartment.target ? { bedrooms: apartment.target.bedrooms } : {}
              // the register's bedrooms, or null
            };
          }
          let ground = null;
          if (yardMode) {
            const passages = [], passageWalls = [];
            for (const block of blocks) {
              const outer = [block.x0 - rules.coreWallM - rules.apartmentWallM, block.x1 + rules.coreWallM + rules.apartmentWallM];
              const passage = intersectOrNull(t, inner, rect(t, block.x0 - rules.coreWallM, block.x1 + rules.coreWallM, block.backY, vmax + 1));
              const walled = intersectOrNull(t, inner, rect(t, outer[0], outer[1], block.backY, vmax + 1));
              if (!passage || !walled) continue;
              passages.push(walled);
              for (const [w0, w1] of [[outer[0], block.x0 - rules.coreWallM], [block.x1 + rules.coreWallM, outer[1]]]) {
                const wall = intersectOrNull(t, fp, rect(t, w0, w1, block.backY - 0.05, vmax + 1));
                if (wall) passageWalls.push(wall);
              }
              for (const apartment of apartments.filter((apartment2) => apartment2.block === block && apartment2.side !== "whole")) {
                apartment.envGround = { dividerU: apartment.side === "right" ? outer[1] : outer[0] };
              }
            }
            const cut = unionAll(t, passages);
            ground = {
              cut,
              walls: passageWalls,
              dividerWalls: dividerWalls.map((wall) => cut ? differenceOrNull(t, wall, cut) : wall).filter(Boolean)
            };
          }
          return finish({
            access: "point",
            cores,
            lift,
            core,
            coreWalls,
            coreOpenings,
            coreCuts,
            entranceOpenings,
            entranceCuts,
            voids,
            landings,
            stairs,
            coreRailings,
            coreRects,
            dividerWalls,
            dilatations,
            apartments,
            apartmentDoors,
            apartmentDoorCuts,
            ground,
            garageVRange: [blocks[0].hallY0, footprintVmax - rules.exteriorWallM]
          });
          function finish(parts, outlines = options.deferRooms === true, omitRooms = false) {
            const before = warnings.length;
            const {
              cores: cores2,
              lift: lift2,
              core: core2,
              coreWalls: coreWalls2,
              coreOpenings: coreOpenings2,
              coreCuts: coreCuts2,
              entranceOpenings: entranceOpenings2,
              entranceCuts: entranceCuts2,
              voids: voids2,
              landings: landings2,
              stairs: stairs2,
              coreRailings: coreRailings2,
              coreRects: coreRects2,
              dividerWalls: dividerWalls2,
              dilatations: dilatations2,
              apartments: apartments2,
              apartmentDoors: apartmentDoors2,
              apartmentDoorCuts: apartmentDoorCuts2
            } = parts;
            const corridor = parts.access === "corridor" ? parts.corridor : null;
            summary.lift = lift2;
            summary.coreM = [round2(core2.widthM), round2(core2.depthM)];
            summary.access = parts.access;
            summary.accessBasis = decision.basis;
            summary.plateDepthM = decision.plateDepthM;
            if (decision.fallback) summary.accessFallback = decision.fallback;
            summary.flaggedFlats = apartments2.filter((apartment) => apartment.flag).length;
            if (targets) {
              const placedIds = new Set(apartments2.filter((apartment) => apartment.target).map((apartment) => apartment.target.id));
              summary.unplacedTargets = targets.filter((target) => !placedIds.has(target.id)).map((target) => target.id);
              if (summary.unplacedTargets.length) warn(warnings, "unit-targets-not-placed", "notice", `${summary.unplacedTargets.length} of ${targets.length} known units did not fit this layout.`, { ids: summary.unplacedTargets });
            }
            function accessReason() {
              const mode = parts.access === "corridor" ? "Corridor access" : "Point access";
              if (decision.fallback) return `Point access: a corridor does not fit this floor plate (${decision.fallback}).`;
              if (decision.basis === "view") return `${mode}, as chosen in the view.`;
              if (decision.basis === "design") return `${mode}, as the design states.`;
              return `${mode}: the floor plate is ${decision.plateDepthM} m deep inside its walls (${parts.access === "corridor" ? "at least" : "under"} ${rules.corridorFromDepthM} m).`;
            }
            const groundFloorUse = rules.groundFloorUse === "auto" ? buildingUse().autoGroundFloorUse(input.typology, floors) : rules.groundFloorUse;
            summary.groundFloorUse = groundFloorUse;
            const garageLevels = rules.garage === "never" ? 0 : rules.garage === "always" ? Math.max(1, rules.garageLevels) : floors >= rules.garageFromFloors && usableM2 >= rules.garageFromUsableM2 ? Math.max(1, rules.garageLevels) : 0;
            let garage = null;
            if (garageLevels && rooms) {
              const endEdge = edgesUV.find((edge) => !edge.party && Math.abs(edge.inward[0]) > Math.cos(35 * Math.PI / 180));
              const farEnd = endEdge ? { u: endEdge.inward[0] > 0 ? footprintUmin + rules.exteriorWallM : footprintUmax - rules.exteriorWallM, dir: endEdge.inward[0] > 0 ? -1 : 1 } : null;
              if (farEnd) {
                garage = rooms.garageLayout({
                  t,
                  inner,
                  cores: coreRects2,
                  uRange: [footprintUmin + rules.exteriorWallM, footprintUmax - rules.exteriorWallM],
                  vRange: parts.garageVRange,
                  storeyHeightM,
                  farEnd
                });
                garage.notices.forEach((code) => warn(warnings, code, "notice", code === "garage-ramp-steep" ? `The garage ramp is steeper than 15 % (${garage.ramp?.slope ?? "?"} %).` : "No room for a garage ramp inside the building; the garage level has no ramp."));
              } else {
                garage = { columns: [], ramp: null, notices: [] };
              }
            }
            summary.garageLevels = garage ? garageLevels : 0;
            const wallHeightM = storeyHeightM - rules.slabThicknessM;
            const passage = knownPassage({ t, bands: passageBandsUV, inner, facades, wallM: rules.exteriorWallM, wallHeightM }) || observedPassage({ turf: t, facades, evidence: groundEvidence, inner, footprint: fp, coreRects: coreRects2, wallM: rules.exteriorWallM, wallHeightM });
            const groundCut = unionAll(t, [parts.ground?.cut, passage?.cut].filter(Boolean));
            function furnish(isGround) {
              const skip = outlines || omitRooms || options.detailGround != null && isGround !== options.detailGround;
              const observedFacades = isGround ? groundEvidence : upperEvidence;
              const result = { partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [], units: [], rooms: 0 };
              if (!rooms) return result;
              for (const apartment of apartments2) {
                let polygon = apartment.polygon;
                if (isGround && garage && garage.ramp) polygon = differenceOrNull(t, polygon, garage.ramp.polygon) || polygon;
                const passageCut = isGround && groundCut ? differenceOrNull(t, polygon, groundCut) : null;
                if (passageCut) polygon = passageCut;
                const env = {
                  ...apartment.env,
                  ...isGround && apartment.envGround ? apartment.envGround : {},
                  t,
                  facades,
                  observedFacades,
                  era: rules.era,
                  reconstruct: input.reconstruct,
                  wallM: rules.exteriorWallM,
                  wallHeightM,
                  storeyHeightM,
                  isGround,
                  balconies: rules.balconies || observedBalcony,
                  bayWidthM: finite(rules.facadeBayWidthM) ? rules.facadeBayWidthM : null,
                  ...yardMode ? { streetAtHighV: true } : {}
                  // the street facade lies at the far side of the frame
                };
                const targetKind = apartment.target ? apartment.target.kind : null;
                const kind = targetKind && targetKind !== "apartment" ? targetKind : isGround && groundFloorUse === "commercial" ? "shop" : "apartment";
                const customary = apartment.env.layout === "wrapped" ? rooms.furnishByDaylight : apartment.env.layout ? rooms.furnishCorridorFlat : rooms.furnishApartment;
                const furnished = skip || kind === "void" ? { rooms: [], partitions: [], openings: [], cuts: [], balconySlabs: [], railings: [] } : kind === "shop" ? rooms.furnishShop(polygon, env) : kind === "office" ? rooms.furnishOffice(polygon, env) : env.reconstruct ? rooms.furnishReconstruction(polygon, env, customary) : customary(polygon, env);
                result.partitions.push(...furnished.partitions);
                result.openings.push(...furnished.openings);
                result.cuts.push(...furnished.cuts);
                result.balconySlabs.push(...furnished.balconySlabs);
                result.railings.push(...furnished.railings);
                result.rooms += furnished.rooms.length;
                result.units.push({
                  apartment,
                  kind,
                  // kind above (upstream: shop on a commercial ground floor, else apartment)
                  rooms: furnished.rooms.map((room) => ({ kind: room.kind, areaM2: room.areaM2 })),
                  roomFeatures: furnished.rooms,
                  ...passageCut ? { polygon, areaM2: polygonsArea(polygon) } : {}
                });
              }
              if (!skip) rooms.completeObservedWindows(result, { t, facades, observedFacades, wallM: rules.exteriorWallM, wallHeightM, storeyHeightM });
              return result;
            }
            const typical = furnish(false);
            const ground2 = furnish(true);
            if (!rooms) warn(warnings, "rooms-unavailable", "notice", "Room layouts are unavailable; apartments stay undivided.");
            const uv = ([u, v]) => [round6(Math.min(1, Math.max(0, (u - umin) / W))), round6(Math.min(1, Math.max(0, (v - vmin) / H)))];
            const polygonData = (feature) => polygonsOf(feature).filter((rings) => Math.abs(ringArea(rings[0])) >= 0.01).map((rings) => rings.filter((ring, index) => index === 0 || Math.abs(ringArea(ring)) >= 0.01).map((ring) => cleanRing(ring, 4e-3).map(uv)).filter((ring) => ring.length >= 3));
            const polygonsData = (features) => features.flatMap(polygonData);
            const openingData = (o) => ({
              kind: o.kind,
              a: uv(o.a),
              b: uv(o.b),
              depthM: o.depthM,
              sillM: o.sillM,
              heightM: Math.min(o.heightM, wallHeightM - o.sillM),
              ...o.hinge ? { hinge: uv(o.hinge), openTip: uv(o.openTip) } : {},
              ...o.room ? { room: o.room } : {}
            });
            const stairData = stairs2.map((s) => ({ ...s, a: uv(s.a), b: uv(s.b) }));
            const railData = (list) => list.map((r) => ({ ...r, a: uv(r.a), b: uv(r.b) }));
            const structural = [exteriorWalls, ...coreWalls2, ...dilatations2];
            const wallsOf = (extraWalls, cuts) => outlines ? null : wallsLessCuts(t, [...structural, ...extraWalls], cuts);
            const typicalWalls = wallsOf([...dividerWalls2, ...typical.partitions], [...coreCuts2, ...apartmentDoorCuts2, ...typical.cuts]);
            const groundDividers = parts.ground ? [...parts.ground.dividerWalls, ...parts.ground.walls] : dividerWalls2;
            const throughDoors = passage?.doors || [];
            const throughCuts = throughDoors.map((opening) => strip(t, opening.a, opening.b, opening.depthM + 0.06));
            const groundWalls = wallsOf([
              ...groundDividers.map((wall) => passage?.cut ? differenceOrNull(t, wall, passage.cut) : wall),
              ...passage?.walls || [],
              ...ground2.partitions
            ], [...coreCuts2, ...apartmentDoorCuts2, ...ground2.cuts, ...entranceCuts2, ...throughCuts]);
            const slabTypical = differenceOrNull(t, fp, unionAll(t, voids2));
            const slabGround = garage && garage.ramp ? differenceOrNull(t, fp, garage.ramp.polygon) : fp;
            const parameters = {
              storeyHeightM,
              floors,
              cores: cores2,
              lift: lift2,
              highRise,
              frontBasis,
              region: rules.region,
              groundFloorUse,
              garageLevels: summary.garageLevels,
              access: parts.access,
              accessBasis: decision.basis,
              plateDepthM: decision.plateDepthM,
              ...decision.fallback ? { accessFallback: decision.fallback } : {},
              ...coreSide ? { coreSide: coreSide.side, coreSideBasis: coreSide.basis, streetBearingDeg: coreSide.streetBearing } : {},
              ...corridor ? { corridor: {
                lengthM: corridor.lengthM,
                widthM: corridor.widthM,
                stairs: corridor.stairs,
                deadEndM: corridor.deadEndM,
                maxStairGapM: corridor.maxStairGapM,
                coreSide: corridor.coreSide,
                mix: corridor.mix
              } } : {},
              rules: {
                maxRiserM: rules.maxRiserM,
                minTreadM: rules.minTreadM,
                flightWidthM: rules.flightWidthM,
                landingDepthM: rules.landingDepthM,
                liftShaftOuterM: rules.liftShaftOuterM,
                exteriorWallM: rules.exteriorWallM,
                coreWallM: rules.coreWallM,
                maxApartmentM2: rules.maxApartmentM2,
                minApartmentM2: rules.minApartmentM2,
                blindFacadeSetbackM: rules.blindFacadeSetbackM,
                balconies: rules.balconies
              }
            };
            const architecture = (walls, slabs, openingList, railings, extra = {}) => ({
              schema: ARCHITECTURE_SCHEMA,
              dimensionsM: [Math.round(W * 1e4) / 1e4, Math.round(H * 1e4) / 1e4],
              wallHeightM: Math.round(wallHeightM * 1e3) / 1e3,
              slabThicknessM: rules.slabThicknessM,
              walls: polygonData(walls),
              slabs: polygonsData(slabs),
              landings: polygonsData(landings2),
              openings: openingList.map(openingData),
              stairs: stairData,
              railings: railData(railings),
              ...extra,
              inference: {
                wallFootprints: "generated default",
                openings: "generated default",
                verticalDimensions: "estimated",
                glazingTypes: "assumed",
                stairRise: `${core2.stair.risers} risers of ${Math.round(core2.stair.riserM * 1e3)} mm, treads ${Math.round(rules.minTreadM * 1e3)} mm`
              },
              quality: { floorAreaM2: round2(polygonsArea(fp)), usableAreaM2: round2(usableM2), cores: cores2, lift: lift2, highRise }
            });
            const apartmentRegions = (furnished) => furnished.units.filter((unit2) => unit2.kind === "apartment" || unit2.apartment.target || emitRooms && unit2.kind !== "void").map((unit2) => ({
              id: unit2.apartment.unitId,
              polygons: polygonData(unit2.polygon || unit2.apartment.polygon),
              flag: unit2.apartment.flag || null,
              basis: "Generated apartment partition",
              ...unit2.apartment.target ? { targetId: unit2.apartment.target.id, kind: unit2.kind } : {},
              ...emitRooms ? { kind: unit2.kind, rooms: unit2.roomFeatures.map((room) => ({ kind: room.kind, areaM2: room.areaM2, polygons: polygonData(room.polygon) })) } : {}
            }));
            const source = { kind: "generated", generator: GENERATOR_ID, parameters };
            const buildingId = typeof input.buildingId === "string" && input.buildingId ? input.buildingId : "building";
            const layouts = [{
              id: `${buildingId}:default-ground`,
              source,
              architecture: architecture(
                groundWalls,
                [slabGround, ...ground2.balconySlabs],
                [...coreOpenings2, ...apartmentDoors2, ...ground2.openings, ...entranceOpenings2, ...throughDoors],
                [...coreRailings2, ...ground2.railings, ...garage && garage.ramp ? garage.ramp.railings : []],
                { apartmentRegions: apartmentRegions(ground2) }
              )
            }];
            if (floors > 1) layouts.push({
              id: `${buildingId}:default-typical`,
              source,
              architecture: architecture(typicalWalls, [slabTypical, ...typical.balconySlabs], [...coreOpenings2, ...apartmentDoors2, ...typical.openings], [...coreRailings2, ...typical.railings], { apartmentRegions: apartmentRegions(typical) })
            });
            if (garage) {
              const garageWalls = differenceOrNull(t, unionAll(t, [...structural, ...garage.columns]), unionAll(t, coreCuts2));
              layouts.push({
                id: `${buildingId}:default-garage`,
                source,
                architecture: architecture(
                  garageWalls,
                  [fp],
                  coreOpenings2,
                  [...coreRailings2, ...garage.ramp ? garage.ramp.railings : []],
                  garage.ramp ? { platforms: garage.ramp.platforms.map((p) => ({ rings: polygonData(p.polygon)[0], elevationM: Math.round(p.elevationM * 1e3) / 1e3 })).filter((p) => p.rings) } : {}
                )
              });
            }
            const unitList = (furnished, level) => furnished.units.filter(
              (unit2) => unit2.kind !== "void"
              /* a void is not a unit */
            ).map((unit2) => ({
              id: `${unit2.apartment.unitId}-${level}`,
              areaM2: Math.round((unit2.areaM2 || unit2.apartment.areaM2) * 10) / 10,
              kind: unit2.kind,
              rooms: unit2.rooms,
              ...unit2.kind === "apartment" && unit2.apartment.type ? { type: unit2.apartment.type } : {},
              ...unit2.kind === "apartment" && unit2.apartment.flag ? { flag: unit2.apartment.flag } : {},
              ...unit2.apartment.target ? { targetId: unit2.apartment.target.id } : {}
            }));
            const storeyList = [];
            for (let level = 0 - summary.garageLevels; level < floors; level++) {
              const isGarage = level < 0, isGround = level === 0;
              const layout = isGarage ? layouts[layouts.length - 1] : layouts[isGround ? 0 : Math.min(1, layouts.length - 1)];
              const units = isGarage ? [] : unitList(isGround ? ground2 : typical, level);
              storeyList.push({
                id: `${buildingId}:default-storey-${level}`,
                level,
                elevationM: Math.round(level * storeyHeightM * 1e3) / 1e3,
                elevationBasis: "estimated",
                layoutId: layout.id,
                units: isGarage ? [{ id: `garage-${level}`, kind: "garage", areaM2: round2(usableM2) }] : units
              });
            }
            const corners = [[umin, vmin], [umax, vmin], [umax, vmax], [umin, vmax]].map((p) => frame.toDegrees(fromUV(p)).map((value) => Math.round(value * 1e9) / 1e9));
            const floorPlans = {
              schema: PLANS_SCHEMA,
              suggested: true,
              generator: { id: GENERATOR_ID, parameters, warnings: warnings.slice() },
              registration: {
                corners,
                basis: `Generated default layout on the oriented bounding rectangle of the proposed footprint (plus a balcony margin); the u axis follows the ${yardMode ? "yard facade the stair core stands on" : "entrance facade"}.`,
                accuracy: "generated",
                frontBasis,
                frontEdge: summary.frontEdge
              },
              layouts,
              storeys: storeyList,
              notes: [
                corridor ? `A suggested default layout, not part of the proposal: a double-loaded corridor ${corridor.lengthM} m long with ${cores2} stair core(s) and ${apartments2.length} flats per storey (${Object.entries(corridor.mix).map(([type, n]) => `${n} ${type}`).join(", ")}).` : summary.landingCapacity ? "Flats share a landing with up to " + summary.landingCapacity + " apartment doors." : yardMode ? "A suggested default layout, not part of the proposal: a point-access core on the yard facade, reached from the street door by a ground-floor passage, with two apartments per core." : "A suggested default layout, not part of the proposal: a point-access core entered from the long side with two apartments per core.",
                accessReason(),
                coreSide && coreSide.basis === "orientation" ? `The street facade faces ${coreSide.streetBearing}\xB0 (0\xB0 north): ${yardMode ? "sunny, so it is left to the rooms and the stair stands on the yard" : "north or east, so the stair stands on it"}.` : null,
                corridor ? `Egress: the corridor's dead end runs ${corridor.deadEndM} m to a stair (at most ${rules.maxDeadEndM} m)${cores2 > 1 ? `, stairs stand at most ${corridor.maxStairGapM} m apart (at most ${rules.maxStairSpacingM} m)` : ""}.` : null,
                summary.flaggedFlats ? `${summary.flaggedFlats} flat(s) per storey face only north (single aspect), shown in red.` : null,
                `Stair: ${core2.stair.risers} risers of ${Math.round(core2.stair.riserM * 1e3)} mm with ${Math.round(rules.minTreadM * 1e3)} mm treads and ${Math.round(rules.flightWidthM * 100)} cm flights (${rules.regulationBasis}).`,
                lift2 ? `Lift shaft ${rules.liftShaftOuterM[0]} \xD7 ${rules.liftShaftOuterM[1]} m for a ${Math.round(rules.liftCabinM[0] * 100)} \xD7 ${Math.round(rules.liftCabinM[1] * 100)} cm cabin.` : "No lift: an open stairwell, below the storey and apartment thresholds for one.",
                highRise ? `High-rise above ${rules.highRiseAboveM} m: protected stair with a fire lobby and a firefighting lift assumed.` : null,
                "Rooms, windows and balconies are placed by rule; party walls and facades within the boundary setback stay blind.",
                groundFloorUse === "commercial" ? "Ground floor shown as shops with storefront glazing." : null,
                summary.garageLevels ? `${summary.garageLevels} garage level(s) with a ramp inside the building.` : null
              ].filter(Boolean)
            };
            const validate = typeof options.validate === "function" ? options.validate : global.__buildingFloorPlans && global.__buildingFloorPlans.validateFloorPlans;
            if (validate && !outlines) {
              const errors = validate(floorPlans);
              if (errors.length) throw new Error(`default-floor-plans produced an invalid model: ${errors.join("; ")}`);
            }
            summary.cores = cores2;
            summary.heightM = floors * storeyHeightM;
            summary.apartmentsPerFloor = typical.units.filter((unit2) => unit2.kind === "apartment").length;
            summary.apartmentAreasM2 = typical.units.filter((unit2) => unit2.kind === "apartment").map((unit2) => Math.round(unit2.apartment.areaM2 * 10) / 10);
            summary.rooms = typical.rooms;
            summary.shopsOnGround = ground2.units.filter((unit2) => unit2.kind === "shop").length;
            const toLngLat = (p) => frame.toDegrees(fromUV(p)).map((value) => Math.round(value * 1e9) / 1e9);
            summary.flats = apartments2.map((apartment) => ({
              id: apartment.unitId,
              type: apartment.type || null,
              areaM2: round2(apartment.areaM2),
              flag: apartment.flag || null,
              rings: polygonsOf(apartment.polygon).map((rings) => rings[0].map(toLngLat)),
              ...apartment.target ? { targetId: apartment.target.id } : {}
            }));
            if (corridor) summary.corridor = { ...corridor, spine: corridor.spine.map(toLngLat), stairCentres: corridor.stairCentres.map(toLngLat), corePoint: toLngLat(corridor.corePoint) };
            if (outlines) return { floorPlans, warnings, summary, finishRooms() {
              warnings.length = before;
              try {
                return finish(parts, false);
              } catch (error) {
                warnings.length = before;
                warn(warnings, "room-layout-unresolved", "warning", error.message);
                return finish(parts, false, true);
              }
            } };
            return { floorPlans, warnings, summary };
          }
        }
        function projectFacadeRows(rows, facades, project) {
          const evidence = [];
          for (const row of rows || []) {
            const a = project(row.a), b = project(row.b);
            const direction = unit(vec(a, b));
            for (const observation of [...row.bays, ...row.doors]) {
              if (!observation.span && observation.confidence < 0.75) continue;
              const p = add(a, vec(a, b), observation.position);
              let match = null;
              for (const facade2 of facades) {
                if (facade2.blind || Math.abs(direction[0] * facade2.d[1] - direction[1] * facade2.d[0]) > 0.35) continue;
                const [dx, dy] = vec(facade2.a, p);
                const centre = dx * facade2.d[0] + dy * facade2.d[1];
                const distance = Math.abs(dx * facade2.inward[0] + dy * facade2.inward[1]);
                if (centre < 0 || centre > facade2.lengthM || distance > 1.4 || match && distance >= match.distance) continue;
                match = { facadeIndex: facade2.index, centre, distance };
              }
              if (!match) continue;
              const { kind, confidence, span, sill, height, landing, service } = observation;
              if (!span) {
                evidence.push({ ...match, kind, confidence });
                continue;
              }
              const facade = facades.find((f) => f.index === match.facadeIndex);
              const run = span.map((position) => {
                const offset = vec(facade.a, add(a, vec(a, b), position));
                return offset[0] * facade.d[0] + offset[1] * facade.d[1];
              }).sort((x, y) => x - y);
              evidence.push({ ...match, kind, confidence, run, sill, height, ...service ? { service } : {}, ...landing ? { landing } : {} });
            }
          }
          return evidence;
        }
        function passageBands(passages, toUV) {
          const bands = [];
          for (const passage of Array.isArray(passages) ? passages : []) {
            const points = (passage.line || []).filter((p) => Array.isArray(p) && finite(p[0]) && finite(p[1])).map(toUV);
            if (points.length >= 2 && finite(passage.widthM) && passage.widthM > 0) bands.push({ points, widthM: passage.widthM });
          }
          return bands;
        }
        function bandArea(t, band, widthM) {
          const pieces = [];
          band.points.forEach((p, i) => {
            const q = band.points[i + 1];
            if (q && len(vec(p, q)) > 1e-6) pieces.push(strip(t, p, q, widthM));
            if (i > 0 && q) pieces.push(rect(t, p[0] - widthM / 2, p[0] + widthM / 2, p[1] - widthM / 2, p[1] + widthM / 2));
          });
          return unionAll(t, pieces);
        }
        const PASSAGE_WALL_M = 0.16;
        const PASSAGE_SLIVER_M = 1.5;
        function knownPassage({ t, bands, inner, facades, wallM, wallHeightM }) {
          if (!bands.length) return null;
          const open = unionAll(t, bands.map((band) => bandArea(t, band, band.widthM)));
          const cut = intersectOrNull(t, inner, open);
          if (!cut || polygonsArea(cut) < 1) return null;
          const wide = unionAll(t, bands.map((band) => bandArea(t, band, band.widthM + 2 * PASSAGE_WALL_M)));
          let sides = intersectOrNull(t, inner, differenceOrNull(t, wide, open));
          const slivers = polygonsOf(differenceOrNull(t, inner, wide)).map((rings) => t.polygon(rings)).filter((piece) => 2 * polygonsArea(piece) / perimeterOf(piece) < PASSAGE_SLIVER_M && t.booleanIntersects(piece, wide));
          let cutAll = cut;
          if (slivers.length && sides) {
            const touched = polygonsOf(sides).map((rings) => t.polygon(rings)).filter((wall) => slivers.some((piece) => t.booleanIntersects(wall, piece)));
            cutAll = unionAll(t, [cut, ...slivers, ...touched]);
            sides = differenceOrNull(t, sides, cutAll);
          }
          const doors = [];
          for (const band of bands) {
            for (let i = 0; i + 1 < band.points.length; i++) {
              const p = band.points[i], r = vec(p, band.points[i + 1]);
              for (const facade of facades) {
                if (facade.party) continue;
                const denom = r[0] * facade.d[1] - r[1] * facade.d[0];
                if (Math.abs(denom) < 1e-9) continue;
                const offset = vec(p, facade.a);
                const along = (offset[0] * facade.d[1] - offset[1] * facade.d[0]) / denom;
                const centre = (offset[0] * r[1] - offset[1] * r[0]) / denom;
                if (along < 0 || along > 1 || centre < 0 || centre > facade.lengthM) continue;
                const half = Math.min(band.widthM / 2, centre - 0.1, facade.lengthM - centre - 0.1);
                if (half < 0.4) continue;
                const line = add(add(facade.a, facade.d, centre), facade.inward, wallM / 2);
                doors.push({
                  kind: "glazedDoor",
                  a: add(line, facade.d, -half),
                  b: add(line, facade.d, half),
                  depthM: wallM,
                  heightM: Math.min(3, wallHeightM),
                  sillM: 0,
                  room: "passage"
                });
              }
            }
          }
          return { cut: cutAll, walls: sides ? [sides] : [], doors };
        }
        function perimeterOf(feature) {
          let total = 0;
          for (const rings of polygonsOf(feature)) for (const ring of rings) for (let i = 1; i < ring.length; i++) total += len(vec(ring[i - 1], ring[i]));
          return total;
        }
        function observedPassage({ turf: t, facades, evidence, inner, footprint, coreRects, wallM, wallHeightM }) {
          const gate = evidence.find((item) => item.kind === "passage" || item.kind === "gate");
          const front = gate && facades.find((facade) => facade.index === gate.facadeIndex);
          if (!front || gate.centre < 1.3 || front.lengthM - gate.centre < 1.3) return null;
          const start = add(front.a, front.d, gate.centre);
          const across = squareTo([1, 0], front.inward);
          const side = leftNormal(across);
          const crossing = (facade) => {
            const facing = facade.inward[0] * across[0] + facade.inward[1] * across[1];
            if (facing > -0.7 || facade.party || facade.blind) return null;
            const offset = vec(start, facade.a);
            const denom = across[0] * facade.d[1] - across[1] * facade.d[0];
            const depth = (offset[0] * facade.d[1] - offset[1] * facade.d[0]) / denom;
            if (depth < 3 || depth > 45) return null;
            const point = add(start, across, depth);
            const delta = vec(facade.a, point);
            const centre = delta[0] * facade.d[0] + delta[1] * facade.d[1];
            return centre >= 1.25 && facade.lengthM - centre >= 1.25 ? { facade, centre, depth } : null;
          };
          const far = facades.map(crossing).filter(Boolean).sort((a, b) => a.depth - b.depth)[0];
          if (!far) return null;
          const end = add(start, across, far.depth);
          const widthM = 2.5;
          const probe = strip(t, add(start, across, 0.5), add(end, across, -0.5), widthM);
          const covered = intersectOrNull(t, footprint, probe);
          if (!covered || polygonsArea(covered) < 0.98 * polygonsArea(probe)) return null;
          const run = strip(t, start, end, widthM);
          if (coreRects.some((core) => polygonsArea(intersectOrNull(t, core, run)) > 0.1)) return null;
          const walls = [-1, 1].map((sign) => intersectOrNull(
            t,
            footprint,
            strip(t, add(start, side, sign * 1.17), add(end, side, sign * 1.17), 0.16)
          )).filter(Boolean);
          const doors = [[front, gate.centre], [far.facade, far.centre]].map(([facade, centre]) => {
            const line = add(add(facade.a, facade.d, centre), facade.inward, wallM / 2);
            return {
              kind: "glazedDoor",
              a: add(line, facade.d, -1),
              b: add(line, facade.d, 1),
              depthM: wallM,
              heightM: Math.min(2.4, wallHeightM),
              sillM: 0,
              room: "passage"
            };
          });
          return { cut: intersectOrNull(t, inner, run), walls, doors };
        }
        const api = {
          GENERATOR_ID,
          DEFAULT_RULES,
          COMMON_RULES,
          REGULATION_PRESETS,
          CORRIDOR_MIX,
          rulesFor,
          planDefaultFloorPlans,
          stairRun,
          coreDimensions,
          wantsLift,
          decideAccess,
          decideCoreSide,
          fillRows,
          describe,
          PLANS_SCHEMA,
          ARCHITECTURE_SCHEMA,
          // The clip helpers, exported so their failure reporting is tested directly.
          _clip: { unionAll, differenceOrNull, intersectOrNull },
          // Shared with the central-core and house schemes (default-floor-plan-core.js, default-floor-plan-house.js).
          _geometry: {
            T,
            finite,
            warn,
            round2,
            round6,
            makeFrame,
            polygonsOf,
            ringArea,
            mainAxis,
            squareTo,
            polygonsArea,
            stripArea,
            cleanRing,
            rect,
            strip,
            vec,
            add,
            len,
            unit,
            leftNormal,
            midpoint,
            unionAll,
            differenceOrNull,
            intersectOrNull,
            wallsLessCuts,
            partyRunsOf,
            matchEdge,
            coreParts,
            projectFacadeRows
          }
        };
        global.__defaultFloorPlans = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plan-context.js
  var require_default_floor_plan_context = __commonJS({
    "src/planner/default-floor-plan-context.js"(exports, module) {
      (function(global) {
        "use strict";
        function reportClip(operation, error, site, operands) {
          const api2 = global && global.__parcelArrangement || (typeof __require === "function" ? require_clip_report() : null);
          if (api2) return api2.reportClipFailure(operation, error, { site }, operands);
          console.error(`[${(/* @__PURE__ */ new Date()).toISOString()}] [clip] Polygon ${operation} failed at ${site}: ${error && error.message} \u2014 degraded`);
          return error;
        }
        const buildingUse = () => global && global.BuildingUse || require_building_use();
        const generatorGeometry = () => (global && global.__defaultFloorPlans || require_default_floor_plans())._geometry;
        const STREET_CELL_DEG = 5e-3;
        const STREET_CELL_MARGIN_DEG = 1e-3;
        const COVERAGE_MIN = 0.95;
        const NEIGHBOUR_PAD_DEG = 2e-5;
        const WING_FILL_MAX = 0.8;
        const WING_MIN_M2 = 25;
        const WING_CORNER_MIN_EDGE_M = 4;
        const WING_MIN_DEPTH_M = 5;
        const COURTYARD_MIN_M2 = 25;
        const BEND_MIN_DEG = 6;
        const BEND_RUN_MIN_M = 8;
        const BEND_REACH_M = 2;
        const BEND_MITRE_MAX_DEG = 60;
        const BEND_ARM_MIN_M2 = 120;
        const CACHE_MAX = 64, CACHE_BYTES = 16 * 1024 * 1024, CACHE_ENTRY_BYTES = 4 * 1024 * 1024;
        const cachedSizes = /* @__PURE__ */ new WeakMap();
        function resultBytes(result) {
          if (!cachedSizes.has(result)) cachedSizes.set(result, JSON.stringify(result).length * 2);
          return cachedSizes.get(result);
        }
        function cacheResult(cache, key, result) {
          const size = resultBytes(result);
          if (size > CACHE_ENTRY_BYTES) return;
          let bytes = [...cache.values()].reduce((sum, value) => sum + resultBytes(value), 0);
          while (cache.size && (cache.size >= CACHE_MAX || bytes + size > CACHE_BYTES)) {
            const oldest = cache.keys().next().value;
            bytes -= resultBytes(cache.get(oldest));
            cache.delete(oldest);
          }
          cache.set(key, result);
        }
        function hashText(text) {
          let h = 2166136261;
          for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 16777619);
          }
          return (h >>> 0).toString(16);
        }
        const geometryHash = (feature) => hashText(JSON.stringify(feature && feature.geometry ? feature.geometry.coordinates : null));
        function bboxOf(feature, turf2) {
          try {
            return turf2.bbox(feature);
          } catch (_) {
            return null;
          }
        }
        function areaOf(feature, turf2) {
          try {
            return turf2.area(feature);
          } catch (_) {
            return 0;
          }
        }
        const bboxesOverlap = (a, b, pad = 0) => !(b[2] < a[0] - pad || b[0] > a[2] + pad || b[3] < a[1] - pad || b[1] > a[3] + pad);
        const asFeature = (geometry) => ({ type: "Feature", properties: {}, geometry });
        const polygonsOf = (feature) => {
          const g = feature && feature.type === "Feature" ? feature.geometry : feature;
          if (!g) return [];
          return g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        };
        const M_PER_DEG = Math.PI * 6378137 / 180;
        function makeFrame(anchorLng, anchorLat) {
          const mx = M_PER_DEG * Math.cos(anchorLat * Math.PI / 180);
          return {
            toMeters: ([lng, lat]) => [(lng - anchorLng) * mx, (lat - anchorLat) * M_PER_DEG],
            toDegrees: ([x, y]) => [anchorLng + x / mx, anchorLat + y / M_PER_DEG]
          };
        }
        const vec = (a, b) => [b[0] - a[0], b[1] - a[1]];
        const add = (p, d, k = 1) => [p[0] + d[0] * k, p[1] + d[1] * k];
        const len = (d) => Math.hypot(d[0], d[1]);
        const unit = (d) => {
          const l = len(d);
          return [d[0] / l, d[1] / l];
        };
        const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
        function ringArea(ring) {
          let twice = 0;
          for (let i = 0; i < ring.length; i++) {
            const p = ring[i], q = ring[(i + 1) % ring.length];
            twice += p[0] * q[1] - q[0] * p[1];
          }
          return twice / 2;
        }
        function cleanRing(ring, eps) {
          const out = [];
          for (const p of ring) {
            const prev = out[out.length - 1];
            if (prev && len(vec(prev, p)) < eps) continue;
            out.push([p[0], p[1]]);
          }
          while (out.length > 1 && len(vec(out[0], out[out.length - 1])) < eps) out.pop();
          return out;
        }
        function parcelIdOf(parcel) {
          const p = parcel && parcel.properties || {};
          const id = p.parcelId ?? p.parcel_id ?? p.id ?? parcel.id;
          return id === void 0 || id === null || id === "" ? null : String(id);
        }
        function outerRing(feature, turf2) {
          const g = feature && feature.geometry;
          if (!g) return null;
          let best = null, bestArea = -Infinity;
          for (const rings of polygonsOf(g)) {
            const area = areaOf(turf2.polygon([rings[0]]), turf2);
            if (area > bestArea) {
              bestArea = area;
              best = rings[0];
            }
          }
          return best;
        }
        function sliceBuildingByParcels(building, parcels, turf2) {
          const bbox = bboxOf(building, turf2);
          if (!bbox) return [];
          const whole = [{ footprint: asFeature(building.geometry), parcelFeature: null, parcelId: null, unsliced: true }];
          const total = areaOf(building, turf2);
          const slices = [];
          let covered = 0;
          for (const parcel of parcels || []) {
            if (!parcel || !parcel.geometry) continue;
            const parcelBbox = bboxOf(parcel, turf2);
            if (!parcelBbox || !bboxesOverlap(bbox, parcelBbox)) continue;
            let piece = null;
            try {
              piece = turf2.intersect(building, parcel);
            } catch (error) {
              reportClip("intersect", error, "default-floor-plan-context.sliceBuildingByParcels", [building, parcel]);
              piece = null;
            }
            if (!piece || !piece.geometry) continue;
            const area = areaOf(piece, turf2);
            if (area < 1) continue;
            covered += area;
            let centre = [0, 0];
            try {
              centre = turf2.centroid(piece).geometry.coordinates;
            } catch (_) {
            }
            slices.push({ footprint: asFeature(piece.geometry), parcelFeature: parcel, parcelId: parcelIdOf(parcel), centre });
          }
          if (!slices.length || !(total > 0) || covered / total < COVERAGE_MIN) return whole;
          slices.sort((a, b) => a.centre[0] - b.centre[0] || a.centre[1] - b.centre[1]);
          return slices.map(({ centre, ...slice }) => slice);
        }
        function longAxisOf(points) {
          let best = null;
          for (let i = 0; i < points.length; i++) {
            const a = points[i], b = points[(i + 1) % points.length];
            const length = len(vec(a, b));
            if (length < 1e-6) continue;
            const d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
            let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
            for (const p of points) {
              const u = p[0] * d[0] + p[1] * d[1], v = -p[0] * d[1] + p[1] * d[0];
              u0 = Math.min(u0, u);
              u1 = Math.max(u1, u);
              v0 = Math.min(v0, v);
              v1 = Math.max(v1, v);
            }
            const w = u1 - u0, h = v1 - v0;
            if (!best || w * h < best.area - 1e-9) best = { area: w * h, axis: w >= h ? d : [-d[1], d[0]], aspect: Math.max(w, h) / Math.max(1e-9, Math.min(w, h)) };
          }
          return best;
        }
        function bendsOf(outer) {
          const walls = [];
          for (let i = 0; i < outer.length; i++) {
            const a = outer[i], b = outer[(i + 1) % outer.length], l = len(vec(a, b));
            if (l >= WING_CORNER_MIN_EDGE_M) walls.push({ a, b, l, d: unit(vec(a, b)) });
          }
          if (walls.length < 3) return [];
          const folded = (d) => (Math.atan2(d[1], d[0]) * 180 / Math.PI % 90 + 90) % 90;
          const apart = (x, y) => {
            const diff = Math.abs(x - y) % 90;
            return Math.min(diff, 90 - diff);
          };
          const start = walls.findIndex((w, i) => apart(folded(w.d), folded(walls[(i + walls.length - 1) % walls.length].d)) >= BEND_MIN_DEG);
          if (start < 0) return [];
          const runs = [];
          for (let k = 0; k < walls.length; k++) {
            const w = walls[(start + k) % walls.length], run = runs[runs.length - 1];
            if (run && apart(folded(w.d), run.deg) < BEND_MIN_DEG) {
              run.walls.push(w);
              run.l += w.l;
            } else runs.push({ deg: folded(w.d), walls: [w], l: w.l });
          }
          if (runs.length < 2) return [];
          const bends = [];
          runs.forEach((from, i) => {
            const to = runs[(i + 1) % runs.length], wa = from.walls[from.walls.length - 1], wb = to.walls[0];
            if (from.l < BEND_RUN_MIN_M || to.l < BEND_RUN_MIN_M || apart(folded(wa.d), folded(wb.d)) < BEND_MIN_DEG) return;
            const turn = cross(wa.d, wb.d);
            if (turn >= -1e-9) return;
            const n = add([-wa.d[1], wa.d[0]], [-wb.d[1], wb.d[0]]);
            if (len(n) < 1e-6) return;
            const sharp = Math.acos(Math.max(-1, Math.min(1, wa.d[0] * wb.d[0] + wa.d[1] * wb.d[1]))) * 180 / Math.PI >= BEND_MITRE_MAX_DEG;
            const s = cross(vec(wa.b, wb.a), wb.d) / turn, meet = add(wa.b, wa.d, s);
            const p = Math.min(len(vec(meet, wa.b)), len(vec(meet, wb.a))) <= 3 ? meet : [(wa.b[0] + wb.a[0]) / 2, (wa.b[1] + wb.a[1]) / 2];
            bends.push({ p, dirs: sharp ? [wa.d, [-wb.d[0], -wb.d[1]]] : [unit(n)] });
          });
          return bends;
        }
        function cutAtBends(outer, metricPolygon, turf2) {
          const bends = bendsOf(outer);
          if (!bends.length) return null;
          const { mainAxis } = generatorGeometry();
          const along = (ring, d) => {
            const t = ring.map((q) => q[0] * d[0] + q[1] * d[1]);
            return Math.max(...t) - Math.min(...t);
          };
          const wingLike = (rings) => {
            const axis = mainAxis(rings[0].slice(0, -1));
            return !!axis && Math.abs(ringArea(rings[0])) >= BEND_ARM_MIN_M2 && Math.min(along(rings[0], axis), along(rings[0], [-axis[1], axis[0]])) >= WING_MIN_DEPTH_M;
          };
          const reach = 2 * Math.sqrt(Math.abs(ringArea(outer)));
          let remainder = metricPolygon, cuts = 0;
          const spanFrom = (p, n) => {
            let hits;
            try {
              hits = turf2.lineIntersect(turf2.lineString([add(p, n, -reach), add(p, n, reach)]), remainder).features;
            } catch (_) {
              return null;
            }
            const ts = hits.map((hit) => {
              const q = hit.geometry.coordinates;
              return (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1];
            }).sort((a, b) => a - b).filter((t, k, all) => k === 0 || t - all[k - 1] > 1e-3);
            let span = null;
            for (let k = 0; k + 1 < ts.length; k++) {
              const [t0, t1] = [ts[k], ts[k + 1]];
              const holds = t0 <= 0 && t1 >= 0;
              if (t1 <= 0.1 || !holds && Math.abs(t0) > BEND_REACH_M || !turf2.booleanPointInPolygon(add(p, n, (t0 + t1) / 2), remainder)) continue;
              if (!span || holds || Math.abs(t0) < Math.abs(span[0])) span = [t0, t1];
              if (holds) break;
            }
            return span;
          };
          for (const { p, dirs } of bends) {
            const tries = dirs.map((n) => ({ n, span: spanFrom(p, n) })).filter((o) => o.span).sort((x, y) => x.span[1] - x.span[0] - (y.span[1] - y.span[0]));
            for (const { n, span } of tries) {
              const a = add(p, n, span[0] - 0.05), b = add(p, n, span[1] + 0.05), side = [-n[1], n[0]];
              const cut = turf2.polygon([[add(a, side, 0.02), add(b, side, 0.02), add(b, side, -0.02), add(a, side, -0.02), add(a, side, 0.02)]]);
              let next = null;
              try {
                next = turf2.difference(remainder, cut);
              } catch (error) {
                reportClip("difference", error, "default-floor-plan-context.cutAtBends", [remainder, cut]);
                break;
              }
              if (!next || !next.geometry || polygonsOf(next).length <= polygonsOf(remainder).length || !polygonsOf(next).every(wingLike)) continue;
              remainder = next;
              cuts++;
              break;
            }
          }
          return cuts ? polygonsOf(remainder) : null;
        }
        function decomposeIntoWings(footprint, turf2, { bends = true } = {}) {
          const polygons = polygonsOf(footprint);
          if (polygons.length !== 1) return { wings: [asFeature(footprint.geometry)], dropped: 0 };
          const ringLngLat = polygons[0][0];
          const frame = makeFrame(ringLngLat[0][0], ringLngLat[0][1]);
          let outer = cleanRing(ringLngLat.map(frame.toMeters), 0.02);
          if (outer.length < 4) return { wings: [asFeature(footprint.geometry)], dropped: 0 };
          if (ringArea(outer) < 0) outer = outer.slice().reverse();
          const holes = polygons[0].slice(1).map((ring) => cleanRing(ring.map(frame.toMeters), 0.02)).filter((ring) => ring.length >= 3);
          const courtyards = holes.filter((ring) => Math.abs(ringArea(ring)) >= COURTYARD_MIN_M2);
          const area = Math.abs(ringArea(outer)) - courtyards.reduce((sum, ring) => sum + Math.abs(ringArea(ring)), 0);
          const metricPolygon = turf2.polygon([[...outer, outer[0]], ...holes.map((ring) => [...ring, ring[0]])]);
          const bent = bends ? cutAtBends(outer, metricPolygon, turf2) : null;
          if (bent) {
            let dropped2 = 0;
            const wings2 = bent.flatMap((piece) => {
              const split = decomposeIntoWings(asFeature({ type: "Polygon", coordinates: piece.map((ring) => ring.map(frame.toDegrees)) }), turf2, { bends: false });
              dropped2 += split.dropped;
              return split.wings;
            });
            return { wings: wings2, dropped: dropped2, bent: true };
          }
          const box = longAxisOf(outer);
          if (!box || !courtyards.length && area / box.area >= WING_FILL_MAX) return { wings: [asFeature(footprint.geometry)], dropped: 0 };
          const reach = 2 * Math.sqrt(box.area);
          const { mainAxis, squareTo } = generatorGeometry();
          const axis = mainAxis(outer);
          const cuts = [], segments = [];
          const nearestHit = (p, d) => {
            const ray = turf2.lineString([add(p, d, 0.05), add(p, d, reach)]);
            let nearest = null;
            const consider = (hits) => {
              for (const hit of hits.features) {
                const distance = len(vec(p, hit.geometry.coordinates));
                if (distance > 0.1 && (!nearest || distance < nearest.distance)) nearest = { distance, point: hit.geometry.coordinates };
              }
            };
            try {
              consider(turf2.lineIntersect(ray, metricPolygon));
              for (const [a, b] of segments) consider(turf2.lineIntersect(ray, turf2.lineString([a, b])));
            } catch (_) {
              return null;
            }
            return nearest;
          };
          const candidates = [];
          const corners = (ring, minEdgeM, reflexOnly) => {
            for (let i = 0; i < ring.length; i++) {
              const prev = ring[(i + ring.length - 1) % ring.length], p = ring[i], next = ring[(i + 1) % ring.length];
              if (len(vec(prev, p)) < minEdgeM || len(vec(p, next)) < minEdgeM) continue;
              const d1 = unit(vec(prev, p)), d2 = unit(vec(p, next));
              if (reflexOnly && cross(d1, d2) >= -1e-9) continue;
              const options = [d1, [-d2[0], -d2[1]]].map((extension) => squareTo(axis, extension)).filter((d) => turf2.booleanPointInPolygon(add(p, d, 0.05), metricPolygon));
              if (options.length) candidates.push({ p, options });
            }
          };
          corners(outer, WING_CORNER_MIN_EDGE_M, true);
          courtyards.forEach((ring) => corners(ring, 2, false));
          const along = (ring, d) => {
            const t = ring.map((q) => q[0] * d[0] + q[1] * d[1]);
            return Math.max(...t) - Math.min(...t);
          };
          const wingLike = (rings) => Math.abs(ringArea(rings[0])) >= WING_MIN_M2 && Math.min(along(rings[0], axis), along(rings[0], [-axis[1], axis[0]])) >= WING_MIN_DEPTH_M;
          let remainder = metricPolygon;
          const sized = candidates.map((c) => ({ ...c, length: Math.min(...c.options.map((d) => (nearestHit(c.p, d) || { distance: Infinity }).distance)) })).sort((a, b) => a.length - b.length);
          for (const { p, options } of sized) {
            const tries = options.map((d) => ({ d, hit: nearestHit(p, d) })).filter((o) => o.hit).sort((a, b) => a.hit.distance - b.hit.distance);
            for (const { d, hit } of tries) {
              const q = hit.point, n = [-d[1], d[0]];
              const a = add(p, d, -0.05), b = add(q, d, 0.05);
              const cut = turf2.polygon([[add(a, n, 0.02), add(b, n, 0.02), add(b, n, -0.02), add(a, n, -0.02), add(a, n, 0.02)]]);
              let next = null;
              try {
                next = turf2.difference(remainder, cut);
              } catch (error) {
                reportClip("difference", error, "default-floor-plan-context.decomposeIntoWings", [remainder, cut]);
                break;
              }
              if (!next || !next.geometry || !polygonsOf(next).every(wingLike)) continue;
              remainder = next;
              segments.push([p, q]);
              cuts.push(cut);
              break;
            }
          }
          if (!cuts.length) return { wings: [asFeature(footprint.geometry)], dropped: 0 };
          const pieces = polygonsOf(remainder).map((rings) => turf2.polygon(rings));
          const wings = [], sizes = pieces.map((piece) => Math.abs(ringArea(piece.geometry.coordinates[0])));
          let dropped = 0;
          pieces.forEach((piece, index) => {
            if (sizes[index] < WING_MIN_M2) {
              dropped++;
              return;
            }
            wings.push(asFeature({ type: "Polygon", coordinates: piece.geometry.coordinates.map((ring) => ring.map(frame.toDegrees)) }));
          });
          return wings.length ? { wings, dropped } : { wings: [asFeature(footprint.geometry)], dropped: 0 };
        }
        function outlineFront(unit2, turf2) {
          const block = polygonsOf(unit2.footprint === unit2.sliceFootprint ? null : unit2.sliceFootprint)[0];
          if (unit2.wing === null || !block || block.length < 2) return null;
          const outline = turf2.lineString(block[0]);
          const ring = polygonsOf(unit2.footprint)[0][0];
          let best = null;
          for (let i = 0; i + 1 < ring.length; i++) {
            const a = ring[i], b = ring[i + 1], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const length = turf2.distance(a, b, { units: "meters" });
            if (turf2.pointToLineDistance(mid, outline, { units: "meters" }) < 0.05 && (!best || length > best.length)) best = { a, b, length };
          }
          return best ? { a: best.a, b: best.b, basis: "longest" } : null;
        }
        function storeysOf(featureOrProps, heightM, fallbackStoreyM) {
          const p = featureOrProps && featureOrProps.properties ? featureOrProps.properties : featureOrProps || {};
          const declared = [p.storeys, p.floors, p.levels, p.stories, p["building:levels"]].map(Number).find((n) => Number.isFinite(n) && n > 0);
          const ruleStorey = Number(p.urbanRule && p.urbanRule.floorHeightM);
          const unitM = Number.isFinite(ruleStorey) && ruleStorey > 0 ? ruleStorey : Number.isFinite(fallbackStoreyM) && fallbackStoreyM > 0 ? fallbackStoreyM : 3.3;
          const height = Number.isFinite(heightM) && heightM > 0 ? heightM : null;
          const floors = declared ? Math.max(1, Math.round(declared)) : height ? Math.max(1, Math.round(height / unitM)) : null;
          if (!floors) return { floors: null, storeyHeightM: unitM };
          return { floors, storeyHeightM: height ? height / floors : unitM };
        }
        function roadRunsOf(feature, frame) {
          const g = feature && feature.type === "Feature" ? feature.geometry : feature;
          if (!g) return [];
          const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : [];
          return lines.filter(Array.isArray).map((line) => line.map((p) => frame.toMeters(p)));
        }
        function nearestRoadPoint(point, roads, frame) {
          let nearest = null;
          for (const road of roads) {
            for (const run of roadRunsOf(road, frame)) {
              for (let i = 0; i < run.length - 1; i++) {
                const p = run[i], q = run[i + 1], dx = q[0] - p[0], dy = q[1] - p[1], len2 = dx * dx + dy * dy;
                if (!(len2 > 0)) continue;
                const k = Math.max(0, Math.min(1, ((point[0] - p[0]) * dx + (point[1] - p[1]) * dy) / len2));
                const c = [p[0] + k * dx, p[1] + k * dy];
                const distance = Math.hypot(c[0] - point[0], c[1] - point[1]);
                if (!nearest || distance < nearest.distance) nearest = { distance, point: c, road };
              }
            }
          }
          return nearest;
        }
        function edgesOf(ring, frame, neighbours, turf2) {
          const points = ring.slice(0, -1).map(frame.toMeters);
          const signedArea = ringArea(points);
          const outwardSign = signedArea >= 0 ? 1 : -1;
          return points.map((a, i) => {
            const b = points[(i + 1) % points.length];
            const lengthM = len(vec(a, b));
            if (lengthM < 0.5) return null;
            const d = unit(vec(a, b));
            const outward = [d[1] * outwardSign, -d[0] * outwardSign];
            const mid = add(a, vec(a, b), 0.5);
            const probe = turf2.point(frame.toDegrees(add(mid, outward, 0.35)));
            const party = (neighbours || []).some((neighbour) => {
              try {
                return turf2.booleanPointInPolygon(probe, neighbour);
              } catch (_) {
                return false;
              }
            });
            return { index: i, a: ring[i].slice(0, 2), b: ring[i + 1].slice(0, 2), aM: a, bM: b, d, outward, mid, lengthM, party };
          }).filter(Boolean);
        }
        function resolveFront(slice, roads, deps) {
          const turf2 = deps && deps.turf, neighbours = deps && deps.neighbours || [];
          if (!turf2) return null;
          const ring = outerRing(slice, turf2);
          if (!ring || ring.length < 4) return null;
          const frame = makeFrame(ring[0][0], ring[0][1]);
          const edges = edgesOf(ring, frame, neighbours, turf2);
          const exterior = edges.filter((edge) => !edge.party && edge.lengthM >= 2);
          if (!exterior.length) return null;
          const allowShortFront = !!(deps && deps.allowShortFront);
          const box = longAxisOf(edges.map((edge) => edge.aM));
          const alongAxis = !allowShortFront && box && box.aspect >= 1.15 ? exterior.filter((edge) => Math.abs(edge.d[0] * box.axis[0] + edge.d[1] * box.axis[1]) >= Math.cos(30 * Math.PI / 180)) : [];
          const candidates = alongAxis.length ? alongAxis : exterior;
          let fallbackPool = candidates;
          if (allowShortFront) {
            const partyEdges = edges.filter((edge) => edge.party);
            if (partyEdges.length) {
              const ref = partyEdges.reduce((best2, edge) => edge.lengthM > best2.lengthM ? edge : best2, partyEdges[0]);
              const perp = candidates.filter((edge) => Math.abs(edge.d[0] * ref.d[0] + edge.d[1] * ref.d[1]) < 0.5);
              if (perp.length) fallbackPool = perp;
            }
          }
          const longest = fallbackPool.reduce((best2, edge) => edge.lengthM > best2.lengthM ? edge : best2, fallbackPool[0]);
          const fallback = { a: longest.a, b: longest.b, basis: "longest", street: null, distanceM: null };
          const roadList = Array.isArray(roads) ? roads.filter(Boolean) : [];
          if (!roadList.length) return fallback;
          let best = null;
          for (const edge of candidates) {
            const nearest = nearestRoadPoint(edge.mid, roadList, frame);
            if (!nearest) continue;
            const facing = (nearest.point[0] - edge.mid[0]) * edge.outward[0] + (nearest.point[1] - edge.mid[1]) * edge.outward[1] > 0;
            const score = (facing ? nearest.distance : 1e4 + nearest.distance) - edge.lengthM * 1e-3;
            if (!best || score < best.score) best = { edge, score, nearest, facing };
          }
          if (!best || !best.facing) return fallback;
          const props = best.nearest.road && best.nearest.road.properties || {};
          return {
            a: best.edge.a,
            b: best.edge.b,
            basis: "street",
            distanceM: Math.round(best.nearest.distance * 10) / 10,
            street: { name: props.name || props.street_name || props.title || null, highway: props.highway_type || props.highway || null, id: props.osm_id ?? props.street_id ?? props.proposalId ?? null }
          };
        }
        function blindEdgesFor(slice, parcel, roads, front, deps) {
          const turf2 = deps && deps.turf, setbackM = deps && deps.setbackM || 3;
          if (!turf2 || !parcel || !parcel.geometry) return [];
          const ring = outerRing(slice, turf2);
          if (!ring || ring.length < 4) return [];
          const frame = makeFrame(ring[0][0], ring[0][1]);
          const frontMid = front ? add(frame.toMeters(front.a), vec(frame.toMeters(front.a), frame.toMeters(front.b)), 0.5) : null;
          const roadList = Array.isArray(roads) ? roads.filter(Boolean) : [];
          return edgesOf(ring, frame, [], turf2).filter((edge) => {
            if (frontMid && len(vec(edge.mid, frontMid)) < 0.5) return false;
            const outside = add(edge.mid, edge.outward, setbackM);
            let insideParcel = false;
            try {
              insideParcel = turf2.booleanPointInPolygon(turf2.point(frame.toDegrees(outside)), parcel);
            } catch (_) {
              insideParcel = true;
            }
            if (insideParcel) return false;
            const nearRoad = nearestRoadPoint(add(edge.mid, edge.outward, 1), roadList, frame);
            if (nearRoad && nearRoad.distance <= setbackM) return false;
            for (const road of roadList) {
              if (polygonsOf(road).length) {
                try {
                  if (turf2.booleanPointInPolygon(turf2.point(frame.toDegrees(outside)), road)) return false;
                } catch (_) {
                }
              }
            }
            return true;
          }).map((edge) => ({ a: edge.a, b: edge.b }));
        }
        const sameBuilding = (a, b) => {
          const pa = a && a.properties || {}, pb = b && b.properties || {};
          if (pa.proposalId === void 0 || pa.proposalId === null || String(pa.proposalId) !== String(pb.proposalId)) return false;
          if (pa.buildingId && pa.buildingId === pb.buildingId) return true;
          return pa.buildingIndex !== void 0 && pa.buildingIndex === pb.buildingIndex;
        };
        function neighbourPool(owner, proposed, existing, turf2) {
          const bbox = bboxOf(owner, turf2);
          if (!bbox) return [];
          const out = [];
          for (const feature of Array.isArray(proposed) ? proposed : []) {
            if (!feature || feature === owner || !feature.geometry || sameBuilding(feature, owner)) continue;
            const b = bboxOf(feature, turf2);
            if (b && bboxesOverlap(bbox, b, NEIGHBOUR_PAD_DEG)) out.push(feature);
          }
          for (const feature of Array.isArray(existing) ? existing : []) {
            if (!feature || feature === owner || !feature.geometry) continue;
            const b = bboxOf(feature, turf2);
            if (!b || !bboxesOverlap(bbox, b, NEIGHBOUR_PAD_DEG)) continue;
            let overlap = null;
            try {
              overlap = turf2.intersect(owner, feature);
            } catch (error) {
              reportClip("intersect", error, "default-floor-plan-context.neighbourPool", [owner, feature]);
              overlap = null;
            }
            if (overlap && areaOf(overlap, turf2) > 1) continue;
            out.push(feature);
          }
          return out;
        }
        function streetCellKey(feature, turf2) {
          const b = bboxOf(feature, turf2);
          if (!b) return null;
          return `${Math.floor((b[0] + b[2]) / 2 / STREET_CELL_DEG)}:${Math.floor((b[1] + b[3]) / 2 / STREET_CELL_DEG)}`;
        }
        function streetCellBbox(key) {
          const [i, j] = String(key).split(":").map(Number);
          const r = (value) => Math.round(value * 1e6) / 1e6;
          return [
            r(i * STREET_CELL_DEG - STREET_CELL_MARGIN_DEG),
            r(j * STREET_CELL_DEG - STREET_CELL_MARGIN_DEG),
            r((i + 1) * STREET_CELL_DEG + STREET_CELL_MARGIN_DEG),
            r((j + 1) * STREET_CELL_DEG + STREET_CELL_MARGIN_DEG)
          ];
        }
        function regionOf(cityConfig) {
          const locale = cityConfig && cityConfig.currency && cityConfig.currency.locale;
          const match = typeof locale === "string" && locale.match(/[-_]([A-Za-z]{2})$/);
          return match ? match[1].toUpperCase() : null;
        }
        function eraRulesFor(featureOrProps, storeyHeightM, floors) {
          const p = featureOrProps && featureOrProps.properties ? featureOrProps.properties : featureOrProps || {};
          const year = [p.year, p.yearBuilt, p.year_built, p.start_date, p.built, p.construction_year].map((value) => parseInt(String(value || "").slice(0, 4), 10)).find((n) => Number.isFinite(n) && n > 1500);
          const era = year ? year < 1945 ? "prewar" : year < 1990 ? "postwar" : "contemporary" : storeyHeightM >= 3.4 ? "prewar" : storeyHeightM <= 3.05 && floors >= 4 ? "postwar" : "contemporary";
          const byEra = {
            prewar: { era, liftPolicy: "never", maxApartmentM2: 160, balconies: false, garage: "never", groundFloorUse: floors >= 3 ? "commercial" : "residential" },
            postwar: { era, liftFromFloors: 6, garage: "never", groundFloorUse: "residential" },
            contemporary: { era }
          };
          return byEra[era];
        }
        function steppedBuilding(parts, turf2, storeyFallbackM) {
          const plates = parts.map(({ feature, heightM }) => ({ feature, ...storeysOf(feature, heightM, storeyFallbackM) })).filter((plate) => plate.floors && polygonsOf(plate.feature.geometry).length);
          if (plates.length < 2) return null;
          const tallest = plates.reduce((top, plate) => plate.floors > top.floors ? plate : top, plates[0]);
          let footprint = asFeature(plates[0].feature.geometry);
          for (const plate of plates.slice(1)) {
            try {
              footprint = turf2.union(footprint, asFeature(plate.feature.geometry)) || footprint;
            } catch (error) {
              reportClip("union", error, "default-floor-plan-context.steppedBuilding", [footprint, plate.feature]);
            }
          }
          try {
            const closed = turf2.buffer(turf2.buffer(footprint, 0.05, { units: "meters" }), -0.05, { units: "meters" });
            if (closed && polygonsOf(closed.geometry).length) footprint = closed;
          } catch (error) {
            reportClip("buffer", error, "default-floor-plan-context.steppedBuilding.close", [footprint]);
          }
          const byHeight = plates.slice().sort((a, b) => a.floors - b.floors);
          const storeyUses = Array.from({ length: tallest.floors }, (_, level) => {
            const part = byHeight.find((plate) => plate.floors > level);
            const uses = buildingUse().storeyUsesOf(part.feature.properties, part.floors);
            return uses[level] || "residential";
          });
          return {
            footprint: asFeature(footprint.geometry),
            floors: tallest.floors,
            storeyHeightM: tallest.storeyHeightM,
            plates: plates.map((plate) => ({ footprint: asFeature(plate.feature.geometry), floors: plate.floors })),
            storeyUses
          };
        }
        function planBuilding(subject, context) {
          const { turf: turf2, generator, parcels, neighbours, roads, heightM, storeyFallbackM, cache, owner } = context;
          if (!turf2 || !generator) throw new Error("default-floor-plan-context: turf and the generator are required");
          const ownerProps = (owner || subject).properties || {};
          const stepped = Array.isArray(context.parts) && context.parts.length > 1 ? steppedBuilding(context.parts, turf2, storeyFallbackM) : null;
          const whole = { footprint: stepped ? stepped.footprint : asFeature(subject.geometry), parcelFeature: null, parcelId: null, unsliced: true };
          const slices = context.existing || stepped || !ownerProps.urbanRule ? [whole] : sliceBuildingByParcels(subject, parcels, turf2);
          const { floors, storeyHeightM } = stepped || storeysOf(subject, heightM, storeyFallbackM);
          const storeyUses = stepped ? stepped.storeyUses : floors ? buildingUse().storeyUsesOf(ownerProps, floors) : [];
          const baseId = context.existing ? `existing/${ownerProps.object_id ?? ownerProps.id ?? ownerProps.osm_id ?? geometryHash(subject)}` : `${ownerProps.proposalId ?? "local"}/${ownerProps.buildingIndex ?? 0}`;
          const typology = ownerProps.urbanRule && ownerProps.urbanRule.typology ? String(ownerProps.urbanRule.typology) : ownerProps.typology || void 0;
          const around = Array.isArray(neighbours) ? neighbours : [];
          const aroundHash = hashText(around.map(geometryHash).join(","));
          const access = buildingUse().layoutAccess(context.accessOverride, ownerProps);
          const rules = {
            ...context.region ? { region: context.region } : {},
            ...context.existing && floors ? eraRulesFor(subject, storeyHeightM, floors) : {},
            ...context.rules || {},
            ...access.access !== "auto" ? { access: access.access, accessBasis: access.basis } : {}
          };
          const rulesHash = hashText(JSON.stringify(rules));
          const isHouseSlice = (footprint) => {
            const reg = String(rules.region || "").toUpperCase();
            if (reg !== "GB" && rules.scheme !== "house") return false;
            if (rules.scheme === "apartment" || rules.access === "corridor" || typology === "block") return false;
            if (!floors || floors < 1 || floors > 4) return false;
            if (context.stairs && context.stairs.count > 1) return false;
            if (storeyUses.length && storeyUses.every((u) => u !== "residential")) return false;
            const a = areaOf(footprint, turf2);
            return a >= 24 && a <= 165;
          };
          const units = [];
          let droppedWings = 0;
          slices.forEach((slice, index) => {
            const keepWhole = stepped || isHouseSlice(slice.footprint);
            const { wings, dropped } = keepWhole ? { wings: [slice.footprint], dropped: 0 } : decomposeIntoWings(slice.footprint, turf2);
            droppedWings += dropped;
            wings.forEach((wing, wingIndex) => units.push({ ...slice, footprint: wing, sliceFootprint: slice.footprint, sliceIndex: index, wing: wings.length > 1 ? wingIndex : null }));
          });
          const footprints = units.map((unit2) => unit2.footprint);
          const results = units.map((unit2, index) => {
            const siblings = footprints.filter((_, i) => i !== index);
            const nearby = [...siblings, ...around];
            const front = context.front && Array.isArray(context.front.a) && Array.isArray(context.front.b) ? { basis: "known", ...context.front } : roads ? resolveFront(unit2.footprint, roads, { turf: turf2, neighbours: nearby, allowShortFront: !stepped && isHouseSlice(unit2.footprint) }) : outlineFront(unit2, turf2);
            const setbackM = rules.blindFacadeSetbackM || generator.DEFAULT_RULES && generator.DEFAULT_RULES.blindFacadeSetbackM || 3;
            const blindEdges = blindEdgesFor(unit2.footprint, unit2.parcelFeature, roads, front, { turf: turf2, setbackM });
            const key = [
              baseId,
              unit2.sliceIndex,
              unit2.wing ?? "-",
              geometryHash(unit2.footprint),
              floors,
              Math.round(storeyHeightM * 1e3),
              front ? `${front.basis}:${front.a.join(",")}:${front.b.join(",")}` : "nofront",
              blindEdges.length,
              aroundHash,
              rulesHash,
              typology || "",
              storeyUses.join(","),
              ...context.reconstruct ? ["reconstruct", hashText(JSON.stringify(context.observedFacades || null))] : [],
              ...context.passages?.length ? ["passages", hashText(JSON.stringify(context.passages))] : [],
              ...context.stairs ? ["stairs", hashText(JSON.stringify(context.stairs))] : [],
              stepped ? hashText(stepped.plates.map((plate) => `${plate.floors}:${geometryHash(plate.footprint)}`).join(";")) : "-",
              context.emitRooms ? "rooms" : ""
            ].join("|");
            let result = cache ? cache.get(key) : null;
            if (result && cache) {
              cache.delete(key);
              cache.set(key, result);
            }
            if (!result) {
              result = generator.planDefaultFloorPlans({
                footprint: unit2.footprint,
                floors,
                storeyHeightM,
                neighbours: nearby,
                front,
                blindEdges,
                typology,
                storeyUses,
                ...context.reconstruct ? { reconstruct: true, observedFacades: context.observedFacades } : {},
                ...stepped ? { plates: stepped.plates } : {},
                ...context.passages?.length ? { passages: context.passages } : {},
                ...context.stairs ? { stairs: context.stairs } : {},
                buildingId: `${baseId}/${unit2.sliceIndex}${unit2.wing !== null && unit2.wing !== void 0 ? `/w${unit2.wing}` : ""}`
              }, { turf: turf2, rules, ...context.emitRooms ? { emitRooms: true } : {} });
              if (cache) cacheResult(cache, key, result);
            }
            return { ...unit2, key, result };
          });
          return { floors, storeyHeightM, slices: results, droppedWings };
        }
        function createStreetLoader({ read, onIdle = () => {
        }, onError = () => {
        }, maxConcurrent = 2, maxEntries = 64 }) {
          const entries = /* @__PURE__ */ new Map(), active = /* @__PURE__ */ new Map(), queue = [], waiters = [];
          function idle() {
            if (!active.size && !queue.length) {
              waiters.splice(0).forEach((resolve) => resolve());
              onIdle();
            }
          }
          function pump() {
            while (active.size < maxConcurrent && queue.length) {
              const [key, entry] = queue.shift(), controller = new AbortController();
              active.set(key, controller);
              Promise.resolve().then(() => read(key, controller.signal)).then((features) => {
                if (entries.get(key) === entry && !controller.signal.aborted) {
                  entry.features = features;
                  entry.pending = false;
                }
              }).catch((error) => {
                if (entries.get(key) !== entry || controller.signal.aborted) return;
                entry.features = [];
                entry.pending = false;
                onError(error, key);
              }).finally(() => {
                if (active.get(key) !== controller) return;
                active.delete(key);
                pump();
                idle();
              });
            }
          }
          function get(key) {
            const existing = entries.get(key);
            if (existing) {
              entries.delete(key);
              entries.set(key, existing);
              return existing.features;
            }
            if (entries.size >= maxEntries) {
              const oldest = [...entries].find(([, entry2]) => !entry2.pending)?.[0];
              if (oldest === void 0) return null;
              entries.delete(oldest);
            }
            const entry = { features: null, pending: true };
            entries.set(key, entry);
            queue.push([key, entry]);
            pump();
            return null;
          }
          function cancel(clear = false) {
            active.forEach((controller) => controller.abort());
            active.clear();
            queue.length = 0;
            for (const [key, entry] of entries) if (clear || entry.pending) entries.delete(key);
            waiters.splice(0).forEach((resolve) => resolve());
          }
          return {
            get,
            cancel,
            get pending() {
              return active.size + queue.length;
            },
            get size() {
              return entries.size;
            },
            whenIdle: () => !active.size && !queue.length ? Promise.resolve() : new Promise((resolve) => waiters.push(resolve))
          };
        }
        const api = {
          STREET_CELL_DEG,
          hashText,
          sliceBuildingByParcels,
          decomposeIntoWings,
          storeysOf,
          steppedBuilding,
          resolveFront,
          blindEdgesFor,
          neighbourPool,
          streetCellKey,
          streetCellBbox,
          regionOf,
          eraRulesFor,
          planBuilding,
          createStreetLoader
        };
        global.__defaultFloorPlanContext = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // src/planner/default-floor-plan-worker-client.js
  var require_default_floor_plan_worker_client = __commonJS({
    "src/planner/default-floor-plan-worker-client.js"(exports, module) {
      (function(global) {
        "use strict";
        function create({ spawn, timeoutMs = 1e4, setTimer = setTimeout, clearTimer = clearTimeout }) {
          let worker = null, pending = null, sequence = 0;
          function stop(error) {
            worker?.terminate();
            worker = null;
            if (pending) {
              const request = pending;
              pending = null;
              clearTimer(request.timer);
              request.reject(error);
            }
          }
          function dispose() {
            stop(Object.assign(new Error("Layout calculation cancelled."), { name: "AbortError" }));
          }
          function plan(feature, context) {
            if (pending) return Promise.reject(new Error("A layout calculation is already in progress."));
            return new Promise((resolve, reject) => {
              if (!worker) {
                try {
                  worker = spawn();
                } catch (error) {
                  reject(error);
                  return;
                }
                const active = worker;
                worker.onmessage = ({ data }) => {
                  if (!pending || data?.id !== pending.id) return;
                  const request = pending;
                  pending = null;
                  clearTimer(request.timer);
                  if (data.error) request.reject(Object.assign(new Error(data.error.message), { name: data.error.name || "Error" }));
                  else request.resolve(data.result);
                };
                worker.onerror = (event) => {
                  if (worker !== active) return;
                  event.preventDefault?.();
                  stop(new Error(event.message || "Layout worker failed."));
                };
              }
              const id = ++sequence;
              pending = { id, resolve, reject, timer: setTimer(() => stop(new Error("Layout calculation exceeded its time limit.")), timeoutMs) };
              const { turf: turf2, generator, cache, ...input } = context;
              try {
                worker.postMessage({ id, feature, context: input });
              } catch (error) {
                stop(error);
              }
            });
          }
          return { plan, dispose, get pending() {
            return !!pending;
          } };
        }
        const api = { create };
        global.__defaultFloorPlanWorker = api;
        if (typeof module !== "undefined" && module.exports) module.exports = api;
      })(typeof window !== "undefined" ? window : globalThis);
    }
  });

  // interior-version:package-version
  var require_package_version = __commonJS({
    "interior-version:package-version"(exports, module) {
      module.exports = { version: "1.37.0" };
    }
  });

  // src/planner.cjs
  var require_planner = __commonJS({
    "src/planner.cjs"(exports, module) {
      var geometry = require_geometry();
      var root = typeof window !== "undefined" ? window : globalThis;
      if (!root.__buildingFloorPlans) root.__buildingFloorPlans = geometry;
      var buildingUse = require_building_use();
      var rooms = require_default_floor_plan_rooms();
      var generator = require_default_floor_plans();
      var core = require_default_floor_plan_core();
      var house = require_default_floor_plan_house();
      var context = require_default_floor_plan_context();
      var workerClient = require_default_floor_plan_worker_client();
      var clipReport = require_clip_report();
      module.exports = { version: require_package_version().version, generator, rooms, core, house, context, buildingUse, workerClient, clipReport };
    }
  });
  return require_planner();
})();
if (typeof module === "object" && module.exports) module.exports = InteriorPlanner;
