<!-- Storage, source-adapter and rendering contract for optional architectural interiors. -->
# Building floor models

**X-ray** opens from **Buildings and massing → Display → Floor plans**, on the 2D map and in the model view alike, with one set of controls (`frontend/js/xray-controls.js`). The planning sheet closes and the map shows **Proposed**, **Built** and **Close X-ray**. Proposed shows interiors of design buildings, including in Photo view; on the 2D map (`frontend/js/xray-2d.js`, from zoom 17) each building is drawn from above at its open storey, its flats hovered for their name and chosen by a click. Built shows interiors of existing buildings near the camera, or near the map's centre on the 2D map: a building's own floor model where it has one, else its estimated layout. Switching views keeps X-ray, the chosen building and flat and the open storey: the page address carries them. A building's estimated flats, and so their numbers, come from one source for both views (`frontend/js/estimated-layouts.js`): each building is planned once per page, only after its street data and neighbouring buildings have loaded, and both views show that layout; a building whose inputs cannot be loaded shows no estimated layout, and the note says so. Both use available floor models and estimate residential layouts where possible. Select a flat on the map or in the apartment picker. The apartments panel docks on the left. In its **Building overview** the open storey's row is marked and kept in view as storeys are opened on the model, hovering a row outlines that storey on the model, and a floor's name opens that storey. The panel's × folds it into the bar's apartments button (a grid icon, shown while a building's apartments are up close), which opens it again as it was, with the building and flat still chosen. Sheets such as **Sun and shadows** open over the panel. Floor plans are drawn only for applied designs, and an address never applies one ([location-first](location-first.md)): an X-ray address copied from the address bar, opened in a browser that has not applied its design, shows the design without floor plans, and the note under the bar says why and that an apartment is shared with **Copy link**, whose X-ray link (`/designs/<cid>?xrayBuilding=…`) applies the design. The bar's **Open storey** control (▲, the storey, ▼; also Page Up and Page Down) chooses the storey X-ray opens: the chosen building's, or every building's while none is chosen, and the top storey until one is chosen. On the model, the open storey's outer wall can be dragged up or down (the storeys above it show as faint rings up to the roof while dragging), and a lower storey's outer wall opens that storey when clicked; the wall under the pointer is outlined. Inside the open storey a click still chooses an apartment, and a drag anywhere else moves the camera (`frontend/js/three-storey-drag.js`). Reopen **Buildings and massing → Display → Floor plans** to choose **Access**, in either view. Closing X-ray restores the shared Built appearance selected in **Buildings and massing → Display**.

In a building or urban-rule design, **Design → Flats → X-ray** opens the first building with a floor plan on the current map. The Flats tab checks the applied design even when it has no listed flats or has yet to be published. A building drawn from an uploaded model has no layout: there X-ray opens the model view and cuts the model at a storey ([Model section](vocabulary.md#model-section)). If no building can be laid out, the button stays visible with the reason.

## Where floor plans are stored

There is one stored floor-plan format: the published plan document in `buildings.floor_plan` (cadastre-data, schema `api/src/domains/floor-plans/document.js`), served by `GET /api/floor-plans`, `/api/floor-plans/summaries` and `/api/floor-plans/:id`. zagreb-novogradnje's publication import is its only writer; this app only reads it. A document names the buildings it belongs to in `buildingRefs`: `{ city, source, ownerId: '', buildingId }` for a native building, and `{ city, source: 'proposal', ownerId: <public proposal id>, buildingId: <feature id>, footprintSha256 }` for a proposal building, where `footprintSha256` is `fingerprint` (`backend/buildings/floor-models.js`, canonical-JSON SHA-256) of the footprint the plan was drawn for.

A proposal building's id is its stable `sourceFeatureId`, or `dgu-building:<dguBuildingId>` / `source-layer:<sourceLayerId>` when the reconstruction retains those provider identifiers. A survey building uses the provider's native `object_id` and the `floorModelSource` returned by `/buildings/near`. Custom feeds have separate hashed source identities, so their local building ids cannot collide.

`consensus-builder.building-floor-plans.v3` is the in-memory structure the X-ray renders, built from published documents by `backend/buildings/published-floor-model.js` (`publishedPlansToFloorModel`). It is no longer a stored format, except in the frozen registry below and in the committed restatement archives (`restatements/pionir-paron/*/proposal.geojson`, `properties.floorPlans`), which are evidence and authoring output, not a read path.

**The old registry.** `consensus.building_floor_model` held one versioned model per `(city, source, owner_id, building_id)`; nothing reads or writes it any more, and its DDL is gone. Its 9 current rows, all proposal buildings (Pionir: Borongajska–Čavićeva ×6, Savica F1–F3, Lovinčićeva, Španjsko sjever A–F), were moved onto their published drawings by zagreb-novogradnje `backend/scripts/bind-proposal-floor-plans.mjs` (2026-11-20): each drawing, matched by source URL and page, gained the proposal reference, the registry's registration (`accuracyM` null: its residual measured outline fit, not position), the envelope storeys its levels lacked (Lovinčićeva's basement) and its storeys' units. A typical floor is one drawing for several storeys (B3's levels 2–8), so each of its units names its storey in `level`. The converter then gives all 9 buildings the registry's layouts, corners, storeys, elevations and units (648 apartments). `backend/db/migrations/2026-11-20-drop-building-floor-model.sql` drops the table once that release is deployed and the bindings are published; it refuses while any registry layout has no published plan with the matching proposal reference and a registration.

