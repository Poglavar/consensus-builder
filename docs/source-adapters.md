# Source descriptors and adapters

`frontend/js/source-contracts.js` is the machine-readable reference for the source wrapper and each abstraction's normalized operations. It is a pure UMD module: `SourceContracts.abstraction(id)`, `adapter(abstraction, id)`, `all()`, and `schemas()` return detached JSON data and do not read the DOM or perform network requests. The wrapper uses JSON Schema 2020-12:

```json
{
  "id": "stable-source-id",
  "abstraction": "parcels",
  "adapter": "arcgis",
  "kind": "default",
  "label": "Readable source name",
  "config": { "adapter-specific": "public settings" }
}
```

The `SourceRuntime` boundary validates wrapper identity and dispatches to a registered adapter. The registry enforces source identity, adapter allowlisting, custom/default policy and required methods. It does not execute the published JSON Schemas or validate domain output. Domain codecs and readers remain responsible for semantic constraints and upstream data validation. Its operation metadata carries the actual `argumentList`, an input record schema, output schema when the runtime result is JSON, and `runtimeType`. In-process `Map` outputs are marked `runtimeType: "Map"` with `outputSchema: null`; they are not rewritten as invented JSON objects. The operation schemas returned by `schemas().operations` expose standalone `$defs` such as `parcels_queryBounds_input` and `parcels_queryBounds_output`; reference the desired definition with `$ref`. Native adapter variants also have adapter-qualified definitions. These validate operation values, not the descriptive metadata itself. A registry declares required reader methods; adapters may validate their own `config` and construct a reader. `open` checks synchronous factories and `openAsync` awaits factories that construct readers asynchronously. A default descriptor must already be registered by application configuration; callers cannot substitute its config by reusing its id. `register(definition, {replace:true})` is for trusted registry configuration and must not be exposed as an untrusted request operation. `kind: "custom"` is rejected by an adapter registered with `custom: false`. Keep pools, fetch implementations, credentials, and other runtime dependencies in adapter context; they are not portable source metadata. Source selection is explicit and allowlisted. Do not infer a data source from request location or silently change providers after an error.

An adapter reports a query larger than it answers in one request (features, pages, tiles, bytes or requests over its limits) with `areaLimitError` from `backend/parcels/source-contract.js`: code `parcel-source-area-limit`, status 422. `validateBounds` refuses a box over the area or side limits under the same code with status 400; a malformed box is a plain 400 bad request. The source is healthy, so this never starts the per-source cooldown (`source-controls.js`) or the browser requester's, and is not retried as it is; the caller asks a smaller area. Outages, blocks and rate limits keep `parcel-source-unavailable`, `-blocked` and `-rate-limited`. A malformed answer is not an area limit, even when it came from a large area. The cooldown applies to automatic map reads; a visitor's explicit Retry clears it first (`BrowserParcelSources.resetCooldowns()`, worker method `resetCooldowns`).

Several sites are bound from one reading of their source (`computeSourceBindings`: the union of the sites read as one site, then each site decided over the candidates near it, exactly as alone); the browser's parcel worker runs the same module for a plan's members (`bindSites`, loaded on first use), its bindings named `browser:<sourceId>`. A server binding (`backend/parcels/source-binding.js`) reads a site whose box is over its source's declared `maxBboxKm2`, `maxBboxWidthM` or `maxBboxHeightM` in tiles within them, four queries at a time, each asking for the part of the site inside its tile. A query the adapter still refuses as over its limit (the area-limit code, also `validateBounds`' refusal of a box over an undeclared default) is read in quarters. Parcels are merged by id, a parcel answered in different outlines by two tiles taken as their union. A failed, incomplete or truncated tile refuses the whole site, more than 5000 parcels in all is `too-many-parcels`, and the area limit refuses a site whose reading has taken 40 s before its next query (the binding answers within one request, and the API proxy gives a request 60 s) or that needs more than 256 queries.

A parcel source the browser cannot read directly (no CORS, or `browserTransport: "relay"` in the catalog) goes through the parcel provider relay, `/parcel-provider-relay/:sourceId` (`backend/routes/parcel-provider-relay.js`). The relay forwards only requests that `validateParcelProviderRelayRequest` accepts for that source. It has no per-visitor request limit and is outside the write limiter; one map view reads dozens of cells. Its in-flight cap (64, queue 512) only bounds open sockets. It has two forms:

| Form | Carries | Caching |
| --- | --- | --- |
| `GET ?url=…[&referer=…][&accept=…][&accept-language=…][&redirect=error\|follow]` | A plain read of a catalog source. The browser runtime sends parameters in this fixed order, so the URL identifies the answer | A 200 without session state is `public, max-age=3600, s-maxage=86400` with `Access-Control-Allow-Origin: *`, so browsers and Cloudflare keep it; failures are `no-store` |
| `POST` JSON envelope `{url, method, headers, body, redirect}` | Upstream bodies, session cookies, tokens and manual redirects, and visitor sources (`custom.*`) | `no-store` |

