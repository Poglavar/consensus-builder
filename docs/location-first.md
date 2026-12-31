# Location first: where you are decides what loads

Living plan (started 2026-10-17). Update the status column as phases land.

## Why

A link carrying Zagreb coordinates (`?at=45.81,15.97,19`) opened a blank 3D scene: the app took its
city from `?city=` or the stored pointer (default `new_york`) and never from `?at=`, so every data
source was asked New York's questions about Zagreb. The deeper problem is that the city id is used as
the key for things that only depend on coordinates.

User direction, 2026-10-17:

- `city` and `at` are either-or, and there must be a rule for when they disagree.
- Everything that can work off geography works off geography (OSM, Overture, Google, water,
  terrain, tiles do not care about cities).
- Things that need a city (cadastral parcels) work it out from the location, with a sane rule at
  borders (Ciudad Juárez vs El Paso).
- `city=zagreb` becomes an alias for the coordinates of Zagreb's centre.
- Headless and headed tests cover the change.

Globe destinations are cities or exact points. Globe search lists cities, and clicking a city
marker selects that city. Choosing a city opens its latest published design in 3D if the city
has a 3D building source. A city with no published design opens on the 2D map. Choosing an
activity opens that specific record. Clicking elsewhere on the globe,
or using Show my location, selects the exact coordinates and opens them at zoom 19 without a
latest-proposal detour. Country, province, region and territory outlines remain coverage context
and cannot be selected as destinations. Coverage still determines which data source serves a point.

## Concepts

| Term | Meaning |
|---|---|
| **View** | `{lat, lon, zoom}`. The only location a URL needs (`?at=`). |
| **Jurisdiction** | The city config whose parcel data applies at a point, or none (explore). Derived, never typed. |
| **Coverage** | The area a jurisdiction claims: a city's administrative extent (`extent` in its config), else a circle (`parcels.liveRadiusKm`, at least 10 km, capped at 60 km); and the areas a parcel source declares it covers (Croatia, England and Wales), which belong to the nearest city reading the source (phase 3). |
| **Extent** | A city's administrative area: areas of a boundary dataset named in its config, `extent: { dataset: 'ons-lad-2023', areas: [...] }` (London = the 33 London boroughs). |
| **Geography source** | A source that answers by coordinates alone: buildings, trees, water, roads, terrain, tiles. |

There is **one** resolver, `world/world-coverage.js` (`tierAt` / `liveCitiesAt`). It runs in the
browser for the globe, search and boot, and for the city and source a publication is filed under
(`CityConfigManager.getParcelContext`, which the server keeps as given: `proposals/binding.js`
`publicationCityOf`). So the city a view opens in and the city a publication is filed in can never
disagree.

## URL rules

Reading, first match wins:

1. **A record deep link** (`proposalShare`, `shared`, `bets`, `scene`, `activity`, or a selection
   without `?at=`) puts the view on that record and keeps its stored city (records are immutable).
2. **`?at=` present** → jurisdiction = resolver(at). A `?city=` alongside it is ignored when it
   disagrees, with one console line saying so (`city=new_york ignored: at= lies in zagreb`).
3. **Only `?city=`** (id or short code) → view = that city's centre and default zoom; jurisdiction =
   that city. Old links keep working.
4. **Neither** → the stored city's centre, as today; a first visit opens the globe, as today.

`?lists=<designs|plans|agreements>` (with `&author=<text>` on Designs and Agreements) opens that
Lists tab, filtered by that author, over whatever view these rules pick. It is a shared link, so a
first visit opens no globe; the address keeps it while the author filter is on.

Outside every coverage the jurisdiction is **explore** (no parcels, geography still loads). Distance
is used only to *suggest* the nearest covered city there, never to pick one. Explore is never asked
for: a legacy `?city=explore` beside `?at=` is just the point (user, 2026-10-17: drop the mode, use
the coordinates), and alone it opens explore at its last view. A failing parcel source does not need
an escape into explore: the city view degrades on its own (the parcel-register notice).

Writing: the app writes the view (`?at=` on every `moveend`; in the model and photo views also
`camera`, `rotate` and the mode) and the selection. After boot the address bar drops `city=` (and
the legacy `city=explore`), so every copied link is a plain location. While the first-visit globe
is open nothing is written: the map under it is parked on the default city, and that spot in the
address would turn a reload into a location link (rule 2) and skip the globe.