The model contains:

- WGS84 registration corners, placement method and accuracy notes.
- Reusable floor layouts: wall and slab polygons, openings, door hinges, stairs, landings and railings, plus their metric dimensions.
- Storeys referencing those layouts, each with its level, elevation, elevation basis, source evidence and units (apartments, shops, offices, garages).
- Source URLs/checksums and optional PDF page/crop metadata. Non-PDF sources use the same contract without page or crop fields.
- Explicit inference notes. Estimated dimensions are not measurements.

This is a parametric architectural model, not a stored triangle mesh or a raw PDF. Source adapters extract and review geometry offline. The browser converts the saved polygons and dimensions into meshes when X-ray is enabled, shares geometry between repeated layouts, and disposes it when disabled. It never parses a PDF. The source files and reviewed extraction manifests remain the reproducibility evidence.

The common schemas and validation live in `frontend/js/building-floor-plans.js`; `three-floor-plans.js` only creates and manages Three.js objects. Pionir's PDF interpretation is confined to its authoring scripts. Another supplier needs an adapter to the same schema, not another renderer.

## Published floor plans of native buildings

Floor plans of existing buildings live in one shared database, `buildings.floor_plan` (cadastre-data), served by `GET /api/floor-plans`. Each plan is one unit or one whole floor, lists the native buildings it belongs to (`buildingRefs`: `{city, source, ownerId, buildingId}`) and its own map `registration`. UGT **reads** these plans and stores no copy.

**Floor plans are never bulk-loaded.** `POST /buildings/cell` and `POST /buildings/near` give a building with plans only a marker, `floorPlansAvailable: { origin: 'publication', city, source, storeys: [levels], units }` (well under 200 bytes), read cheaply from the publication's compact summaries (`GET <publication>/floor-plans/summaries`). The model itself comes from `GET /buildings/floor-model?city=<namespace>&source=<floorModelSource>&buildingId=<id>`: the published plans converted (503 when the publication did not answer, `{ model: null }` when there are none). The browser asks for it only while X-ray is on and the building is within 200 m of the camera (3D distance, so a high overview loads nothing), nearest first, two requests at a time; it abandons requests for buildings that leave 300 m and drops their interiors there, or when X-ray goes off (`frontend/js/floor-plan-proximity.js`, wired in `three-mode.js` `updateFloorModelLoads`). Only the affected building changes: an arrival adds that building's floor-plan group and hides its shell, a drop disposes the group and shows the shell again (`reconcileExistingFloorPlans`; the pure decision is `reconcileFloorPlanGroups`). Toggling X-ray rebuilds nothing for existing buildings; it rebuilds the designs only when X-ray replaces some of their solids (a design with an authored model, or Suggested layouts on), and building rebuilds no longer widen to every family while X-ray is on. Proposal reads still embed their proposal's authored models (`attachProposalFloorModels`).

