# Portable plan files

The public [format and use guide](../frontend/plan-files.html) documents `ugt-plan-file/v1`,
its [JSON Schema](../frontend/schemas/plan-file-v1.schema.json), GIS limits and media behavior.
`frontend/js/plan-file.js` is the shared, dependency-light reference implementation.

The envelope carries exactly `schema`, `plan`, `designs` and `designSources`. `plan` obeys
`PlanRecord`; its lexically sorted CIDs exactly match the ordered `{cid, content}` members.
`content` obeys `DesignRecord`, with the existing canonical CID scheme. Source descriptors
contain only `sourceId` and nullable `snapshotId`. Imported sources are retained observations,
not active credentials, source configuration, binding evidence or ownership.

Export uses `DesignRecord.published`, not a browser-storage dump or the publication API.
No URL is changed and nothing is pinned or indexed. Self-contained model data changes the
exported canonical content, so it has a new CID. Otherwise design CIDs are retained.
Origin CIDs record lineage, not rendering dependencies that must be fetched. Model downloads use
the same backend asset resolver as rendering, including the selected local backend and stored
development origins; absolute public model URLs retain their origin.

Import validates the entire envelope before mutation. `PlanFileUI.commitImport` uses
`ProposalManager.runParcelMutation` with `_mapMutation:false`. Draft definitions, the bound private
`plan:<plan CID>` snapshot and `ugt-imported-plan:<plan CID>` membership/view receipt are saved in
the same staged storage transaction. The receipt backs the Imported plans list; the canonical
snapshot backs the Plans list. An existing canonical row, including its publication metadata, is
preserved when the same plan is imported again. Identical authored content is reused, regardless
of publication or map application; existing records are never rewritten. New keys use UUIDs. The
store's real normalizer is checked for CID equivalence before commit. A failure rolls back the
batch. There is no automatic apply, source fetch, city switch, signing, agreement import or
publication.

Download CityJSON makes a CityJSON 2.0 file from the same plan file, with the plan file inside ([CityGML and CityJSON](citygml.md)); Import reads such a file back as that plan file. The share panel supplies the same explicit selected set to both downloads, preserving exclusions
and agreement-scoped membership. Individual design download uses a one-member plan. Opening an
imported plan supplies its saved view; subsequent view edits intentionally produce a new snapshot.

Download is offered wherever a design or plan is shown: the Lists rows (Designs, Plans), the
click stack's design card and plan section, and the design panel (`PlanFileUI.design`,
`PlanFileUI.plan`). A plan downloads its exact revision with its members, view and schedule; a
design that is only published is fetched for the file and not stored. These dialogs offer the two
downloads only, and a file is named after its plan or design title (`riverside-blocks.ugt.json`).

The transit planner opens the map with `?transit=1` and an initial `at` position.
The map offers a single-use message port to the configured planner origin
and imports the file received on that port through Road → Import. It waits
for the existing map to finish loading first. Each track becomes a local
design, with service data carried on the first alignment. This does not
publish a plan. The same file can be read by `ugt_import_design` as OSM JSON.

A road or track also downloads as a road file (`<title>.osm.json`, `design-file-exports.js`) that
Road → Import and MCP `ugt_import_design` (`format: 'osm'`) read back as the same road. It is the
record's own OSM document, every way named with the design's title (the OSM import makes one road
per name), plus a `cb:definition` member, an extension other OSM readers ignore, carrying what the
ways cannot say: tunnels, grade separations, the road-in-parcel `bound`, edge fill, junctions, the
construction frame and metadata (`CARRIED_FIELDS` in `corridor-import.js`). The import keeps a
stretch id a way already carries (`cb:segment`), so a tunnel's `segmentId` still points at its
stretch. Footprint, demolitions and connections to other roads are derived again on placement.
The same ways also download as OSM XML (`<title>.osm`, `osmXml`) for tools that read only XML: JOSM,
and SUMO's `netconvert`, which turns it into OpenDRIVE (`netconvert --osm-files road.osm
--opendrive-output road.xodr`). Its ids are negative and its root says `upload="never"`, so an
editor does not send a design to OpenStreetMap; it has no `cb:definition`, so Road → Import reads
it back as the same ways without the carried fields.
An agreement downloads as an agreement file (`<title>.ugt-agreement.json`, `agreement-file.js`)
from its row in Lists → Agreements and from the agreement panel (standalone or in the click stack);
a published agreement this device does not hold is fetched for it. The file holds the agreement
record, the plan file of its plan and `designCids` (agreement design CID → CID in the plan file).
Import agreement file, in the Agreements tab, imports the plan file as for a plan and saves the
agreement as a local draft under a new id over the imported designs, without its publication or
chain account. MCP agents author the same records with `ugt_draft_plan` and `ugt_draft_agreement`.

A parcel layout downloads its plots as GeoJSON polygons (`<title>-plots.geojson`); the layout
editor's Download plots button saves the plots being edited, and its Upload GeoJSON reads either back.

## MCP parity

Existing `ugt_get_plan`, `ugt_inspect_plan` and `ugt_edit_plan` accept the parsed portable
envelope as `plan`. The resolver uses the same codec and carries canonical members into the
existing granular authoring primitives; no new high-level editing tool or browser-state mutation
is needed. `expectedCid` and publication confirmation retain their existing meanings. `ugt_export_draft`
continues to retain exact private artifacts; it is a different transport from the browser download.
The named-plan test covers importing the portable envelope, inspecting members and revising its title
without network writes. Shared authoring operations preserve their existing validation. Portable
binding namespaces pass through the existing MCP source resolver before becoming API selectors
(`hr-cadastre` uses the `oss-wfs` gateway). Regression coverage exports a browser record, opens and
edits it through MCP, then checks the source passed to publication; other source IDs stay unchanged.
The envelope and its retained source observations are not rewritten, so no schema or discovery
change is needed. MCP authors the same plan and member content through `ugt_draft_plan`;
the browser keeps the local canonical snapshot separate from its import receipt.

## Verification

From `backend`, run the focused Vitest suites for `plan-file`, `proposal-storage-authored-log`,
`mcp-named-plans`, `share-plan-panel-contract`, `share-plan-map-link`, `design-sync`,
`proposal-import-normalizer`, `proposals-sharing-utils` and `busy-control`.
The isolated browser fixture in `e2e/tests/plan-file.spec.ts` exercises download, preview/cancel,
malformed and repeated selection, busy restoration and import confirmation. Its fake mutation
boundary tests UI behavior, not production datasets or a live database. Model-download checks use
the real browser asset resolver with a different API origin, a stored development origin and an
absolute public URL. They verify the downloaded embedded bytes and busy-control recovery, and all
file flows fail on uncaught page errors.

The focused `Portable plan files` pull-request workflow runs these unit/integration suites and
the isolated Chromium file flows using the repository lockfiles.
It also runs the existing page-header/chrome checks for the new format guide.
Run the browser fixture with `cd e2e && npx playwright test --config=playwright.plan-file.config.ts`;
it needs no frontend or source-data server.

## Deferred composed GLB export

`getThreeModeInternals()` exposes a live scene, but this is not a proposal-only metric model.
`three-mode.js` mixes proposal/context groups, Z-up local Mercator coordinates, terrain formation,
instancing and custom shader display effects. Passing that scene directly to GLTFExporter would
misstate scope and metre scale. A follow-up needs semantic extraction of selected visible proposals,
instancing/visibility tests, a documented local georeference, latitude scale correction and a Z-up
to glTF Y-up conversion. This change does not advertise a composed GLB download.
