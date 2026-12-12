<!-- Runtime performance contracts and representative workloads for the Colosseum map and planning workflows. -->
# Consensus Builder responsiveness

## Lists and selection

The map badge and Designs list share the first page of the public index. The badge uses the API total plus local-only designs. The list displays 50 cards at a time. Search immediately filters the available records and then queries the public index by title, author or content identifier. Load more continues from each feed's own offset. Local records are indexed once per store revision and backend. An applied local copy has priority when several copies share an identifier.

The list reuses cards through search, sorting and selection. A selected row stays busy while its map preview is being read. Only the current selection may draw or open an inspector. Agreements and property offers load independently under the same tab. [Lists](../frontend/js/lists-panel.js) · [Design index](../frontend/js/proposals/design-sync.js) · [Design API](../backend/routes/designs.js)

## Opening the map

The production stage combines the map's styles in declaration order. The bundle, optional critic styles and locale dictionaries use content-derived URLs. Road drawing, the building-block dialog and individual critics load from their controls. Shared corridor geometry, keyboard shortcuts and progress indicators remain available to the map. The globe starts its coverage and Three.js core reads together. Model mode requests its additional loaders when needed. [Static build](../frontend/build-static.cjs) · [Optional tools](../frontend/js/optional-tools-loader.js) · [Globe](../frontend/js/world/globe.js)

A compact plan link verifies its plan and reads the same-origin application shell in parallel. Its saved city, language, layers and camera are restored before the application opens its workspace. Explicit URL settings take precedence. The app consumes the same verified plan for that backend and content identifier. [Compact entry](../frontend/js/plan-entry.js) · [View restoration](../frontend/js/named-plans.js)

### Cold 2D startup

A fresh Zagreb map requests **108 local JavaScript files** through map readiness, totalling **6,685,964 bytes** in the production build. Compressing each file separately with Node's `gzipSync` gives **2,081,641 bytes**. This includes vendor libraries and city data. It excludes the two mocked configuration scripts, inline code, workers, styles, tiles and API responses. The agreement editor and panel, road drawing and 3D mode stay out of this path. Opening Create from Lists → Agreements loads the editor.

To repeat the measurement, stage the frontend with [build-static.cjs](../frontend/build-static.cjs). Use fresh Chromium at 1280 × 800, English, reduced motion, introduction dismissed, Zagreb at 45.80025, 15.9822 and zoom 17. Stub the basemap and API with the browser test helpers. Collect distinct local script paths and Chromium JavaScript coverage from navigation until `whenAppBooted()` resolves and the Leaflet map is visible. Split bundle coverage at the build's `/* source: … */` markers. Count a function as entered if its outermost range ran at least once. This measures a single startup path. It cannot establish how often people open a tool or how quickly the map loads on a phone.

### Candidates for loading on demand

The four scripts below account for 236,458 bytes. Removing their sections in memory and recompressing the affected bundles reduces the estimate by **66,305 bytes**, about **3.2%** of startup JavaScript after gzip. Actual savings depend on which shared functions stay and the cost of loading each tool. The city index and boot coverage data alone account for another 699,648 bytes before compression. They participate in choosing the starting location.

| Candidate, in suggested order | Built bytes | Functions entered | What needs to keep working |
|---|---:|---:|---|
| [Urban blocks playground](../frontend/js/urban-blocks-playground.js) | 27,578 | 1 of 42 | Both the preview button and shared links open it from [urban-blocks-view.js](../frontend/js/urban-blocks-view.js). Route both through the same loader and check that the intended block is still selected when it resolves. |
| [Corridor editor](../frontend/js/corridor-editor.js) | 87,144 | 1 of 94 | Keep shared profile geometry, eligibility checks and open state available. Cover editing an existing road and opening the cross-section during road drawing. |
| [Structure geometry editor](../frontend/js/structure-geometry-editor.js) | 52,990 | 1 of 114 | Building surroundings and proposal adapters open it synchronously. Preserve selection and edit locks while loading, keyboard editing and reopening a saved draft. |
| [Plan stats](../frontend/js/proposals/plan-stats.js) | 68,746 | 3 of 83 | Separate shared pricing first. The agreement panel checks for `PlanStatsMoney` synchronously and would silently hide Money if it were missing. Exercise Lists, Compare, shared stats links and an agreement opened first. |