Which plans a city reads is configuration, not code. A city's `floorModels.published` (in `frontend/data/city-configs.js`) lists source adapters in priority order; each maps one of the app's building sources (`buildingSource`, the `floorModelSource` its records carry) to the publication's reference namespace (`city`, `source`), with optional `buildingIds` rules where the two spell an id differently:

```js
floorModels: { namespace: 'zagreb', published: [
    { adapter: 'floor-plan-publication', buildingSource: 'zagreb-3d', city: 'zagreb', source: 'zagreb-3d' },
    { adapter: 'floor-plan-publication', buildingSource: 'dgu-3d', city: 'zagreb', source: 'dgu-building' },
    { adapter: 'floor-plan-publication', buildingSource: 'osm-3d', city: 'zagreb', source: 'osm',
        buildingIds: [{ match: '^w(\\d+)$', ref: 'way/$1' }, { match: '^r(\\d+)$', ref: 'relation/$1' }] }
] }
```

The server reads every city's light configuration (`frontend/data/city-index.js`) and registers these entries in the `building-details` source registry (`backend/buildings/floor-models.js`). The browser only sends `floorModelNamespace`; the publication's base URL is server configuration (`FLOOR_PLAN_PUBLICATION_API_URL`, default `https://zagreb.lol/api`), and a city entry carrying a URL is refused. A city without `published` gets no published plans. Another city plugs in its own publication namespace, or another adapter, the same way.

- `backend/buildings/floor-plan-publication.js`, the adapter: markers from the summaries (up to 200 buildings per request, pages of 500), a model from one building's full plans (pages of 100); three requests at a time, 8 s each; each building's marker and model (or none) kept for 10 minutes in the process. A failed request is logged, leaves those buildings without published plans, and is not cached; `/buildings/cell` then serves that cell without caching it.
- Markers read cadastre-data's `GET /api/floor-plans/summaries`: the same filters as `/api/floor-plans` (`city`, `source`, `nativeBuildingIds` ≤ 200), `limit` up to 500, answering `{ plans: [{ id, buildingId, scope, floor, levels, unitId, quality, registered, buildingRefs, updatedAt }], limit, offset, hasMore }` (about 400 bytes a plan, against ~14 KB for a full plan). A publication without that route answers 404: cells then carry no publication markers (the failure is logged) and X-ray shows no published plans.
- `backend/buildings/published-floor-model.js`, the converter: one building's plans become one `building-floor-plans.v3` model. A storey with a whole-floor plan shows it (it already composes the flats and the corridor); a storey with only unit plans shows them merged into one layout; unit plans list the storey's apartments either way. All plans are expressed in one frame: the reference plan's quad when the others lie inside it, else the rectangle bounding them all, so each point stays where its own registration put it. Elevations come from the plan's `building.envelope.storeys` (estimated unless documented); walls are fitted to the storey height. A storey lists the floor plan's units whose `level` is that storey (a one-storey plan also those without a level), else its unit plans. Plans without a registration, valid architecture or envelope storey are skipped and counted in `floorPlans.publication.skipped`. Review status is not a gate: approximate plans are shown, and the X-ray note says alignment is approximate.
- A native building's model has one source, the publication: `origin: 'publication'` with the plan ids and `version: null`.

## Uploaded building models