The selection is what the click stack has selected, one parameter at a time, written in place
(`replaceState`, so Back does not step through clicks) on every selection and dropped when nothing
is selected (`selection-address.js`):

| Selected | Parameter |
|---|---|
| a parcel, or a parcel a design forms on it | `?parcel=<id>` |
| a building or a permitted volume | `?planningSelection=<record id>` (`planning/views.js`) |
| a design | `?design=<cid>` when published, else its local key |
| a plan | `?plan=<cid>` |
| an agreement | `?agreement=<cid>` once proposed, else its local id |

Publishing the selected draft (Share on a design, Propose on an agreement) renames it in the address to its CID, so a copied address opens it on another device and unfurls with that record's card (the `og-proposals` Worker reads the CID from the root address).

A parcel address can add `parcelTab=actions`, `measurements`, `designs`, `ownership` or `tools` to open
that tab when it is available in the view. The parcel's copy-link button includes its open tab.

A parcel a design forms (`<cadastral id>#design-<cid>-<n>`) is in no register: its link loads the
cadastral parcel it stands on and opens the formed parcel when its design is applied in this browser
(`parcels/route.js`). Where it is not applied the link says so and leaves the map as it is.

A parcel link that names the model or photo view opens that view first and selects the parcel in
it: a parcel opened in 2D while the view is starting would be closed as the view arrives.

A reload reopens the selection without applying anything. What is reopened is the selection in the
address the page was opened with: the page finishes loading after its map tiles, and a selection
made before that is written to the address but is not opened a second time. With a view in the address (`?at=`, and
`camera` in the model and photo views) the camera stays where it was; without one the selection is framed, as a link is. A share
link that opened a record (`/designs/<cid>`, `/parcel/<id>`) gives way to the selection parameter
as soon as the stack shows it, so a reload does not import and apply its designs again. Plan and
vote links are the exception: `/plans/<cid>` and `/agreements/<cid>` draw the plan where `?plan=`
and `?agreement=` only open the panel (a reload finds its designs applied and uses them as they
stand), so the address stays while the plan's designs are all on the map, and names any other
selection beside it (`/agreements/<cid>?design=<cid>`). Arriving there applies the plan first and
then opens that selection instead of the plan's own panel. Once one of its designs is taken off the
map, the next other selection takes the address. A design, plan or agreement that exists only in
this browser reopens only here; a link for others is the Share button's.

Display settings that differ from the defaults are in the address too (`planning/views.js`), and so
are the 3D facades: `?facades=<style>` (`mixed` or a style of `three-building-facades.js`), or `off`
once the reader turned them off. A link's facades apply to that visit; without the parameter the
reader's own last choice does.

**Copy a link to this view** (the chain button beside Layers, `ui/share-view.js`) copies the whole
view: place, camera, every display setting, facades and selection, with the designs on the map
(`MapShare.viewLink`). It keeps the open plan or vote link while that plan is exactly what is
published on the map, and otherwise names the applied designs (`/designs/<cid>,<cid>…`). A design
that exists only in this browser cannot be in it, and the button says so. The chain icon in a panel's
section still copies a link to that one object, which frames it.

Moving the camera across a coverage edge inside a session: geography follows the camera without
asking (phase 2). Parcels, proposals and the local database stay with the boot jurisdiction until
the user switches (the existing switch prompt, offered once the centre is well past the edge), since
a switch reloads the page and may interrupt an edit.

## Border rule

Coverage circles ignore borders, so a point in El Paso could fall in a Juárez circle. Rule (phase 3):

- A city's coverage is its circle **clipped to its own country**.
- Among the coverages containing the point, the **smallest area wins** (a city source inside a
  national one), then the nearest centre (several cities on one source differ only in label).
- Phase 3 replaces circles with declared source areas where they exist; the precedence stays.

The clip needs finer outlines than we have. Tried in phase 1 with the Natural Earth 110 m outlines
in world-coverage.json: 11 of the 650 city centres fall outside their own country's outline there
(Geneva, Aachen, Maastricht, Enschede, Jerusalem, Modiin, Livingstone) or have no outline at all
(Hong Kong ×3, Macau, San Marino), so the clip broke exactly the border cities it is for. It waits for
phase 3 (finer outlines or declared source areas); phase 1 keeps today's circles. No border pair like
El Paso / Juárez is configured today.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | URL and boot: jurisdiction from the location, `at` wins, `city` is an alias | done 2026-10-17 |
| 2 | Geography sources by coordinates only (backend + 3D + 2D buildings) | done 2026-10-17 |
| 2b | Coverage at least 10 km, not 3–8 km sample circles | done 2026-10-17 |
| 3 | Declared coverage per parcel source; city extents | England and Wales done 2026-11-25; other sources open |
| 4 | Proposals by geography: binding, lists, counts, markets, plans by site; city a derived label | done 2026-10-17 |