A building source that is a public URL (`building.<base64url>`, its whole descriptor encoded, or `building.<name>` for one a city lists by name from `backend/buildings/named-building-sources.js`, which keeps links to its buildings short) is read in the browser: the parcel adapter worker (`backend/parcels/browser-worker.js`, method `buildingCell`) runs the same adapter through `backend/buildings/building-cell-read.js`, which the server's reader (`custom-source-3d.js`, kept for MCP) shares, and answers one building cell in the shape of `POST /buildings/cell`. The browser never sends such a source to our server. Discovery (`/building-sources/discover`) refuses a service that does not send CORS headers for a browser origin, with `building-source-no-cors` (422): there is no server relay. Database sources (`gdi-3d`, `dgu`, `osm`, New York's) answer `POST /buildings/cell`; a provider's `mapFootprints` gives every building touching the cell, and the cell loader files each under the cell holding its first vertex (`frontend/js/building-cells.js`).

## Land and planning rules

The Permitted layer composes cadastral parcels, government-plan lots and applied design plots before applying a rule source. Direct-dimension sources use their parcel rules. A lot-record adapter exposes its source ground and a geometry calculation for a changed plot, returning either a representation or a reason that the plot is unavailable. A stored result belongs to the parcel and edition that produced it. [Permitted parcel calculations](permitted-plan-parcels.md)

## Preparing a source

1. Choose the actual abstraction and operation. Similar-looking data may have different meanings: frontage streets are filtered for access, block barriers control subdivision, road reservations are polygons, and road classification returns parcel IDs.
2. Identify an existing adapter in `SourceContracts.adapter(family, id)`. Follow its config schema and reader in the linked implementation. If no adapter accepts the source, prepare a focused adapter proposal rather than claiming compatibility from a URL alone.
3. Establish stable identity, coverage and authority. Give source records durable identifiers; state the jurisdiction and actual geographic coverage, including known gaps. Record attribution and licence terms. A successful small-area probe verifies only that sample, not whole-city coverage.
4. Normalize only at the adapter boundary. Retain source IDs and source properties, label the adapter/source in output, and report `partial`, `truncated`, unavailable or null states distinctly. Never replace missing geometry, unknown heights, NoData elevations or absent ownership with invented values or zero.
5. State coordinate reference systems, axes and units. Geographic request and normalized feature geometry is WGS84/EPSG:4326 with `[longitude, latitude]`. Projected input must declare its CRS and be transformed deliberately. Distances, buffers, height, elevation, frontage width, floor area and prices require named units; elevation also requires a vertical datum. Keep currency and valuation basis/date with economic observations.
6. Validate limits and security at the reader boundary: endpoint protocol/host policy, pagination, response bytes, features, geometry validity, bbox/area and timeout. Never embed tokens or credentials in endpoint URLs or source descriptors; use a server-side secret mechanism when a provider requires authentication. A DB-backed source is repository-owned: do not expose a custom SQL/table adapter or mark it user-configurable.
7. Include a small sanitized fixture and an example descriptor with the preparation. Check the adapter's output against the operation schema and its consumer, including empty, partial, malformed and over-limit responses. Document how attribution reaches the UI.

### Register a parcel provider

1. Find a source with the same transport and identity rules in the [source catalog](../frontend/data/source-catalog.json).
   If its adapter already supports the candidate, reuse it and start with qualification below.
2. Register a new external parcel adapter under the same ID in the server and browser worker.
   Use the same factory wherever possible. Some readers need different storage or transport.
   For example, the England and Wales Land Registry reader uses a disk-backed store on the server
   and IndexedDB when available in the browser. See the [server registrations](../backend/parcels/sources.js)
   and [browser registrations](../backend/parcels/browser-source-runtime.js).
   Rebuild that worker with `npm run build:parcels:browser` from `backend/`. Describe the adapter's
   operations, arguments and outputs in [the source contracts](../frontend/js/source-contracts.js).
3. Use [the qualification runner](../scripts/run-parcel-qualification.py) with the candidate and
   its bounded test area. The [staging resolver](../scripts/lib/parcel_source_stage.py) locates the adapter
   through its known module map, a candidate's explicit `adapterModule` filename, or a text scan of
   named imports and factory entries in `backend/parcels/sources.js`. A dynamically registered
   factory can run successfully while the staging resolver still needs that explicit filename.
4. Add the qualified public descriptor to `sources` in the catalog, or to `databaseSources` for
   database-owned data. Include its stable ID, coverage, attribution and limits. For a city default,
   update [the city definitions](../frontend/data/city-configs.js) and regenerate the city files with
   [the existing build script](../scripts/build-city-files.mjs).
5. Check bounds reads and ID lookups in the reader's own tests. From `backend/`, run
   `npx vitest run test/source-domain-registries.test.js` to see which adapter IDs either runtime is missing.
   Check [source contracts](../backend/test/source-contracts.test.js), [browser reads](../backend/test/browser-source-readers.test.js)
   or [database dispatch](../backend/test/database-source-dispatch.test.js), as applicable.
   The [source-system route](../backend/routes/source-system.js) supplies the metadata used by `ugt_list_sources`.

## Existing contracts and preparation notes

