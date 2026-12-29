<!-- Status and architecture of building floor plans: what exists, how it fits together, what is pending. -->
# Floor plans

Buildings in the app can carry an architectural interior that X-ray mode renders in 3D: slabs, walls,
doors, windows, stairs, lifts. This file is the working map of that feature: what is done, how the
pieces fit, and what is still open. The storage and import contract is specified in
[`docs/building-floor-models.md`](building-floor-models.md); the agency evidence pipeline in
[private Novogradnje producer workflow](https://github.com/Poglavar/zagreb-novogradnje/blob/main/backend/floor-plans/README.md). Dates are 2026.

Open **Buildings and massing → Display → Floor plans** and choose **X-ray**, on the 2D map or in the
model view. In X-ray, **Proposed** opens design interiors and **Built** opens existing interiors; on
the 2D map both are drawn from above at the open storey.

## Status at a glance

| Part | State | Where |
|---|---|---|
| Floor-plan data model (`building-floor-plans.v3`), validation, 3D rendering, X-ray + cutaway UI | **Done** (Oct 6–7) | `frontend/js/building-floor-plans.js`, `frontend/js/three-floor-plans.js`, `frontend/js/three-mode.js` |
| Versioned registry of authored models, joined onto proposals and surveyed buildings on read | **Superseded** (Nov 20) by the shared published documents: its 9 proposal rows were moved onto their drawings, which proposals now read; the table awaits its drop | `backend/buildings/floor-models.js`, `backend/db/migrations/2026-11-20-drop-building-floor-model.sql`; [`building-floor-models.md`](building-floor-models.md#where-floor-plans-are-stored) |
| Published plans of existing buildings (shared `buildings.floor_plan`) in X-ray, per-city source adapters; cells carry markers, X-ray loads models near the camera | **Done** (Nov 6); markers need cadastre-data's `/api/floor-plans/summaries` deployed | city `floorModels.published`, `backend/buildings/floor-plan-publication.js`, `published-floor-model.js`; [`building-floor-models.md`](building-floor-models.md#published-floor-plans-of-native-buildings) |
| Source adapter for developer PDF catalogues (vector CAD insets → architecture) | **Done**, 67 storeys / 9 buildings / 4 sites | `backend/scripts/pionir_floor_architecture.py`, `backend/scripts/reconstruct-*-floors.py`, `restatements/**/floor-plan-sources.json` |
| Agency floor-plan archive (public listing drawings → immutable archive → OCR drafts → reviewed unit models) | **Done**, daily crawl; 5 reviewed apartment units for one project | [Private zagreb-novogradnje owner](https://github.com/Poglavar/zagreb-novogradnje), schema `floor_plan` |
| **New buildings**: a repeatable way to obtain more or less every floor plan | **Done** through the two sources above | this file, section "New buildings" |
| **Old buildings**: deduce floor plans where no drawing exists | **Pending** (TBD); first step: typical layouts by era in Built X-ray | section "Pending: old buildings", section "Existing buildings" |
| **Proposed buildings**: default layouts to see something in X-ray for every proposal / urban rule | **Built on branch `default-floor-plans`** (this document's branch): cores, rooms, balconies, wings, blind walls, shops, garage, regional presets, 2D layer | `frontend/js/default-floor-plans.js`, `default-floor-plan-rooms.js`, `default-floor-plan-context.js`, `suggested-layouts-2d.js` |

## The data model, once

Everything downstream shares one contract, `consensus-builder.building-floor-plans.v3`:

- **registration** — four WGS84 corners of a quadrilateral, a textual `basis`, an `accuracy` word.
  Layout geometry is expressed in unit UV coordinates of that quad and mapped bilinearly, so a
  layout is portable between a PDF crop, a survey and a generator.
- **layouts[]** — reusable `floor-architecture.v1` objects: `dimensionsM`, `wallHeightM`,
  `slabThicknessM`, polygons for `walls`, `slabs`, `landings`, `platforms`, and element lists for
  `openings` (door / window / glazedDoor / slidingDoor, with sill, head, depth, hinge and swung leaf),
  `stairs` (run, width, steps, from/to height) and `railings`. Each layout names its **source**: a
  document (`url`, `sha256`, optional PDF `page` and `crop`) or, since this branch, a generator
  (`kind: 'generated'`, `generator`, `parameters`).
- **storeys[]** — level (0 at the ground floor, negative below ground), `elevationM`,
  `elevationBasis` (`documented` | `estimated`), the layout used, and optional **units[]**: each
  with an `id`, a `kind` (`apartment`, `shop`, `office` or `garage`), and optionally its area and
  listing URL. The names follow CityGML's `Storey` and `BuildingUnit`.
- **notes / inference** — what was measured and what was assumed. An estimated dimension is never
  presented as a measurement.

The browser turns this into meshes (`three-floor-plans.js`): one geometry per layout and material
kind, shared by every storey that reuses the layout, with a storey cutaway and a below-ground cut.
Buildings without a model keep the ordinary exterior. Validation is the same function everywhere
(`validateFloorPlans`), called by the publication converter, the renderer and the generator.

```mermaid
flowchart LR
    subgraph sources [Source adapters]
        PDF["Developer PDF catalogues<br/>(vector CAD insets)"] --> PY["pionir_floor_architecture.py<br/>reconstruct-*-floors.py"]
        AG["Agency listing drawings<br/>(crawl → archive → OCR draft)"] --> UM["Reviewed unit models<br/>unit-models.json"]
        PR["Proposed footprint + parcel<br/>+ storeys + street side"] --> GEN["interior-planner.js generator<br/>(shared, pure)"]
    end
    PY --> V["validateFloorPlans<br/>building-floor-plans.v3"]
    UM --> V
    GEN --> V
    V --> SCENE["three-floor-plans.js<br/>X-ray meshes"]
    PY --> ARCH["restatement archives<br/>proposal.geojson"]
    API["/proposals, /buildings/cell, /buildings/floor-model<br/>join on read"] --> SCENE
    PUB["Shared floor-plan publication<br/>buildings.floor_plan (cadastre-data)"] -- "converted by published-floor-model.js<br/>read, never copied" --> API
    GEN -. never stored .-> PUB
```

## New buildings: what exists

### 1. Developer catalogues (whole floors)

For large recent projects the developer's sales catalogues contain whole-floor plans as vector PDF
insets. `pionir_floor_architecture.py` reads the vectors with PyMuPDF/Shapely: closed narrow
regions are walls, quarter-circle swings locate doors and casements, repeated tread lines locate
flights; furniture strokes are ignored. Reviewed manifests (`floor-plan-sources.json` per site)
carry the crop, the scale, reviewed outlines and stair traces where the drawing needs a human
reading. `reconstruct-*-floors.py` registers each layout to the proposal's footprint and writes
`floorPlans` into the canonical reconstruction archive. Floor plans reach the app only through the
shared publication (zagreb-novogradnje's publication import); the old registry importer is gone.

Corpus: 67 storeys across nine buildings on four sites (one site contributes 54 storeys over six
buildings; one office tower levels −1 and 0–7; one site levels 1, 7 and a recessed top storey; one
shared basement attached once under its owning building). Missing storeys stay missing: unmodelled
vertical intervals keep the source massing in X-ray.

### 2. Agency archive (apartment units)

Real-estate agencies publish apartment plans in listings. The archive pipeline fetches the official
broker registry, verifies agency websites, crawls listing pages and assets politely, stores every
byte by SHA-256, extracts OCR/linework drafts, and matches listings to buildings. Drafts are **not**
models; a reviewed unit model (`unit-floor-models.v1`, same `floor-architecture.v1` geometry) is
imported only when its source hash is archived at the declared URL. One project has five reviewed
units, none yet with a verified whole-floor registration, so they are reviewable locally but not
published as building interiors. The private Novogradnje review UI browses registered
buildings, unit models and archived sources.

Together these give a repeatable path: find the drawing, archive it, extract geometry, review,
register, import. Each new source needs an adapter to the schema, not a new renderer.

## Proposed buildings: suggested default layouts (this branch)

A proposal drawn with the tool has a footprint and a height, nothing inside. The generator gives
every such building a plausible default interior so X-ray always shows something, while making it
unmistakable that it is a suggestion: a separate toggle, a note, and never any
write into the proposal. X-ray has one palette for built, proposed and estimated interiors alike.

### What the default is

- **English single-family houses (`region: 'GB'`).** Residential buildings of 1–4 storeys and
  house-scale footprints (24–165 m²) in Great Britain use private domestic layouts
  (`default-floor-plan-house.js`) instead of a multi-unit apartment stair core. Five standard
  archetypes cover typical footprints: narrow terrace / two-up two-down, Victorian/Edwardian
  L-shaped terrace with rear outrigger (kept intact rather than split into wings), suburban
  1930s semi-detached / wide terrace, wide double-fronted detached / semi, and single-storey
  bungalow. Front entrances follow the street-facing facade even when it is shorter than the
  side flank, stairs follow Approved Document K private dimensions with aligned upper stair voids
  and 900 mm guard railings, ground and upper floors have distinct room programmes (living/kitchen
  below, bedrooms/bathroom above), and all storeys share a `dwellingId` so Plan stats counts one
  dwelling per house.
- **Access: point cores or a corridor.** A floor plate at least 15 m deep inside its exterior walls
  (two rows of about 6.5 m and a 1.5 m corridor) gets a double-loaded corridor; a shallower one
  gets point-access cores. A building's **Access** (`point`, `corridor`, or unset for automatic)
  overrides the depth: a Freeform building stores `properties.access`, a Block, Row or Detached
  design its rule's `urbanRule.access` (building-use.js; edited beside the Use in each editor, and
  through MCP with `set_access` or `access` on a draft). The X-ray **Access** select overrides both
  for the view only (`?access=auto|point|corridor`). The plan's parameters and notes say which
  access was used and why (`access`, `accessBasis`: `view`, `design` or `depth`). Where a corridor
  cannot fit (rows under 5 m, a core deeper than a row, too short), the layout uses point access
  with a notice.
- **Point-access core.** A staircase wrapped around a lift (or an open stairwell for small
  buildings), entered through a glazed entrance door into a floor-level landing. Flight 1 rises
  along one side of the lift, a half landing turns at the back, flight 2 returns to the front at
  the next floor. Apartment doors open from the landing. Above the high-rise limit the landing
  deepens into a fire lobby and the lift is always there.
- **Rooms.** Each apartment is furnished: a hall along the core wall that turns across the back,
  a bedroom and a bathroom (or bathroom and storage when the strip is narrow) beside the hall, and
  behind the core a kitchen next to the hall, a living room and further bedrooms along the back
  facade. Partitions are 12 cm walls with 80 cm doors into every room (70 cm into a bathroom, a
  toilet or a store). Every room has a door: from the hall or the living room where one fits,
  else through a kitchen or a bedroom (the package's README has the whole rule). Bedroom widths follow the
  facade design's bay width when the building has one, so interior windows and the painted
  exterior fall into the same rhythm.
- **Windows and balconies.** Every room gets a window on each free facade it touches (bedroom
  1.4 m, living 2.4 m, kitchen 1.2 m, bathroom a small high one). The living room gets a 1.5 m
  balcony with a glazed door on its sunniest facade that is not the entrance side, on every floor
  above the ground. Corner apartments receive windows on the end facades the same way.
- **Shops on an active ground floor.** A block-rule building of five storeys or more gets shops
  on the ground floor (a parameter otherwise): storefront glazing and a shop door per unit on the
  entrance facade, a stockroom at the back, the residential entrance kept.
- **Garage level.** A building of four storeys or more with 300 m² or more of usable floor gets
  one parking level below ground: a column grid, the cores continued, and a 3.5 m ramp inside the
  building at 15 % (never over 20 %) that surfaces through the ground slab. Where the ramp cannot
  fit the level has none, and the note says so.
- **Entrances on the longer side.** Of the facades running along the building's long axis, the
  one facing the nearer road hosts the entrances, at any distance: a road only breaks the tie,
  since many entrances open onto service drives rather than the street, and a road behind a facade
  never makes it a front. A near-square footprint takes the side facing the nearest road; without
  street data the longest free facade is used. Party walls never host an entrance.
- **Two apartments per point core**, one each side of the core's axis, both reaching the front and the
  back facade (double orientation). A dividing wall runs behind the core to the back facade.
- **Blind walls.** Party walls stay blind: slices of the same building, neighbouring proposed
  buildings and touching existing footprints make them. A neighbour often covers only part of a
  facade, so the party wall is the stretch it stands against (found within 0.7 m outside, plus
  0.3 m of blind wall either side): windows, shop glazing and entrances use the rest of the facade
  and never that stretch. A facade more than half covered counts as a party wall for choosing the
  front. Facades whose outside, at the boundary setback (3 m), already lies beyond the parcel and
  not on a road are blind too. The entrance facade is never blind. Without a parcel nothing is blind.
- **One parcel, one building, for urban rules.** A rule building (Block, Row, Detached) is cut into
  its parcel slices (the same intersection the 3D view already uses for exterior slices), and each
  slice gets its own core, entrance and apartments. A block rule over many parcels therefore produces
  one building per parcel with blind walls between them. A single-building design is one building
  on whatever parcels lie under it, and so are the stepped parts of one building (its features
  sharing a `buildingId`): they are laid out together, never as each other's party walls.
- **Central core.** An office building (most storeys of office use), a building of stepped parts,
  or a compact tower (10 storeys or more, its plate no more than 1.5 times as long as wide, unless
  its Access states point cores or a corridor) gets one core in the middle of its top floor plate,
  carried down through every storey (`default-floor-plan-core.js`): stairs (two for a high-rise or a
  plate over 900 m²), lifts (one per 3500 m² of floor, two at least in a high-rise) and toilets. A
  core runs its flights back from the lift face, or along the long side where the plate is too
  shallow for that (the toilets then stand beside the lifts, or are left out when they do not fit).
  Four lifts or more stand in two rows across a 3 m lift hall, a split core. The core keeps 3 m of
  floor to every facade; fewer lifts are tried before the plate is flagged. Office (and shop)
  storeys are open plan, with the lift lobby closed by a glass screen as the reception; residential
  storeys have a 1.8 m corridor along the lift face from gable to gable, the floor on each side of
  it cut across into flats of about 70 m², each entered from the corridor and reaching the facade;
  on the core's side the two end flats wrap round behind the core (rooms are not laid out). A storey's plate is
  the parts that reach it and its use the lowest such part's, so a podium of offices carries flats,
  and the floor over a lower part's roof is a terrace. Parts drawn a hair apart are closed into one
  outline. X-ray closes the storeys below the open one at each part's own storey count, so the steps stay
  visible, and a storey is hovered, clicked and dragged by its own outline.
- **Wings.** A compound slice (L, U, a courtyard ring) is split into bar-like wings along the
  bisectors of its inside corners and courtyard corners. Each wing is planned as its own building
  with the other wings as party walls, so a perimeter block gets entrances on every street side.
  Bars, jogged slabs and stair bump-outs stay whole.
- **Corridor access.** The corridor (1.5 m, HR NN 12/2023 čl. 19) runs along the long axis,
  centred. Stair cores (with a lift by the same rules) stand on it, each taking a bay with a lobby
  beside the core and, on the ground floor, an entrance through the facade into that lobby. The
  cores take the north side when one long side faces within 45° of north, else the less sunny
  side, else the street side. Their number keeps the corridor end within `maxDeadEndM` (15 m) of a
  stair and stairs within `maxStairSpacingM` (40 m) of each other; a high-rise or a corridor over
  40 m has at least two. Each free gable end takes a three-bed flat across the whole depth, its
  rooms on the end facade and its corner rooms on both long sides, entered from the corridor end.
  The rows are cut into flats by count from the rule's `corridorMix`: 25 % studios (~4.8 m along
  the corridor), 40 % one-bed (~7 m), 30 % two-bed (~9 m), 5 % three-bed (the gable flats); a
  shallower row widens them so the areas stay in range, and widths stretch so each stretch of row
  fills exactly. Studios go to the north side first. Every flat touches a facade and the corridor:
  its entrance door opens from the corridor into a service zone (hall, bathroom, kitchen), and the
  living room and bedrooms take the facade. A flat whose only facade faces north (single aspect)
  is flagged (`flag: 'north-single-aspect'` on its units) and painted red in X-ray on each of its
  storeys. Units of corridor flats carry their `type` (studio, one-bed, two-bed, three-bed).
- **More point cores for large floors.** Above 2 × 120 m² of usable floor per core the building gets
  another core, as many as the street-facing facades can take (each core needs its width plus a
  room on either side). Cores are spread evenly along the total length of every facade that faces
  the street side (a jogged facade or a stair bump-out counts), the building is partitioned at the
  midpoints between cores by dilatation walls, and each segment has its own entrance. Legally one
  building on one parcel, architecturally several.
- **Flagging.** When the minimum core does not fit behind the front facade, or no apartment of
  30 m² remains, the slice gets no layout and is painted red; the note says how many and why
  ("too small for a minimum stair core"). Too narrow for two apartments falls back to one per
  floor with a notice.

### Dimensions and their basis

Regulation numbers live in presets chosen by region; the region comes from the city's locale
(`hr-HR` → HR), and a city without a configured regulation gets the generic preset.

| | HR (NN 12/2023, NN 29/2013) | generic |
|---|---|---|
| Riser / tread | ≤ 15 cm / ≥ 33 cm (čl. 13) | 17 cm / 29 cm |
| Flight width | ≥ 110 cm (čl. 13) | 120 cm |
| Lift cabin / door | ≥ 110 × 140 cm / 90 cm (čl. 14) | same |
| Common corridor, apartment door | 150 cm (čl. 19), 110 cm (čl. 24) | 150 cm, 100 cm |
| High-rise | top occupied floor above 22 m (NN 29/2013 čl. 4): protected stair with lobby, firefighting lift (čl. 44) | 22 m |

The accessibility regulation applies to residential buildings with ten or more apartments (čl. 7).
The fire rulebook asks ≥ 1.10 m evacuation routes and ≥ 0.90 m doors. Everything else — wall
thicknesses (0.30 exterior, 0.20 core, 0.25 dilatation, 0.12 partitions), shaft size for that cabin
(2.0 × 2.2 m), room and window sizes, apartment limits (30–120 m²), lift policy (automatic from
P+3 or ten apartments), the boundary setback for blind facades (3 m), the shop and garage rules —
is a design default in `COMMON_RULES`, with a comment per value, and can be overridden per call.
The storey height is the drawn height divided by the storeys (declared storeys first; else the
rule's storey height, else the shared 3.3 m default).

For a 3.0 m storey the HR core is 4.60 × 5.87 m with a lift and 2.85 × 5.87 m without; 20 risers
of 150 mm, two flights of ten. The generic core is 4.80 × 5.22 m. **Open question:** whether and
when Croatian regulation makes the lift itself mandatory by storey count; the 2023 regulation ties it
to height differences on the accessible route, not to storeys. The threshold is a parameter until
that is settled.

### Existing buildings

**Built** X-ray displays published floor plans where available. It estimates residential
and central-core office interiors from nearby source footprints and heights, with up to 24 in a 200 m neighbourhood (of the
camera in the model view, of the map's centre on the 2D map; from high up the note offers Zoom in).
A building's height is its active height survey's measurement (e.g. Environment Agency 1 m LiDAR when Built → Heights is on Survey), else its footprint's, else its own 3D block's, which the page's estimated layouts
look up themselves, so both views lay it out at the same height; a building whose block marks a
floor model of its own shows that model instead.
A footprint without a height stays a plain volume. While X-ray is on, buildings without floor plans carry a short decluttered reason label (`Public building`, `Industrial building`, `No height data`, `Too small for layout`, `Move closer for X-ray`, or `3D model`) on screen and on hover in both 3D and 2D (`EstimatedLayoutInputs.existingSkipReason` / `plannedSkipReason` / `skipReasonLabel`). The Built layer’s coverage filter determines
whether to include buildings that a design replaces. Era presets choose the rules from whatever the footprint says: a construction year where
one exists, else the storey height as a proxy. Pre-war (or storeys of 3.4 m and more): no lift,
flats up to 160 m², shops on the ground floor from three storeys. Post-war slabs (or storeys up to
3.05 m from four floors): the default scheme without a lift up to five storeys. Anything else uses
the contemporary defaults. The detailed interior replaces its exterior shell in both Solid and Transparent display.
The apartment picker labels generated units as estimated.

X-ray indexes the levels, elevations and reusable layouts of the whole building when its model arrives.
The 3D view builds detailed geometry for the open storey when it comes into view, caches the three most
recent layouts per building, and uses the shell for the closed storeys. The 2D map draws the open
storey. The solid-part limit applies per layout for generated estimates and across the whole model for
published floor plans. The toolbar shows progress while X-ray is loading data or building visible detail.

### How it is wired

```mermaid
sequenceDiagram
    participant TM as three-mode.js (buildProposedBuildings3D)
    participant CX as planner context (interior-planner.js)
    participant GEN as planner generator (interior-planner.js)
    participant R as three-floor-plans.js
    TM->>TM: Proposed X-ray, no floor model or glTF
    TM->>CX: planBuilding(build-out feature, parcels, neighbours, streets, height)
    CX->>CX: slice by parcels · storeys · party neighbours · entrance side (long side nearer a road)
    CX->>GEN: planDefaultFloorPlans(slice, floors, storey, neighbours, front)
    GEN-->>CX: floorPlans (suggested) or warnings
    CX-->>TM: per slice, cached by content key
    TM->>R: Index storeys from floorPlans, using the same path as published models
    TM->>R: Build an uncached layout when its storey opens in view
    TM->>TM: red volume for flagged slices; note lines; streets fetched per cell, rebuild once
```

- `frontend/vendor/interior-viewer/interior-planner.js` — the planner, a release of the shared interior-viewer
  package (`receipt.json` names it; the Iskaznica uses the same one): the generator (`window.__defaultFloorPlans`;
  rule presets by region), the rooms, windows and balconies, the central-core scheme, the context (parcel slicing,
  wings cut square along the building's wall directions, storeys, the entrance side, blind facades, neighbours, era
  presets, region, the access a layout uses, street cell keys and the per-wing cache; `window.__defaultFloorPlanContext`)
  and the worker client (`window.__defaultFloorPlanWorker`). Its sources, rules and tests are in the interior-viewer
  repository (`src/planner`, `test/planner`, README "Planner" and its release notes); copies here are never edited.
  `frontend/js/default-floor-plan-worker.js` is the app's worker that loads it.
- `frontend/js/estimated-layout-inputs.js` — a building's layout request, built one way for every view
  and for Plan stats and the effects advisor: the subject the Planned form draws (its build-out; a
  stepped building's first part), stepped parts, height, the facade design's bay width, the stated
  use's rules, parcels, neighbours from the whole footprint pools, the view's Access and the roads
  below. The bay width is seeded by the design's published CID (three-building-facades.js), so every
  browser showing a published design lays out the same room rhythm; an unpublished design, which only
  its own browser has, uses its local id. A plan that is not applied (Plan stats) passes its own
  `scene`: its designs, parcels and corridors stand for the page's; the existing buildings around are
  the page's footprints either way.
- `frontend/js/estimated-layouts.js` — the page's estimated layouts, the one source of a building's
  flats and flat numbers for the model view, the 2D map, Plan stats and the effects advisor. A
  building is planned once per page under its identity (design and index, form, height, rules, Access,
  Planned form, and a plan scene's key or the rooms option when given) and every caller gets that
  layout. Before planning, its street cell and the footprints around it are loaded wherever the camera
  or the map is; a building whose streets or neighbours cannot be loaded gets no layout rather than one
  with other flats, and the note says how many. An existing building's 3D block (its height and
  whether it has a floor model of its own) is read here from the page's cell loader, the first answer
  standing for the page; only Access applies to its layout. One worker, one calculation at a time; a
  design or parcel change plans again.
- `frontend/js/three-mode.js` draws the **Proposed** and **Built** X-ray views and provides the
  persistent scope buttons. The URL carries `xray=proposed` or `xray=built`. The **Access** select
  in Layers passes `accessOverride` to the planner. North-only apartments receive a red overlay. Roads for
  the entrance side are street centrelines from `GET /streets/near` once per ~500 m cell, the plan's
  own applied corridors, and road parcels of the fabric; a city without them gets an entrance on the
  longest facade. Layouts come from estimated-layouts.js, which waits for a building's streets, so
  the note says while street data loads. Clicking a building opens the parcel panel with its suggested layout (cores,
  apartments per storey, rooms) or the reason nothing fits; the proposal panel totals its buildings.
- `frontend/js/proposals/plan-units.js` — Plan stats and Compare plans count apartments from
  estimated-layouts.js, with automatic Access and the Planned form shown. A design building the page
  shows (the same footprint and use) is counted from the very layout X-ray shows; a building of a
  plan that is not applied is laid out from the same inputs over that plan's scene (its designs, its
  pieces and corridor pieces, its corridors' centrelines). A stepped building is counted once, at its
  first part. Its apartments on every storey are counted, a building's own floor plans as they are;
  its shops count as work. A building whose streets or neighbours cannot be loaded is counted by the
  rule (reason `inputs-unavailable`). Only a building of a housing use is laid out
  (building-use.js; a Block, Row or Detached rule building counts as housing): its use sets the
  ground floor (shops for residential-shops and mixed) and mixed use's first floor counts as
  offices. The X-ray and 2D suggestions skip a building stated for another use. A building with no
  layout (too small for a stair core, another or no stated use, an existing building, an uploaded
  model without floor plans, no height) keeps the per-m² rule of plan-yield.js.
  The cells spin until the count arrives.
- `frontend/js/xray-2d.js` — X-ray on the 2D map: from zoom 17, each proposed building in view at
  its open storey (the chosen building's cut, the others' tops, or every building's cut while none is
  chosen), from estimated-layouts.js and `floorPlanToGeoJSON`, on its own pane above the
  proposed-buildings canvas, with its flats on a pane above that to hover (name, reservation state)
  and click (the flat is chosen; the plot below keeps its own clicks elsewhere). A slice with no
  layout is a red dashed outline whose reasons follow the pointer. **Built**: the existing buildings
  within 300 m of the map's centre, nearest first and up to 24 (floor-plan-proximity.js, as around the
  model view's camera), from the 3D blocks of the cells around it: a block marked with a floor model
  draws that model (`GET /buildings/floor-model`, read by xray-controls.js for both views), any other
  housing building its estimated layout from estimated-layouts.js, only the slices that have one.
- `frontend/js/xray-controls.js` — X-ray's one set of controls for both views: the row in Floor
  plans (X-ray, Access, the note), the bar (scope, apartments, storey ▲ select ▼, ×), the note under
  it and the apartments panel. The view on screen attaches its handlers; the page address (`xray`,
  `xrayBuilding`, `unit`, `storey`, `access`) carries the choice across views, and a copied link
  opens the view it was copied from.
- `frontend/js/three-floor-plans.js` — X-ray's one palette and a `suggestedBuildings` count in
  summaries.
- `frontend/js/building-floor-plans.js` — the validator accepts `source.kind = 'generated'` only
  inside a model flagged `suggested: true`.
- The shared publication refuses suggested or generated geometry as evidence: suggestions are
  derived at display time and never stored.
- Tests here: `backend/test/interior-viewer-receipt.test.js` (the copy is the release its receipt names),
  `default-floor-plan-worker.test.js` (the app's worker returns the planner's plan), `building-use.test.js` (Access
  and `set_access`), `plan-units.test.js`, `estimated-layout-inputs.test.js`, `estimated-layouts.test.js`, `xray-2d.test.js`,
  `clip-failure-authoring.test.js`, `effects-advisor.test.js` (rooms from the shared layouts),
  `three-building-facades.test.js` (a published design's CID seeds its facade), `e2e/tests/xray-2d.spec.ts`,
  `e2e/tests/plan-stats.spec.ts`, new cases
  in `three-xray-wiring.test.js`, `three-floor-plans.test.js`. The planner's own tests are in interior-viewer.

Nothing is persisted: the generated `floorPlans` exist in the scene, the page's layouts
(estimated-layouts.js, one per building identity) and the worker's cache keyed by proposal, building
index, slice geometry, storeys, storey height, front and neighbours. So a flat number in an address
is the same in both views of a page, and the same in another browser only while the planner, the
street data and the neighbouring footprints it was planned from are the same.

### Limitations

- A user cannot yet pick the entrance side; the generator already takes a `front` edge for that.
- Point-access rooms follow one scheme (hall along the core, wet rooms beside it, living and
  bedrooms along the back facade). Corridor rows deeper than 10 m (a plate over ~22 m) get deep
  rooms and a notice; the corridor is always centred, so the sunnier side does not get a deeper row.
- The published Podbrežje A4 floor has 13 flats; the default mix puts 26 smaller flats on a plate
  of its size (6 studios, 10 one-bed, 8 two-bed, 2 three-bed).
- Wings are cut along corner bisectors; a wing narrower than a core, or a sliver under 25 m², is
  dropped from the plan and reported.
- No loggias or roof shapes; one garage level at most; the ramp always sits at a building end.
- Existing neighbours come from the loaded footprint pool; a demolished neighbour is excluded by
  overlap, but a neighbour not yet loaded in the 2D layer is not known.
- The facade shader keeps painting windows by bay; only the bedroom rhythm follows it, not the
  exact window positions, so the exterior and the interior agree in rhythm rather than one to one.
- A block with dozens of parcels plans dozens of wings on the first toggle (tens of milliseconds
  each); the cache makes the second toggle free.

## Pending

### Old buildings: deducing floor plans (TBD)

Buildings older than the catalogues and listings have no drawing we can fetch. Candidate approaches,
none decided:

1. **Typology inference** — classify an existing footprint by era, depth, length and the GDI height
   (interwar block, 1960s slab, 1980s tower, family house) and generate a typology default with the
   same generator, parameterised per typology (core type, corridor vs point access, bay depth).
   Cheap, honest if labelled "typical for this type", wrong in detail. **A first step exists**: the
   era presets in Built X-ray, driven by year or storey height.
2. **Archive matching** — the agency archive already associates listings with buildings; a reviewed
   unit plan plus the footprint can anchor a whole-floor layout where the unit's position in the
   building is evidenced (balcony pattern, corner, orientation).
3. **Public records** — building permits, energy certificates and the city's own archives sometimes
   contain plans; this is the catalogue path with a different fetcher.
4. **Field observation** — window rhythm and entrance positions read off the facade (street imagery
   or the Google mesh) fix core positions and bay widths for a generated layout.

Each of these needs the same thing: a registration to the footprint and an explicit `basis`, so the
model can say what it knows. The generator's `suggested` flag and generated sources are the hook.

### Estimated layouts: next steps

- Choosing the entrance side and the number of cores in the editor. Saving a layout belongs only
  to single-building proposals: an urban rule is massing, never a blueprint, so suggestions stay
  display-only for rules.
- Settle the lift obligation threshold; add regional presets beyond HR and generic.
- Thumbnails: the server-side renderer would need the generator and the parcels; the 2D layer
  shows the same drawing live instead.
- Drive the facade shader from the layout's openings one to one; today only the bay rhythm is shared.

### Evidence pipeline

- Verified whole-floor registration for the agency unit models, so they can be published as
  building interiors rather than reviewed locally.
- More catalogue sites: the source inventory lists which of the twelve reconstructed sites have
  recoverable drawings and which do not.

Novogradnje producer ownership moved to the separate private [zagreb-novogradnje repository](https://github.com/Poglavar/zagreb-novogradnje) on 2026-10-20. Producer status above is historical evidence; generic UGT registry, rendering and import contracts remain here. Open evidence-pipeline findings remain unresolved.