### Phase 1: URL and boot

Built:

- `WorldEntryModel.resolveEntry` (pure): the URL rules above → `{ cityId, view, source, cityParam,
  ignoredCity, dropCityParam }`.
- `WorldCoverage.jurisdictionAt` = the first of `liveCitiesAt`, which is also what the server files a
  city-less publication under and what a globe pick opens (`tierAt` now uses `liveCitiesAt`).
- `frontend/data/boot-coverage.js` (53 KB, from `scripts/build-boot-coverage.mjs`, rerun by
  `build-world-coverage.mjs`): live cities + Croatia's outline, loaded before `city-config.js` with
  `world-coverage.js`. The full JSON is 875 KB, too heavy for boot; a test pins identical
  `liveCitiesAt` answers and that the file matches the JSON.
- `city-config.js` boots from the entry, logs an ignored `city=`, stores the chosen city (not
  explore), exposes `getBootEntry()`; the dead `/geo/default-city` client path is gone.
- `map-core.js` drops `?city=` with its first `?at=` write. AI-scene share links take the city from
  the city manager, not the address.

Deferred: the border clip and its audit script (see Border rule).

### Phase 2: geography by coordinates

Built: `backend/jurisdiction.js` (the shared rule on the server); the building registry picks its
provider from the request geometry (no Zagreb default; a body `city` is ignored); trees anywhere
(Zagreb, New York and explore had none); `/decor/layers?bbox=`; `/buildings/osm` labels by the box;
floor models keyed by the city at the geometry. Browser: `CityConfigManager.cityAt` /
`getCityConfigAt`; the building client routes and picks the source by the request's place and sends
no city; the 2D building layer (GDI vs provider) follows the view's centre. Planned below for the
record:

Backend:

- `buildings/index.js`: providers declare coverage (Zagreb GDI and NYC from their tables' extents,
  the way `streets/near.js` uses `ST_EstimatedExtent`); `forRequest({ source, geometry })` picks the
  provider whose coverage contains the request, else the worldwide default. The city field is
  ignored for provider choice (old clients keep working). Removes the "no city means Zagreb" default
  and the EPSG:3765 transform of far-away geometry.
- `/buildings/osm`: bbox only; the staged label lookup goes through the existing scope ladder.
- `/decor/near`: trees by geometry (the ladder already ends unlabelled), so Zagreb, New York and
  explore get trees where the table has them. `/decor/layers?bbox=` instead of `?city=`.
- The floor-model join keeps a city, because the city is part of a floor model's stored identity;
  it is resolved from the geometry by the shared resolver instead of read from the request.

Frontend:

- Stop sending `city` to `/buildings/*` and `/decor/*`; send geometry (already sent).
- The 3D scene key and `nearbyDataScope` key on the area, not the city.
- The building source route (`building-source-client.js` `routeFor`) comes from the jurisdiction at
  the requested point (phase 1 makes this location-derived already; check the explore and
  out-of-coverage cases).

### Phase 3: declared coverage per parcel source

Built (2026-11-25), in `scripts/build-world-coverage.mjs` (data) and `world-coverage.js`
`liveCitiesAt` (rule):

- **Precedence**: inside a city's administrative extent → that city (smallest extent first, then the
  nearest centre: Widnes and Runcorn share Halton); else inside a city's circle (cities without an
  extent) → that city; else inside an area a parcel source declares → the nearest city reading that
  source; else explore. `via` is `extent`, `radius` or `area`.
- **Extents**: a city config declares `extent: { dataset, areas }` (one line, placed before
  `projection`); `BOUNDARY_DATASETS` maps `ons-lad-2023` to the `lad` layer of
  `data/uk-economic-areas.js` (English and Welsh districts, the one copy also used for prices). The
  179 HM Land Registry cities declare their district (London the 33 boroughs; a town whose locator
  lies in a neighbouring district its own by name; a district with no WUP city, admitted by its GSS
  code, itself). The build dissolves the areas into one outline per
  city, simplified per shared arc (0.005° between districts, 0.01° on the coast and the Scottish
  border), so neighbouring extents meet without gaps.