A proposed building drawn from an uploaded glTF model (`properties.modelUrl`) needs no floor model: when the model has interiors, X-ray opens it with a horizontal [model section](vocabulary.md#model-section) at the chosen storey, found in the model's own horizontal surfaces (`frontend/js/model-section.js`). With no storey chosen the cut opens the ground storey. The cut is a clipping plane on the model's materials (`applyModelSection` in `three-mode.js`), which also swap the facade skin and the building's hue for X-ray's one palette, by what each part is (`partOf` reads wall, floor, glass, door, stair or column from the names in the model; an unnamed part is coloured by whether its faces are upright), with cut walls dark and lower storeys in shade (`sectionMaterialFor` in `three-floor-plans.js`), so toggling X-ray or the floor cutaway rebuilds nothing; the model's levels join the floor cutaway's list. A [georeferenced model](vocabulary.md#georeferenced-building-model) keeps its storeys below ground, which show only at a basement cutaway (`renderCutaway` keeps the cut models and hides the rest).

## Estimated layouts

In **Proposed** X-ray, the default residential interior has a point-access stair-and-lift core entered from the
street-facing facade, two apartments per core, blind party walls, one core per ~240 m² of floor.
The shared interior-viewer planner (`frontend/vendor/interior-viewer/interior-planner.js`) produces the same v3 contract with `suggested: true` and layout
sources of `kind: 'generated'`; the validator accepts such sources only inside a suggested model, the
renderer draws them in the same palette as any interior, and they are never stored (the shared publication refuses
suggested or generated geometry as evidence). A slice whose
footprint cannot hold the minimum core is painted red instead. Office buildings, towers and buildings
of stepped parts get a central core instead (stairs, lifts and toilets through every storey; open-plan
offices with a reception at the lifts, flats off a corridor along the lifts; the planner's central-core scheme).
Design, parameters and their regulatory basis: [`floor-plans.md`](floor-plans.md).

## X-ray display and work limits

Detailed interiors are selected by camera distance and frustum before drawing: at most 24 buildings
within 200 m, one storey per building (its open storey: the highest at or below the building's cut,
the only one whose plan shows from outside), and one million architectural and warning-overlay
triangles. The nearest buildings win. Other storeys and distant buildings keep coarse massing; these limits do not change authored
models, unit counts or calculated quantities. Camera movement changes visibility and shared coarse
bands in place, without generating layouts or rebuilding exterior buildings.

Native-model requests have two concurrent slots and at most 24 resident answers, with the existing
200 m load / 300 m unload hysteresis. **Built** activates these reads. Its footprint request
covers the camera’s 200 m neighbourhood. It estimates up to 24 nearby buildings in view and defers
to published floor models. The selected building family can be inspected with its exterior layer
switched off. Its saved exterior setting applies again on exit. Model-view links record the
active scope with `xray=proposed` or `xray=built`. An apartment address identifies its own scope.

Estimated layouts use the same pure planner in one worker, with one outstanding calculation and a
10-second watchdog. Switching scope, closing X-ray, leaving model view, or disposing the scene stops
outstanding calculation. The worker retains at most 64 generated results, bounded by 16 MiB of
serialized content with a 4 MiB per-result ceiling. Old entries are evicted individually. Parcel
panels retain scalar summaries rather than full floor models. Mesh construction yields between
small part batches; cancelled or failed construction releases partial geometry.

Street lookups are deduplicated, limited to two concurrent reads and 64 recent cells, and restricted
to nearby visible buildings. A settled batch refreshes the planned family once, without clearing
unrelated layouts or rebuilding exterior buildings. The frontage is already part of the layout key.

Hover uses the existing batched geometry and one temporary surface overlay. Apartments highlight
blue; surfaces outside the retained apartment boundaries use neutral grey-and-white hatching.
Slabs, landings and treads retain their own elevations, and apartment boundaries and slab holes
clip the non-apartment regions. Regions are prepared once per reusable layout in the cooperative
build queue and shared between storeys; pointer movement performs no polygon clipping. Hidden
subtrees are excluded from picking, and unchanged camera/pointer states do no new picking work.
The blue overlay sits above the red warning patches even in a straight-down view. Generated
north-only apartments show **North orientation only** beside the pointer. Warning patches are
batched once per storey. Clicking an apartment region or choosing it from the dropdown selects its
storey's unit, opens the cutaway at that level and highlights the unit until selection changes.
X-ray and the selection outline exclude each other in the model view: while X-ray is open a selected
design, built or permitted building keeps its card but has no outline over the floors; the outline
returns when X-ray closes.
Apartments in a local design can be inspected by clicking or using the same floor and apartment
picker. Publishing the design gives its apartments addresses for sharing and offers.
When detailed estimated storeys are visible,
they replace that building's source shell for drawing and picking in both Solid and Transparent
modes. Other buildings and distant shells keep their normal display. Under the picker the chosen flat's
actions sit two to a row: **Offer to buy** and **Put up for sale**, then **Ownership** (who holds it and its
offers) and **Copy link**, which opens the same building and unit in X-ray, in the view it was copied from (the 2D map, or the model view looking down on the flat's storey from above it). Shared space retains the usual map selection.

`xrayBuilding` names the building by city, building source and source ID, or by published design CID
and building feature ID (the immutable revision's building index when no feature ID is available).
`unit` selects the numbered apartment on that storey. For example, `6::1` opens the first
apartment on level 6. `storey` is the open storey's level; without it a `unit` opens its own storey,
which its address names, from the start. **Zoom in** (under the bar while no building's storeys are up
close) frames the chosen building's open storey from at least 45° above, whatever the camera's pitch.
X-ray keeps all three in the page address as the building, apartment and storey change, so the view
can be shared and survives a reload. The cut belongs to the chosen building: other buildings stay
whole, and choosing another building, or none, opens it at its top storey again. Apartments are numbered from 1 in storey order, skipping other uses such as
shops. Redrawing the walls of a suggested layout preserves the address of each numbered flat.
The floor model keeps its internal unit IDs. Crowdfunding rounds also assign a permanent `unitId`
to each apartment in their inventory. Estimated layouts and links are read-only.

## Read paths

`GET /proposals/:id`, `POST /proposals/batch` and parcel-scoped proposal reads join models onto building features as `properties.floorPlans` and `properties.floorModel` (`{ city, source: 'proposal', ownerId, buildingId, version: null, updatedAt, origin: 'publication', footprint, publication }`). `attachProposalFloorModels` asks the publication once per proposal (`/floor-plans?city=<city>&source=proposal&ownerId=<proposal>&nativeBuildingIds=…`, only for cities that publish floor plans) and takes a plan only when its reference's `footprintSha256` is the fingerprint of the building's current footprint, so a reshaped building shows none. Models are derived read data, stripped when a proposal is saved (`proposals/archive-state.js`), so publishing a copied or cached proposal stores no copy.

`POST /buildings/near` and `POST /buildings/cell` attach only the `floorPlansAvailable` marker to native buildings. Altered or demolished buildings do not receive the original interior. Stable source identity, rather than proximity, owns the attachment.

`GET /buildings/floor-model?city=<city>&source=<source>&buildingId=<id>` reads one native model from the publication. A proposal identity (`source=proposal&ownerId=<public-proposal-id>`) answers `{ "model": null }`: a proposal building's model comes with its proposal. Absence returns `{ "model": null }` with HTTP 200; a publication that did not answer returns 503 rather than falsely claiming no evidence exists.

## Writing floor plans

Floor plans are written only to the shared publication, by zagreb-novogradnje's publication import; this app has no floor-plan writer. The proposal seeds (`backend/scripts/seed-*-proposal.mjs`) and the restatement authoring scripts (`scripts/reconstruct-*.py`, `pionir_floor_architecture.py`) still write `building-floor-plans.v3` into the committed restatement archives (`properties.floorPlans`, carried over by `proposals/building-floor-plans.js` `attachBuildingFloorPlans` only while a building's footprint is unchanged); those archives are authoring output and evidence, not a store the app reads.

The current authored Pionir corpus covers 67 storeys across nine owners and four sites. Missing storeys and proxy intervals remain explicit and are never cloned. Shared below-ground models are attached once under their explicit owner: Savica under F3 and Lovinčićeva under C1. Savica raster traces are reviewed source evidence, not survey geometry; ramps retain flat plan footprints because no vertical profile is known; Lovinčićeva labels do not imply modeled stair runs. Native identities remain source-specific (`sourceFeatureId`, `dguBuildingId`, or `sourceLayerId`).
