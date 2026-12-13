<!-- Runtime performance contracts and representative workloads for the Colosseum map and planning workflows. -->
# Consensus Builder responsiveness

## Lists and selection

The map badge and Designs list share the first page of the public index. The badge uses the API total plus local-only designs. The list displays 50 cards at a time. Search immediately filters the available records and then queries the public index by title, author or content identifier. Load more continues from each feed's own offset. Local records are indexed once per store revision and backend. An applied local copy has priority when several copies share an identifier.

The list reuses cards through search, sorting and selection. A selected row stays busy while its map preview is being read. Only the current selection may draw or open an inspector. Agreements and property offers load independently under the same tab. [Lists](../frontend/js/lists-panel.js) · [Design index](../frontend/js/proposals/design-sync.js) · [Design API](../backend/routes/designs.js)

An open parcel keeps its active tab and offers when a background design lookup adds choices. The point and neighbour lookups share a single publication listener for the spot. A new visit reads offers again.

## Opening the map

The production stage combines the map's styles in declaration order. The bundle, optional styles and locale dictionaries use content-derived URLs. Road drawing, the building-block dialog and individual critics load from their controls. The globe starts its coverage and Three.js core reads together. Model mode requests its additional loaders when needed. [Static build](../frontend/build-static.cjs) · [Optional tools](../frontend/js/optional-tools-loader.js) · [Globe](../frontend/js/world/globe.js)

The [block inspector](../frontend/js/urban-blocks-view.js) loads the subdivision playground, its styles and street proposal code on **See how** or when a link contains a layout. A failed download leaves the layout available for retry. [Road actions](../frontend/js/proposals/road-actions.js) use the map's shared profile geometry to decide whether editing is available. The details panel, command palette and [drawing panel](../frontend/js/road-drawing.js) load the same cross-section editor on first use. Its stylesheet also serves the building layers dialog and stays in the map bundle. Keyboard shortcuts and progress indicators remain available throughout.

Editing a park, square, lake or building's surroundings loads the [structure geometry editor](../frontend/js/structure-geometry-editor.js) and its two control scripts. A new draft and its edit lock wait until the scripts are ready and the selection is still current. The parent building editor stays available during the download. The map uses the same icons as the editor, so their styles stay in the map bundle.

[Plan stats and Compare](../frontend/js/proposals/plan-stats.js) load from their controls or a shared stats link. An agreement's Money tab loads [parcel pricing](../frontend/js/proposals/plan-money.js) separately. Both paths use the same [measurements and price assumptions](../frontend/js/proposals/plan-measurements.js). Choosing **Change assumptions** in Money opens Plan stats and editing a price updates the figures in both places.

A compact plan link verifies its plan and reads the same-origin application shell in parallel. Its saved city, language, layers and camera are restored before the application opens its workspace. Explicit URL settings take precedence. The app consumes the same verified plan for that backend and content identifier. [Compact entry](../frontend/js/plan-entry.js) · [View restoration](../frontend/js/named-plans.js)

When a tool opens, its scripts download together and run in dependency order. A failure stops execution before any dependent script runs. A retry reuses dependencies that already ran. [Optional tools](../frontend/js/optional-tools-loader.js)

The [model loader](../frontend/js/map-mode-loader.js) starts Three.js, its line modules and the model scripts together. A photo request also starts downloading the photo scripts at this point. Only the current request can enter a view. Ground cover and greenery take their first extent from the positioned camera and loaded buildings. A wider view can extend it. The model and rail station placement share the city's rail and tram data. Opening a 2D map, changing cities and placing a bus stop leave those files unloaded.

### Cold 2D startup

The reference map requests **107 local JavaScript files** through map readiness, totalling **6,437,186 bytes** in the production build. Compressing each file separately with Node's `gzipSync` gives **2,011,271 bytes**. This includes vendor libraries and city data. The city index and coverage data used to choose the starting location account for 699,648 bytes before compression. The count excludes the two mocked configuration scripts, inline code, workers, styles, tiles and API responses.

The agreement editor and panel, road drawing, 3D mode and the tools below stay out of this path. Opening Create from Lists → Agreements loads the agreement editor. Each row assumes a first open from the fresh map. Plan stats and Money share one script (2,153 bytes after gzip), downloaded once even if they open together.

| Tool | Scripts | JavaScript bytes after gzip |
|---|---:|---:|
| Cross-section editor | 1 | 22,641 |
| Subdivision playground | 2 | 9,030 |
| Structure geometry editor | 3 | 17,393 |
| Plan stats or Compare | 2 | 21,542 |
| Agreement Money, from an open agreement | 2 | 3,071 |