- **Declared areas**: a catalogue source declares `coverage: { type: 'regions', regions: [ISO
  3166-1 or 3166-2] }` (HM Land Registry: GB-ENG, GB-WLS); native sources without a catalogue entry are
  in `NATIVE_COVERAGE` (`oss-wfs`: HR, which replaced the hard-coded countrywide country). The output's
  `liveAreas` carry each source's cities and outline: countries at their display rings, regions from the
  Natural Earth 10 m extraction (0.01°, ~1 km), not the 0.1° display rings.
- Boot coverage carries extents and declared areas: 313 KB (103 KB gzip) for the 179 cities.
- 205 of the 318 districts are in a city's extent: every district of 150,000 people or more (ONS
  mid-2025) has one. The other 113 go to the nearest city reading HM Land Registry.

Open:

- Other catalogue sources' areas (46 state `discovery.jurisdiction`), bbox capture from services,
  finer country outlines for the border clip below; extents for cities outside Great Britain.
- Coastal points within ~1 km of a simplified headland fall outside the declared England outline
  (St Ives): explore, as before. The district union would be exact (+25 KB at 0.005°).

Plan of record:

- Catalogue schema: `coverage` on a source, one of `{ bbox }`, `{ admin1: [ISO 3166-2] }` (46 sources
  already state `discovery.jurisdiction`), `{ country }`, or a polygon reference (HMLR already has
  per-authority land-scope polygons).
- Capture extents automatically where the service publishes one (ArcGIS `extent`/`fullExtent`, OGC
  `collection.extent.spatial.bbox`) in a resumable script that writes to the catalogue.
- The resolver: sources whose coverage contains the point, smallest first; within the chosen source,
  the nearest city centre. Circles remain the fallback for sources without a declared area.
- Finer country outlines (Natural Earth 10 m admin-0) for the border cities the phase-1 audit lists.

### Phase 2b: coverage sized to the city

User, 2026-10-17: 3 km is far too small (Zagreb is 20 km+ across). The `liveRadiusKm` values (3, 6,
8 km) record where qualification sampled the source, not the city's extent.