A registered planning source can declare `zoningOverview: {}` and provide a same-origin asset at
`data/planning/<source-id>-overview.json`. The asset carries a complete WGS84 extent, source-stable
zone IDs, the source's use labels and simplified Polygon or MultiPolygon display geometry. The
viewer resolves the source through the city configuration, then exposes **Fit plan** and the zoning
control. A source with an exact zoning feed can set `zoningOverview.detailZoom`; at that zoom the
viewer requests detailed zoning. `viewportZoning` separately declares a whole-viewport zoning read
and exact record lookup. An overview alone makes no claim about parcel-level rules or permitted
capacity. The configured source uses the same adapter for its other representations. The
[Astana zoning reference](astana-genplan-source.md) uses the same Kazakh cadastre snapshot reader
as [Alatau](alatau-genplan-source.md), with its own use classification and source capabilities.
The [Almaty detailed plans](almaty-plan-source.md) use the same reader with the separate
`kz:pdpzone` layer and its plan-specific labels. [Shymkent functional zoning](reports/Kazakhstan%20planning%20and%20building%20sources.md#shymkent-functional-zoning)
uses the reader with a dated municipal KMZ export and exposes zoning areas for inspection and design sites.

| Abstraction | Current adapter boundary and normalized operation | Preparation constraints |
| --- | --- | --- |
| `parcels` | Positional reader methods `queryBounds(bbox)`, `queryIds(ids)`, `queryGeometry(geometry)` and optional `queryPoint(coordinates)`; sources in `backend/parcels/sources.js`, registry in `SourceRuntime`. | Reader results are provider objects commonly containing `features`, `complete`, `sourceId` and `returnsWGS84`; they are not guaranteed to be a GeoJSON FeatureCollection. The point operation is only available on adapters that implement it. Existing custom URL config and guards are in [`backend/parcels/custom-source-config.js`](../backend/parcels/custom-source-config.js) and [`backend/parcels/public-source-fetch.js`](../backend/parcels/public-source-fetch.js). Public custom transports are ArcGIS, WFS, OGC API, Socrata and GeoJSON snapshot. A GeoJSON snapshot needs source-stable feature IDs, valid Polygon/MultiPolygon geometry, closed rings and WGS84 coordinates. Preserve parcel identity and provider completeness; a centroid or bounding box is not replacement parcel geometry. Specialized registered providers have provider-specific configuration and must not be presented as universal custom URL schemas. |
| `buildings` | Positional reader methods `near(geometry, bufferMeters)`, `footprints(geometry)`, `footprintsUnder(regions)`; [`backend/buildings/index.js`](../backend/buildings/index.js). | `near` returns `{buildings,count,source}` with adapter-specific optional metadata; `footprints` returns `{footprints,count,source,truncated}`; `footprintsUnder` returns `{regions: Map,source,truncated}`. The Map is consumed in-process and has no published JSON projection. Existing custom-source transport validation is shared with parcels. Declare the actual height field and `heightUnit` (`m` or `ft`) when present; storey counts remain distinct from measured heights. Keep source identity stable so attached floor evidence resolves to the same building. |
| `building-details` | `fetchFloorModels(identities)`, `fetchFloorModelMarkers(identities)`; registry in [`backend/buildings/floor-models.js`](../backend/buildings/floor-models.js). | Returns an in-process `Map`. `floor-plan-publication` (one source per entry of a city's `floorModels.published`, plus one per proposal read with `ownerId`) answers buildings by building id, converted from the shared published documents. It is repository-owned and `custom: false`. Registered details use `consensus-builder.building-floor-plans.v2` and its validator/architecture schema in [`frontend/js/building-floor-plans.js`](../frontend/js/building-floor-plans.js). Registration has four convex WGS84 corners spanning at most 1 km and a stated basis. Layouts retain evidence URL/hash or explicitly mark generated provenance. Generated suggestions are display-only; the registry rejects them. Keep levels, elevations in metres, vertical datum/basis, architectural dimensions and source references explicit. |
| `planning` | Provider methods `query(pool,query)`, `parcel(pool,query)`, `record(pool,query)`; registered by [`backend/planning/sources.js`](../backend/planning/sources.js). | Runtime adapter IDs are `gup`, `nyc-pilot`, `atlas-url`, `bogota-pot` ([Bogotá POT source](bogota-pot-source.md)) and `alatau-genplan` ([Alatau general plan source](alatau-genplan-source.md)). A provider may add `parcelRecords(parcel, records, context)` to refine its area records for one parcel (a front-yard map read under the lot) before the study or envelope is assembled; an envelope load passes `context` with the lot's front edge, the street width across it and a `measure(constraints)` of the floor area a candidate set of constraints leaves on the lot, a single-parcel study passes nothing. `query` returns `{items,nextAfter,omitted,summary?}`; the HTTP layer aggregates providers and adds pagination/envelope fields. Parcel and record methods return item arrays; their HTTP envelopes are also separate. Items use `planning-representations.v1`; preserve capabilities, scenarios, status, units, evidence and provenance from [`frontend/js/planning/representations.js`](../frontend/js/planning/representations.js). Regional adapter metadata is explicitly provider-specific. |
| `economics` | Frontend adapter method `rates(context)` returns rate rows; underlying normalizer/resolver is [`frontend/js/economic-sources.js`](../frontend/js/economic-sources.js). | Portable snapshots use the existing `rate-table` v1 shape: metrics and units are `land`/`roadLand` per `m2-land`, `sale`/`construction` per `m2-floor`, `rent` per `m2-floor-month`, `saleTax` as a `share-of-sale`; currency is ISO 4217; `basis` is explicit; non-assumption evidence requires `asOf`. `area-rates` (per-area tables such as English authorities' land values and rents, and London's viability value bands) and `scenario-assumptions` adapt into those rate records. Assessed totals are not rates; currencies are not converted implicitly. |
| `land-values` | Browser method `zones()` in [land-value-sources.js](../frontend/js/land-value-sources.js). The city selects the registered id with `landValues.source`. | A WGS84 GeoJSON FeatureCollection of price polygons. Each feature carries an economic `land` market rate in `properties`, with amount per `m2-land`, currency, date, scope and source. Missing coverage has no price. Zagreb's `zagreb-ppv` selects `ppv-land`, which reads the current citywide land layer once on demand and keeps it in memory. All intersections happen locally. |
| `imagery` | Frontend adapter methods `tileUrl(base,coords)` and `basemap()`; source configuration in [`frontend/js/imagery-source.js`](../frontend/js/imagery-source.js). | `tileUrl` returns a protected gateway URL, not bytes. `basemap` returns `{url,options}`, or for the vector basemap (`vector-basemap`, OpenFreeMap's public tiles shown as "OpenStreetMap, no buildings") `{vector,tilejson,maxDataZoom,options}`: `basemap.js` reads the current tile build from the TileJSON and draws the tiles in the browser with protomaps-leaflet and `js/basemap-vector-style.js` (palette in `css/tokens.css`, no buildings), falling back to OpenStreetMap when either fails. `js/basemap-offer.js` offers that map when the 2D map shows a city's own (non-OpenStreetMap) buildings over a map that draws its own. Existing custom formats are XYZ and WMS. Use HTTPS without embedded credentials, identify WMS layers/CRS/version/image format or XYZ zoom bounds, and supply attribution and geographic bounds. Tiles are requested in Web Mercator XYZ through the protected gateway. |
| `geocoding` | `search(params, options)` in the place-search adapter; [`frontend/js/ui/map-search.js`](../frontend/js/ui/map-search.js) uses Photon. | The adapter returns raw Photon GeoJSON. `SearchModel.parsePhoton` separately normalizes it for the UI. Do not describe adapter output as normalized place rows. A no-match response is not evidence that an address/place does not exist. Do not persist query text or credentials as source config. |
| `transit-alignments` | Single-source `load({fetchImpl})`; normalized source registry is [`frontend/js/transit-alignments.js`](../frontend/js/transit-alignments.js). | Returns the source FeatureCollection, not a bundle of loaded-source wrappers. Existing configured sources are static GeoJSON in `city-config.js`. Lines use WGS84; mode, station types, `elevationM`, and render class are source descriptor metadata. Do not mix immutable reference alignments with editable proposal corridors. |
| `terrain-profile` | `profile({coordinates,stepM},{fetchImpl,signal})`; current consumer is `fetchCorridorDguProfile` in [`frontend/js/three-mode.js`](../frontend/js/three-mode.js). | Returns the validated provider response (`source`, `datum`, `points`, optional resolution metadata). Samples use geodesic chainage `dM` in metres and nullable elevation fields such as `elevAslM`, `elevationM`, or `elevation`; preserve provider fields. NoData is null, never zero. The current DGU profile is a constrained provider, not a generic elevation schema. |
| `road-network`, `frontage-streets`, `block-barriers`, `street-register`, `planned-roads`, `road-classification` | `readNetwork` / `readLiveNetwork`, `near`, `readBarriers`, `readStreets`, `readReservations`, `readIds`; concrete registrations/readers in [`backend/sources/network-environment.js`](../backend/sources/network-environment.js). | Keep these as separate abstractions. Network/frontage/barrier/register outputs are EPSG:4326 line features with provider properties; reservations are polygons and `target_m` is metres; classification returns stable parcel IDs only. `block-barriers` returns OSM way linework for every `highway`, `railway`, `waterway`, `natural=coastline` and `natural=water` way, retaining `w<id>` identity and raw tags. It reads ways only and does not reconstruct missing relation geometry. Block detection requires complete, non-truncated boundary and parcel coverage; incomplete evidence is an error, not an empty area. Only surface-level transport and water features form parcel enclosures; bridges, tunnels and non-ground features do not divide them. Current PostGIS and curated sources are not user-configurable SQL endpoints. |
| `trees`, `water`, `green`, `ground` | Reader methods in [`backend/sources/network-environment.js`](../backend/sources/network-environment.js); HTTP wrappers in [`backend/routes/decor.js`](../backend/routes/decor.js). | `trees.near` returns `{trees,count,source}`; tree points are `[longitude,latitude]`. `trees.layers(bbox,kinds)` returns `string[]`; the route wraps it as `{layers}`. `water.near` and `green.near` return `{areas,count,source}` with GeoJSON EPSG:4326 geometries; green `kind` is `lawn`, `meadow` or `forest`, and both read one shared OpenFreeMap tile reader ([`backend/decor/openfreemap-tiles.js`](../backend/decor/openfreemap-tiles.js)). `ground.near` returns `{bbox,cols,rows,cellM,looks,lookNames,palette,counts,source,attribution}`: `looks` is base64 of one look id per cell (row 0 north) from ESA WorldCover with OpenStreetMap sand/rock/ice/wetland over it, `palette` the median Sentinel-2 colour and NDVI per look ([`backend/decor/ground-cover.js`](../backend/decor/ground-cover.js)). Buffers are metres. Keep reader and HTTP shapes distinct; the current PostGIS decor and OpenFreeMap readers are concrete provider adapters. |
| `ownership` | `lookup`; registry and normalized record in [`backend/ownership/registry.js`](../backend/ownership/registry.js), [`backend/ownership/contract.js`](../backend/ownership/contract.js). | Null means no answer for a registered source/parcel. Non-null records retain the parcel/source identity, attribution and licence. Do not infer title or rights from a source omission or an unverified claim. |

## Provider-specific source notes

The wrapper schema is intentionally stable while `config` stays adapter-owned. For example, the custom parcel/building transport config is validated by `canonicalConfig` in `backend/parcels/custom-source-config.js`; imagery config is decoded in `frontend/js/imagery-source.js`; economics snapshots are normalized by `rateTable` in `frontend/js/economic-sources.js`. Do not duplicate these validations as a competing universal config format. Update the machine-readable operation contract when a consumer-visible normalized field, unit, null/partial meaning or provenance rule changes; keep implementation findings and change history in separate documents.

Layers → Roads groups controls under OpenStreetMap, DGU and Official city plan. The action above
those groups loads the configured road inventory where available. Elsewhere it runs the available
source detectors for the current view.

### OpenStreetMap through our backend

OSM is read through one backend chain (`backend/buildings/osm-reference.js` `createOverpassCellSource`):
our paid Tracestrack Overpass instance, with the public overpass-api.de only as a last resort. It is
the default for every OSM-derived layer in every city; ingested tables (`osm_road`, `osm_decor`)
only answer faster and fall back to it. Answers are cached per layer, per 0.005° grid cell, for an
hour, in the API process's memory, so everyone viewing an area shares them.

The `osm-block-roads` reader behind `/blocks/roads` asks Overpass for all highway, railway and
waterway ways plus natural coastlines and water boundaries. It retains source way identities, tags
and WGS84 line geometry; it does not assemble geometry from relations. Block detection rejects
incomplete or capped boundary coverage and separately requires complete parcel coverage before
returning a selection. Surface enclosures ignore bridges, tunnels and other non-ground features.
The shared model uses railway track types (`rail`, `tram`, `light_rail`, `subway`, `narrow_gauge`,
`monorail`, `funicular`, `miniature`, `preserved`, `disused`, `abandoned`, `construction`), not railway
facilities such as workshop buildings, stations or platforms. Proposed and razed tracks do not
divide current ground. Raw tags remain available in the source response.

Each endpoint has one admission gate (`backend/buildings/overpass-gate.js`) shared by every layer:

- **Order:** roads (roads, streets, block roads) first, buildings second, everything else after.
- **Concurrency:** Tracestrack documents no cap; we send up to four at once. Each 429 halves that,
  down to one, and 20 successes in a row give a slot back. The public server takes two (its per-IP
  slots).
- **Backoff:** only on the provider's own push-back. Tracestrack's 429 ("rate limit exceeded for this
  key") backs off 2 s, doubling to 60 s and reset by a success; the public server's 429 or 504 backs
  off 15 s, as its manual's reference client does. A `Retry-After` header, which neither documents,
  is honoured if it comes. 401, 402 and 403 (bad key, Referer or spent credits) set the key aside for
  15 minutes.
- **A slow answer or network failure** fails that request over to the next endpoint and blocks
  nothing else.

Tracestrack bills 6 credits per Overpass call against the plan's monthly allowance.

### Kazakhstan existing buildings

Kazakhstan's cities (Almaty, Alatau, Astana, Aktobe, Shymkent) merge three building sources
(`buildings.combine: 'union'`): `kz-nsdi-buildings`, then `osm`, then `global-building-atlas`. Every
source answers each building cell, and a later source's building is drawn only where no earlier
source's building covers more than half of it (`layeredOut` in `frontend/js/building-cells.js`). A
source that is down leaves its buildings out of that cell, which is then not cached. Live OSM comes
before the atlas because the atlas's copy of OSM is older and smaller; the atlas adds Microsoft's
machine-learning footprints where neither earlier source has a building.

The national WFS layer `openmap:buildings_a` supplies footprints and its integer `id` identifies
each building as `KZ-NSDI-B-<id>`. The reader uses the recorded `levels` as storeys. Model mode
extrudes at three metres per storey using the shared rules. The footprint endpoint reports the
recorded storeys and a null measured height. Coverage is partial (central Astana) and the source is
read-only. The source ID also works with the existing building reads used by MCP. [Dataset catalogue](https://map.gov.kz/api/v2/resources/1316)

The November 2026 access assessment found a connection timeout for both the NSDI portal and its
building WFS from a laptop in Kazakhstan, the production server and Valhalla. The cause remains
unconfirmed. The separate EGKN cadastral service returns an explicit HTTP 403 on its restricted
routes and still answers the layer-scoped reads used by the app. When NSDI is unreachable, the
building merge still uses OpenStreetMap and GlobalBuildingAtlas.

A local backup of the NSDI building layer is deferred. For the roughly 2.82 million published
footprints, a planning estimate is 150–400 MB of compressed GeoJSON, 0.9–2 GB of raw GeoJSON and
0.7–1.5 GB of indexed PostGIS storage for footprints, IDs and recorded storeys. This uses
footprint sizes from Almaty, Astana and Shymkent as a proxy. Budget 3–5 GB of free space for
staging and import. At 250 features per WFS page, a full copy would take about 11,300 requests.
The catalogue entry has no stated reuse licence in the published
[QazGeo dataset profile](https://qazaqstan.space/data/qazgeo/buildings).

The Almaty Region geoportal (`map.almobl.kz`), which records storeys in Konaev, answers only requests
from inside Kazakhstan, so our servers cannot read it.

### GlobalBuildingAtlas

`global-building-atlas` (`backend/buildings/global-building-atlas.js`) reads TU Munich's
GlobalBuildingAtlas LoD1 on demand from its GeoParquet copy on Source Cooperative
(`https://data.source.coop/tge-labs/globalbuildingatlas-lod1/<tile>.parquet`, 5° tiles). Each tile's
row groups cover small areas; a read takes the tile's index once (about 5 s) and then only the row
groups under the box (1–2 MB each), keeping recent ones in memory. Its buildings are the atlas's copy
of OpenStreetMap (`GBA-osm-<way id>`) and Microsoft's footprints (`GBA-ms-<id>`), each extruded at its
predicted height (`height_source: estimated`, `height_estimate_source: global-building-atlas`).
Predictions under 2 m or over 500 m are not used.

A 3D read (`/buildings/near`, `/buildings/cell` in `near` mode) may ask for the atlas's heights with
`heightEstimates: 'global-building-atlas'`, which a city's config names. A building of any source
that states neither a height nor storeys then takes the height of the atlas building of the same
OSM way, else of the atlas building covering more than half of it. Stated heights and storeys always
win. Footprint operations return recorded heights and storeys only. When the atlas cannot be read,
the buildings keep the type estimate and the answer carries `heightEstimatesUnavailable`. Model mode
credits the atlas when it draws an atlas height. The heights are CC BY-NC 4.0
([GlobalBuildingAtlas](https://github.com/zhu-xlab/GlobalBuildingAtlas)).

### Kazakhstan cadastre access and saved copies

The public cadastral map (EGKN PKK, `map.gov4c.kz`) has no published API terms, and it narrows
outside access without notice. On 2026-11-27 it began answering 403 at `/geoserver/wfs`,
`/geoserver/ows` and the `egkn` workspace addresses to every client, in every country. Its layer-scoped
addresses still answer: `https://map.gov4c.kz/geoserver/egkn/<layer>/wfs` for `u_view` (parcels),
`freelands_view`, `reqland_view` and `districts`. They refuse a non-browser User-Agent and headless
Chrome, so the parcel source, the relay and the copy script send `User-Agent: Mozilla/5.0` with the
viewer as Referer. The server omits its Sectigo DV R36 intermediate certificate, which
`backend/parcels/certificates/` supplies.

A `kazakhstan-pkk` source lists its district views in the catalog (`districts: [{ id, bbox }]`, the
feature numbers of `egkn:districts` with their WGS84 extents) and names their Gauss–Krüger zone
(`projection: 'KZ-GK-<zone>'`). An area is read from the districts whose extent touches it, ids from
every district. Alatau (364) and Astana Esil (254) have one district each; Shymkent has five (241, 259,
260, 261, 270) and Aktobe one (42), replacing their city layers, whose WFS was disabled on 2026-11-27.

Parcels are always read live. The
[`archive-kazakhstan-sources.mjs`](../backend/scripts/archive-kazakhstan-sources.mjs) tool saves
the district views `u_view`, `freelands_view` and `reqland_view` as
`<layer>-district-<id>.geojson.gz` and catalogued ArcGIS parcel layers as `<source id>.geojson.gz`
(Esri JSON). The tool paces requests, resumes unfinished copies and continues after a failed item. Fields
naming or identifying people (owners, sellers, customers, buyers, IIN/BIN) and free-text notes are
never archived. The general plans of Alatau, Astana and Almaty are committed snapshots in
`backend/planning/data/`. Valhalla's `kz-pkk-archive.service` keeps district copies for Alatau,
Astana, Almaty, Shymkent and nineteen other cities. The November 2026 inventory found 36 parcel,
39 free state plot and 38 land application files on Valhalla (422 MB compressed). The Storage Box
folder `source-archive/kz-pkk-copies/2026-11-27/` contains the Alatau parcel file and its checksum.
The district ids are features of `egkn:districts`. Several cities also have older ids whose
views contain zero parcels. If the cadastre closes outside access, serving a
copy (loaded into the database, not into the API's memory) is a deliberate manual step.

`GET /health/kz-cadastre` asks the live view (about 300 m of Alatau, at most every 10 minutes) and
answers 200 with a parcel count, or 503 with the reason. An hourly alerts-server check watches it, so
a new block is reported.

If the layer addresses close too, the map's image service (`/geoserver/egkn/wms`, which the viewer
itself uses) still answered on 2026-11-27: `GetFeatureInfo` with `INFO_FORMAT=application/json`
returns full parcel outlines with gid and cadastral number (a tiny image with a pixel buffer covers an
area, but parcels under a pixel are skipped), `GetMap` as `application/json;type=utfgrid` returns
every parcel record of an area without outlines, and `GetMap` as `image/svg+xml` returns outlines
without ids. Each needs `viewparams=district_id:<id>`, `CRS=EPSG:10946` and native coordinates.

### Kazakhstan state land layers

A city whose configuration has `stateLand: { provider: 'kazakhstan-pkk', relaySourceId, districtId,
zone }` (Astana Esil, Alatau) shows **State land** in Layers → Parcels with two layers, read whole for
the district through the parcel source's relay ([`state-land.js`](../frontend/js/state-land.js),
[`state-land-layer.js`](../frontend/js/state-land-layer.js)):

- **Free state plots**, `egkn:freelands_view`: land the state has formed for allocation, with its
  stated use and entry date. They are not parcels: they overlap each other (alternative cuts of the
  same land) and sometimes registered parcels, so they never join the parcel fabric. Their procedure
  status is `auction_land_status_id` (offer, scheme approvals, auction, contract, registration).
- **Land applications**, `egkn:reqland_view`: plots drawn in applications for state land, with
  their stated use, entry date and procedure status `status_land_id` (application, selection act
  approvals, the akimat's resolution, contract, payment, registration).

Each shape is coloured by its stage: in procedure (the layer's own colour), granted or registered,
or refused or cancelled; its tooltip gives the cadastre's own wording of the status and the
record's last update. The code tables are the cadastre's GeoServer legends of the two views
(`GetLegendGraphic`), in `STATUSES`. The views number one shared procedure. Codes in neither legend
(2, 23, 57 and 113 in Alatau's applications) are shown as unknown.

Only plot ids, uses, statuses, dates and geometry are requested; names of officials, sellers and
applicants are not. The layers are read-only map overlays above the parcel canvas: while one is on,
a parcel under one of its shapes is selected by switching the layer off.

**State land observer** ([`oracle/state-land-observer-job.mjs`](../backend/oracle/state-land-observer-job.mjs)):
a pass reads both views of every configured city straight from the cadastre, stores each complete
read without geometry in `consensus.state_land_snapshot` ([DDL](../backend/routes/state-land-ddl.sql)),
and records every status a record reaches as a `state_land_status` land event. The cadastre publishes
only the current state, so these events are the history. Dry run unless `--apply`; a repeated pass
writes nothing new. A read missing more than half of the records listed before fails instead of
recording them as removed.

## Adapter configuration examples

The model is **abstraction → adapter → source**: an abstraction names the domain, an adapter implements a concrete reader, and a source binds public configuration to that adapter. `kind: "default"` means application-registered configuration; `kind: "custom"` means caller-provided configuration accepted by that particular adapter. It does not select a second reader implementation.

`SourceContracts.adapter(family, id)` publishes `configSchema`, `example`, `preparation`, and the adapter's actual `operations`. Public parcel/building formats, XYZ/WMS imagery, Atlas URL planning, economic rate tables, Photon, static transit GeoJSON and the constrained terrain provider have preparation examples. Provider-owned adapters expose `configSchema: null` rather than claiming a universal public configuration format. A schema describes structural fields; the named domain validator still enforces cross-field rules, public URL policy, semantic units and limits. Browser readers without a config codec must be checked using their real methods and representative responses.

For example, a portable custom parcel configuration is:

```json
{
  "adapter": "wfs",
  "endpoint": "https://data.example.org/wfs",
  "cityIds": ["sample_city"],
  "metricSrid": 32630,
  "outFields": ["record_id"],
  "idField": "record_id",
  "typeName": "cadastre:footprints",
  "version": "2.0.0"
}
```

Validate and encode this with `encodeCustomSource`; decode the result before constructing the canonical source wrapper. The codec generates the source id, `idPrefix`, name and reader limits. These resolved descriptor fields are not input fields to copy into a portable config schema. Building configs additionally include `kind: "building"`; the same encoder then produces the separate `building.` identity namespace. Imagery uses `encodeImagerySource`/`decodeImagerySource` with its own `imagery.` namespace. Defaults use trusted, already-registered descriptors. Never forge a default wrapper to override its registered config.

## Native reader variants

The abstraction's operations are a catalogue of available operations, not a promise that every adapter implements them. Check the selected adapter's `methods` and `operations` and the registry's enforced `required` list.

| Adapter | Native methods and shapes |
| --- | --- |
| parcels `oss-wfs` | `lookup`, `under`, `parcelIds`, `neighbours` accept one `{query,body,params}` record and return native FeatureCollections. For `GET /parcels?bbox=…`, `lookup` returns up to 2,000 features in ascending `cestica_id` order and a boolean `hasMore`. The optional integer `offset` starts at zero. While `hasMore` is true, add the returned feature count to the offset and request the same box. `under` returns each current `cestica_id` meeting a footprint once. If several matching versions are marked current, the adapter keeps the highest version. The shared rule decides land take and coverage. Binding uses the standard `queryGeometry(site)` (candidate parcels within 5 cm, `sourceId` `hr-cadastre`, plus `regions`: the cadastral municipalities the site meets) and `queryIds(ids)`; `site-binding.js` decides. Pools stay in runtime context. |
| parcels `parcel-ba`, `parcel-bg`, `parcel-lj` | `lookup({query,body,params})` retains each dataset's route selection, properties and native FeatureCollection metadata. |
| parcels `parcel-nyc` | Adds `envelope({query,body,params})` with `params.parcelId`, returning `{parcelId,bbl,address,envelope}`. Its imported binding reader also implements `queryIds(ids)` and `queryGeometry(geometry)` with `{features,complete,absentIds?}` results. |
| parcels `dgu-live` | Browser `fetchBbox(bbox)` takes EPSG:3765 bounds; `fetchIds(ids)` takes cadastral identities. Both return WGS84 feature arrays. `fetchUnder(geometry)` takes WGS84 geometry and returns `{features}`: the candidate parcels that meet it, as `/parcels/under` answers. |
| buildings `gdi-map`, `dgu-map` | `lookup(query)` takes a comma-separated EPSG:3765 bbox or numeric `cestica_id`. Native geometries remain EPSG:3765; bbox results report `source`/`truncated`, parcel selection reports `cestica_id`/`count` and GDI containment areas. |
| buildings `osm-reference` | `fetchBbox(bbox)` takes WGS84 bounds and returns the existing staged/Overpass FeatureCollection. |
| buildings `overture-pmtiles` | Browser `featuresIn(bbox)` returns `{type:"FeatureCollection",features,truncated,partial:false}` from a WGS84 bbox; configuration selects a STAC catalogue and tile zoom. |
| ownership `hr-oss-public-fallback` | Browser `lookup(parcelId)` returns parsed owner rows or null, with an empty array for an unusable parcel selector. This is a native browser result, distinct from the backend normalized ownership record. Retry and extraction dependencies remain private context. |

These adapters retain their current provider contracts. They do not pretend to implement public URL transport configs or normalize every result into one FeatureCollection/ownership format.

Imagery server readers also expose `tileRequest(z,x,y)` and `image(spec)`; WMS additionally exposes `mapRequest(bbox,width,height)`. Request methods return guarded URL specifications. `image` returns `{bytes:Buffer,contentType,width,height,decoded?}`, marked `runtimeType: "Binary"` and `outputSchema:null`; image bytes and decoded image objects have no published JSON projection. Browser XYZ/WMS `tileUrl` is the gateway URL method for the same selected source. Basemap adapters have their separate `basemap` operation.

The browser `reality-mesh/shared-mesh-endpoint` adapter's `authentication(global)` returns `{endpoint,apiToken}`: the shared API address that names the mesh provider, and an empty token, since the provider's key stays with that API. Source config holds its `apiRoot` and the `app` name the sessions are counted under. Terrain additionally exposes `url(global)` to resolve its endpoint from configured metadata and runtime host context.

## Verification of this refactor

Only targeted headless unit and Playwright checks were run; no full suites. The final running catalogue had 19 abstractions and 316 registered sources, with a contract for every adapter and required operation. Browser read-back from the local API returned 211 cadastral parcels and 41 GDI buildings, both HTTP 200. The source explorer was visually checked at desktop and 390-pixel mobile widths, with no page overflow or browser runtime errors.

| Targeted check | Result |
| --- | --- |
| Main domain/source and economics regression batch | 14 headless unit files, 153 passed |
| OSM, terrain and browser-reader regression batch | 4 headless unit files, 73 passed |
| Ownership and metadata regression batch | 4 headless unit files, 47 passed |
| Final runtime, contracts, explorer, browser runtime, generated bundle and metadata checks | 6 headless unit files, 43 passed |
| Final preparation, native method display and generated-bundle recheck | 3 headless unit files, 15 passed |
| Explorer and existing economics settings | 2 headless Playwright specs, 7 passed |
| Final explorer browser recheck | 2 passed; the navigation case overlapped a local server restart and passed on its isolated rerun |
| CSS/global-script guard batch | 4 headless unit files: 356 passed, 5 existing style failures in untouched files confirmed identical to HEAD |

Earlier focused checks during extraction covered database routes, source registries, binding, floor evidence, network/environment readers, fallback parcel fetching and typed clipping failures. Sandbox socket failures were rerun with localhost access; one delegated approval-review attempt timed out before running, and the final ownership batch above subsequently passed. Stale fixtures omitting an already-required building source and fixtures loading browser modules without the foundation runtime were corrected. An interim custom-adapter test failure was fixed by retaining explicitly injected test factories' capabilities; the generated parcel bundle was rebuilt after the final metadata changes. Two initial Playwright loader attempts failed before test execution and were corrected to load the pure UMD contract in a VM.