The subdivision playground also requests a stylesheet (2,225 bytes after gzip). Its preview and layout workers run separately.

To repeat the measurement, stage the frontend with [build-static.cjs](../frontend/build-static.cjs). Use a fresh Chromium profile at 1280 × 800 with English, reduced motion and the introduction dismissed. Select the city containing 45.80025° N, 15.9822° E and center the map there at zoom 17. Stub the basemap and API with the browser test helpers. Collect distinct local script paths and Chromium JavaScript coverage from navigation until `whenAppBooted()` resolves and the Leaflet map is visible. Split bundle coverage at the build's `/* source: … */` markers. Count a function as entered if its outermost range ran at least once. This measures a single startup path. It cannot establish how often people open a tool or how quickly the map loads on a phone.

## Plan stats, Compare and Apply

Plan stats opens with the plan title and exact member count when known. Compare opens with its columns in selection order and measures up to two at once. Authored figures, land classification and apartment layouts appear as their inputs become available. Closing the dialog cancels outstanding preparation and stops late results from repainting. Completed geometry can be reused for the same ground and scope. Prepared snapshots have a short freshness window and depend on the plan revision, backend, parcel sources and local store revision.

Analysis, private Apply and draft links share the same member binding. Browser providers receive members grouped by city, source and snapshot. Server-backed binding uses at most six concurrent member reads. Responses retain member order. Private Apply reports completed designs in a notice that stays visible when the plan panel closes. Cancel stops binding before any map changes. Once binding finishes, the existing progress dialog takes over while the ordered parcel mutation runs. [Plan analysis](../frontend/js/plan-analysis.js) · [Plan figures](../frontend/js/proposals/plan-stats.js) · [Apply](../frontend/js/plan-workspace.js)

## Map movement and editing

Parcel cells and drafts resolve the requested city directly. The [parcel reader](../frontend/js/parcels/fetch.js) follows the Croatian register's [page contract](source-adapters.md) through the last page. When the last consumer leaves a pending cell, its cancellation reaches the network request, including direct fallback reads. A cancelled read never counts as a provider outage.

Title and description changes save immediately and keep the preview mounted. Dragging an entire park, square or lake moves its editor panes together while placement checks the boundary. Release commits the exact coordinates from the starting geometry as one undoable edit.

Growth controls update their labels immediately and draw at most once per animation frame. A change to the set of raised buildings or the site triggers fresh footprint, surroundings and boundary checks. A height-only update keeps those layers and publishes the new heights and density. Done and conversion to Freeform use the latest input even before the next frame.

Building cell arrivals and removals publish changed footprint IDs. The 2D building layer processes them in animation-frame slices with an eight-millisecond work target. Global presentation changes can still reconcile the whole layer. Dog, Hare and Beaver take their panels' visible extent into account when framing an assessment. An explicit route or location control can still move the camera.

Road preview geometry follows the latest pointer event each frame. The price and acquisition difficulty share the underlying parcel measurements. Upload handlers await exclusive asynchronous writes before returning a stored model, image or metadata URL. [Building layer](../frontend/js/map-core.js) · [Critic camera](../frontend/js/proposals/critic-tour.js) · [Road drawing](../frontend/js/road-drawing.js) · [Upload storage](../backend/routes/file-storage.js)

## Representative workloads

- Use Alatau at 43.7984° N, 77.0911° E, zoom 16. In an empty workspace and then with Courtyard's 113 designs imported, search for “garden”, clear the query, and select Courtyard followed by Garden streets with the first read held back. Check the final result set, keyboard focus and the plan actually drawn.
- Open imported and published Courtyard in Plan stats. Compare the parcel counts, land and new buildings, then close a dialog while its inputs are pending. Measure time to the dialog and time to populated figures separately.
- Apply the private Courtyard plan from a fresh browser workspace, then unapply its members and repeat in the same tab. Time parcel binding and the subsequent map update separately. Hold a binding request to check that Cancel still works after closing the plan panel, leaves the authored map intact, and allows a retry.
- For cold startup use a fresh browser profile and the locally staged production build. Record the viewport, network latency and throughput, resource body sizes and readiness. For a compact 3D link count main-document navigations and backend plan reads separately.
- For dense footprint rendering start at 45.8116° N, 15.9786° E, zoom 18 in Zagreb. Pan 2,050 pixels east and back. Record full scans, incremental IDs processed and the longest rendering slice. A revisited cached viewport should incur no cell repaint.

Production latency percentiles, physical-phone GPU performance, wallet confirmation times and database query costs need their own measurements.