Start with the playground because it has two entry points in one file. Use the existing [optional tool loader](../frontend/js/optional-tools-loader.js). Check concurrent opens, busy state, focus, retry after a failed download and narrow screens. Measure both cold startup and the first open before taking on another editor.

### Potentially unused functions

The private `centerOnDraft` in [proposal-editor-shell.js](../frontend/js/proposal-editor-shell.js) has no caller in its closure. Check draft framing and reopening first. The following classic-script functions also have no references by name outside their declarations across application code, markup, scripts and tests. They may be reached by computed names. Verify each group independently before removing it.

- [Copying designs](../frontend/js/proposals/copy.js) — `hydrateParcelsForCopy`, `reselectParcelsForCopy` and `seedPendingGeometryFromProposal`. Exercise copying a building and road after reload. Keep the building seed helpers used by editors.
- [Design lists](../frontend/js/proposals/list-ui.js) and [sharing](../frontend/js/proposals/dialog-share.js) — `applyProposalListFilters`, `fitMapToAppliedProposals`, `scheduleDebouncedProposalListModalRender` and `showProposalWaitingPopupTemporary`. Check search, map framing and rejected transactions.
- [Layer rendering](../frontend/js/proposals/layer-render.js) and [corridor editing](../frontend/js/corridor-editor.js) — `clearProposalBackgroundLayers`, `clearProposalAcceptedLayers` and `corridorEditorEdgeFillCuts`. Check applying and unapplying designs and editing the road edge.

## Plan stats, Compare and Apply

Plan stats opens with the plan title and exact member count when known. Compare opens with its columns in selection order and measures up to two at once. Authored figures, land classification and apartment layouts appear as their inputs become available. Closing the dialog cancels outstanding preparation and stops late results from repainting. Completed geometry can be reused for the same ground and scope. Prepared snapshots have a short freshness window and depend on the plan revision, backend, parcel sources and local store revision.

Analysis, private Apply and draft links share the same member binding. Browser providers receive members grouped by city, source and snapshot. Server-backed binding uses at most six concurrent member reads. Responses retain member order. Private Apply reports completed designs in a notice that stays visible when the plan panel closes. Cancel stops binding before any map changes. Once binding finishes, the existing progress dialog takes over while the ordered parcel mutation runs. [Plan analysis](../frontend/js/plan-analysis.js) · [Plan figures](../frontend/js/proposals/plan-stats.js) · [Apply](../frontend/js/plan-workspace.js)

## Map movement and editing

Building cell arrivals and removals publish changed footprint IDs. The 2D building layer processes them in animation-frame slices with an eight-millisecond work target. Global presentation changes can still reconcile the whole layer. Dog, Hare and Beaver take their panels' visible extent into account when framing an assessment. An explicit route or location control can still move the camera.

Road preview geometry follows the latest pointer event each frame. The price and acquisition difficulty share the underlying parcel measurements. Upload handlers await exclusive asynchronous writes before returning a stored model, image or metadata URL. [Building layer](../frontend/js/map-core.js) · [Critic camera](../frontend/js/proposals/critic-tour.js) · [Road drawing](../frontend/js/road-drawing.js) · [Upload storage](../backend/routes/file-storage.js)

## Representative workloads

- Use Alatau at 43.7984° N, 77.0911° E, zoom 16. In an empty workspace and then with Courtyard's 113 designs imported, search for “garden”, clear the query, and select Courtyard followed by Garden streets with the first read held back. Check the final result set, keyboard focus and the plan actually drawn.
- Open imported and published Courtyard in Plan stats. Compare the parcel counts, land and new buildings, then close a dialog while its inputs are pending. Measure time to the dialog and time to populated figures separately.
- Apply the private Courtyard plan from a fresh browser workspace, then unapply its members and repeat in the same tab. Time parcel binding and the subsequent map update separately. Hold a binding request to check that Cancel still works after closing the plan panel, leaves the authored map intact, and allows a retry.
- For cold startup use a fresh browser profile and the locally staged production build. Record the viewport, network latency and throughput, resource body sizes and readiness. For a compact 3D link count main-document navigations and backend plan reads separately.
- For dense footprint rendering start at 45.8116° N, 15.9786° E, zoom 18 in Zagreb. Pan 2,050 pixels east and back. Record full scans, incremental IDs processed and the longest rendering slice. A revisited cached viewport should incur no cell repaint.

Production latency percentiles, physical-phone GPU performance, wallet confirmation times and database query costs need their own measurements.