Built: every declared radius is at least 10 km (`coverageRadiusKm` in build-world-coverage.mjs);
larger declared radii stand and undeclared cities keep the 60 km cap. Tried and dropped: sizing from
the UN WUP 2025 urban-centre area (×2 its equal-area radius gives Zagreb 14 km, Paris 42 km). It
claimed neighbouring municipalities that research had deliberately kept out (Bogotá's circle took
Soacha, Toronto's Markham and Mississauga; their tests pin it). A city's real extent is the source's
declared area, phase 3.

### Phase 4: proposals by geography, stray defaults

User, 2026-10-17: which city a proposal is "filed under" should not matter once the switch is done;
proposals are geography-first.

Built:

- **Binding by the site.** `publication-city.js` files a new publication under the city whose parcels
  apply at its site (`jurisdictionAt`, the boot's rule) and binds it against that city's cadastre,
  whatever city the request names. The 422 `site-in-other-city` refusal ("publish it from <city>") is
  gone, with its message in four languages. A requested city decides only where no city covers the
  site (its own source may reach beyond the coverage area); a requested parcel source applies only
  where it serves the placed city. The prepared artifact records the source that bound it, and the
  browser publishes with that source rather than the view city's.
- **Lists by area = lists by label.** With every new label derived from the site, `?city=` already
  filters by geography. The read-only audit (`scripts/audit-publication-cities.mjs --db`) on the
  local database: 716 of 717 measurable records carry the city their site lies in; the 6 exceptions
  are explore records in Tokyo from before Tokyo was covered (records are immutable; a correction is
  a fork). So `/proposals/count|summary` and `/markets` keep `?city=`; explore keeps `?bbox=`. No
  new area queries.
- **Plans by their members.** `/plans?city=` and `/markets` list a plan in every city one of its
  members is filed in; a new plan's `city` is its members' city (most members, earliest on a tie),
  not the view's, and `?city=` takes short codes. Stored labels like `st` stop mattering, so no data
  migration.
- **Defects fixed:** area monitors take their city from their polygon (the six-city list and the
  `NY-`/`CO-` prefix guess are gone; any configured city is accepted); ENS names a parcel's city from
  its coordinates when known, and Croatian ids (one countrywide cadastre) no longer claim Zagreb;
  `/geo/default-city` is removed (no caller since phase 1; it also sent visitor IPs to ipapi.co);
  `normalizeCityCodeForApi` resolves every code through `CityConfigManager.resolveCityParam`.

Decided (user, 2026-10-17):

- Keep one IndexedDB per city. A session keeps its boot jurisdiction for parcels and
  proposals (decision of 2026-10-17 below), and a switch reloads into the other city's store, so a
  single store keyed by place would change nothing a visitor sees today. A publication drawn past an
  edge is filed by the server under the site's city and stays in the session's store until
  reopened there.

Open:

- Production audit (2026-10-17, read-only export of `consensus.proposal`): 656 of 658 measurable
  records carry their site's city. The 2 exceptions (ids 2 and 5, December 2025) are labelled
  zagreb but lie by Split (Kaštela, 43.538,16.315): the same countrywide cadastre, so their binding
  is right; they are listed under Zagreb, not Split. Left as they are (records are immutable).
- `proposal-prepare-db.test.js` (RUN_DB_TESTS=1) fails at HEAD before any placement code: its street
  fixture uses the legacy `width/points/segments` road shape the OSM-form road record no longer
  accepts (`parcels-required`). Its expectations are updated to the new rule but unverified.

## Tests

Every phase lands with its tests. Targeted runs while iterating; full suites only with a yes.

Headless unit (vitest, `backend/test/`):

- `resolveEntry` table: at only (Zagreb point → zagreb; mid-ocean → explore), city only (id and short
  code), both agreeing, both conflicting (at wins, `ignoredCity` set), legacy `city=explore`, a
  record deep link outranking both, malformed `at`, unknown city, stored only, neither.
- Invariant over all 650 configs: the resolver at each city's own centre returns that city (catches
  twins across a border and circles swallowing a neighbour's centre).
- Border cases with synthetic outlines: a point just inside each side of a border resolves to that
  side's city; a city circle inside a countrywide-live country beats the country.
- Backend and browser agree: `resolvePublicationCity` and `resolveEntry` give the same city for a
  set of sample points (they share the module; the test pins it).
- Phase 2: provider choice by geometry (Zagreb, NYC, Bogotá, open ocean) with a stub pool; trees
  without a city; `/decor/layers` by bbox; no EPSG:3765 transform outside its domain.
- Phase 3: catalogue `coverage` schema validation; nested and adjacent source areas.

Headless Playwright (mocked API, `e2e/tests/`):

- `/?at=<Zagreb>` with New York stored: Zagreb's parcel endpoint is called, the address bar has no
  `city=`.
- `/?city=zagreb&at=<New York>`: New York's endpoint; console notes the ignored city.
- `/?city=zg`: opens at Zagreb's centre, address bar rewritten to `?at=`.
- `/?at=<mid-ocean>`: explore banner, no parcel requests.
- A proposal deep link still opens on the proposal.
- Phase 2: 3D requests carry no city; explore gets trees from the mocked decor.
- Existing specs that encode the old behaviour (`city-switching.spec.ts` default city,
  `world-and-ground.spec.ts` arrivals) are updated, not deleted.

Headed (a launched Chrome over agent-browser, checked by eye):

- The link that went blank on 2026-10-17 shows buildings and traffic.
- A New York link, an explore point, and a city-only short-code link, each in 2D and 3D.

## Decisions

- 2026-10-17: `at` wins over `city`; `city` is a read-only alias for its centre; the app never
  writes `city=`.
- 2026-10-17: jurisdiction by containment, distance only suggests. Circles keep nearest-centre order
  in phase 1 (smallest-area-first would refile overlapping publications for little gain); smallest
  area first applies to declared source areas in phase 3, with the country clip.
- 2026-10-17: explore is derived, never asked for; `?city=explore` is legacy.
- 2026-10-17: a session keeps its boot jurisdiction for parcels/proposals/storage; geography follows
  the camera.
- 2026-10-17: one IndexedDB per city stays (user).
- 2026-10-20: no clickable administrative regions. A world destination is a city or a precise point
  where proposals can be viewed and created at street level.
- 2026-10-17: a publication's city is the site's, never the request's; nothing is refused for where
  it was drawn from. Lists filter by that label (it is the site's city), plans by their members'.
