<!-- This folder preserves the source-derived geometry, the committed corrections and the reproducible design builder for UPU Borovje – zona jug, and publishes it as designs plus one agreement. The committed GeoJSON and correction files are the canonical reconstruction artifacts. -->

# UPU Borovje – zona jug → consensus-builder designs and agreements

Recreates the real Zagreb city plan **"UPU Borovje – zona jug"** (public
consultation 23.6.–22.7.2026, [experience](https://experience.arcgis.com/experience/bf96116622ca4cdebf37e98c1d04880f/))
as consensus-builder designs and one agreement over them, programmatically.

The city publishes the plan as **georeferenced raster tiles** (ArcGIS hosted, max
LOD 19 ≈ 0.30 m/px) plus a vector cadastral-extent FeatureServer and PDF
provisions. `extract-plan.py` vectorizes the rasters; `borovje-designs.mjs` turns the geometry and the
committed corrections into design records; `build-and-upload.mjs` and `build-urban-blocks.mjs` publish
them through [`backend/scripts/lib/restatement-publish.mjs`](../../backend/scripts/lib/restatement-publish.mjs).

Archive provenance: the tracked extraction files were imported from branch `upu-borovje` at
commit `9828995` on 2026-08-11. Its separate worktree remains intact because that branch has not
been merged into `main`.

## Pipeline

Run these commands from this folder:

```
python3 extract-plan.py --step all      # tiles → data/*.geojson (+ overlay-*.png diagnostics)
python3 extract-plan.py --step axis     # the collector's axis as sheet 2a draws it → data/collector-axis.geojson

node build-and-upload.mjs --dry-run     # the official plan's 28 design objects and CIDs (+ the agreement CID once captured)
node build-and-upload.mjs --designs --api <api> [--origin <app>] --apply
node build-and-upload.mjs --capture --app <app> --api <api>                     # → ground/upu-borovje.json
node build-and-upload.mjs --agreement --api <api> [--origin <app>] --app <app> --apply

node build-urban-blocks.mjs --dry-run   # the same for "Borovje – urbani blokovi" → ground/borovje-urbani-blokovi.json
```

Every step builds the designs from the committed files only: `data/*.geojson` through
`plan-topology.mjs` (the ground mesh) and `flat-plan.mjs` (the buildings fitted to their plots) give version
1, and the committed corrections `data/cadastral-snap.json` (version 2) and `data/streets-fit.json`
(version 3) are replayed onto it in order. The published designs are the current version 3; nothing
reads a database or a stored record. `--designs` pins and indexes every design except the three parcel
layouts, which are pinned and travel with the agreement; `--capture` applies the designs in the running
app (agent-browser) and commits the land it derives to `ground/<plan>.json`; `--agreement` publishes
the agreement from that file and refuses a stale one (recapture after any change to the designs).
Rerunning a step publishes nothing new: the same content is the same CID, and progress is
checkpointed in `~/.config/ugt/restatements/<api host>/`.

## What gets extracted (committed in `data/`)

| File | Source | Content |
|---|---|---|
| `parcels.geojson` | FeatureServer (vector) | 178 parcels, KO Žitnjak (335550), with app `parcelId` `HR-335550-<broj>` |
| `buildings.geojson` | sheet 4 raster | 12 building envelopes M1-1…M1-12, named via `kazete-mapping.json`, floors from PP rules |
| `zones.geojson` | sheet 1 raster | 5× Z1 park + 1× R2 recreation, planar-partitioned along drawn boundary lines |
| `streets.geojson` | sheet 2a raster | 6 named road axes (collector + crossings), junction vertices shared |
| `collector-axis.geojson` | sheet 2a raster | the collector's axis as drawn (the centres of its 149 dashes) and the outline of the north-east IS-1 cell |
| `parcelation.geojson` | sheet 1 raster | 20 new-parcel slices (građevne čestice per kazeta, parks, streets) |
| `parcel-fixes.geojson` | local parcel DB | current cadastre where the UPU snapshot is stale (4304 → 4304/1…/6) |

The six GeoJSON files above are committed in this folder as the canonical reconstruction geometry; the
corrections (`cadastral-snap.json`, `street-footprints.json`, `streets-fit.json`) are committed beside
them, keyed by the design keys of `borovje-designs.mjs`.

## What gets created in the app

The official plan, **UPU Borovje – zona jug**, is 28 designs (all dated 23 June 2026, the plan's public
draft) and one agreement over them, in this order:

- **2 street designs** (`ulice`, `ulice-zapad`) — 6 named centerlines extracted from **sheet 2a (Prometni i
  komunikacijski sustav)**, which draws the roads explicitly: the collector is the red-hatched planned-road
  band (centerline smoothed to eleven vertices / ten edges while retaining its broad curve), the IS-1/IS-2
  crossings are clean colored cells (straight PCA axes). Crossing endpoints are junction vertices in the
  collector polyline. Per-class cross-sections: SP 19 m (lanes + cycleway + sidewalks + verges), IS-1 18 m
  shared surface, IS-2 9 m pedestrian. Each street's land is exactly the ground its lanes cut (version 3).
  The collector's north-east end follows the axis the sheet draws, to the plan's edge (version 3).
- **3 parcel layouts** (`parcelacija-1`, `-2`, `-3`) — the road network divides the non-road plan into three
  disconnected blocks, so each block is its own layout with its pool and plots, geometry only. Together they
  hold the 17 real plots, one per M1 building area, park or recreation zone, and the six strips beside
  the lanes (version 3); the description of each layout names its plots in plot order.
- **11 building designs** (M1-1…M1-11; M1-12 is the existing housing row, kept as-is by the plan, so
  nothing is generated). Heights = floors × 3.5 m per the plan's provedbena pravila: PP-1 P+3, PP-2 P+4,
  PP-3 P+8 (tower), PP-4 P+5. Each is content on its plot (`goal: buildings`, typology `single` for the
  geometry editor): it never takes ground of its own. The traced envelope (površina za smještaj zgrade)
  is where a building may stand, and each slab fills it as sheet 4 draws it. At the plan's etažnost that
  is 82,103 m² of above-ground floor area, more than the plan's own cap of kisn × the plot (PP-1 1.5,
  PP-2 1.7, PP-3 1.6, PP-4 2.1; 64,141 m² over the eleven plots); each building's description states
  both. The rest of each plot is
  green ground (`geometry.surroundings`, treatment `green`), so the old ground and trees on it go.
- **6 park designs** (5× Z1 + the central R2 recreation zone — modeled as a park until a dedicated
  playground/sports-field structure kind exists), each exactly its plot.
- **5 paving designs** (`ul-1-1`…`ul-1-5`), one per strip plot: a paved open space (`goal: square`) with
  nothing placed on it, exactly its plot. A layout is geometry only, so what a strip is used for is a
  design on it, like a building on its plot or a park on its own.

The agreement is a community vote with no lens, money, allocations or deadline; its inputs and outputs are
the land the app derives when it applies the 28 designs (`ground/upu-borovje.json`).

On production the plan is [`/plans/bafkreifdrje7diyrna7evykmaplsijaylafvngy6s3ayyfhldqd4f63roy`](https://urbangametheory.xyz/plans/bafkreifdrje7diyrna7evykmaplsijaylafvngy6s3ayyfhldqd4f63roy)
and its agreement [`/agreements/bafkreignn4d55ao3l3gnyex5qd2onzwbsg3tc6agpnz5nhstyak7lj4mva`](https://urbangametheory.xyz/agreements/bafkreignn4d55ao3l3gnyex5qd2onzwbsg3tc6agpnz5nhstyak7lj4mva?city=zagreb).
The designs are bound with the app's Croatian cadastre (`oss-wfs`), as the app binds a Zagreb design.

**Borovje – urbani blokovi** (`build-urban-blocks.mjs`, authored by Urban Game Theory, 6 December 2026)
is an alternative on the same ground, described [below](#borovje--urbani-blokovi): 14 designs and its own
agreement.

## Extraction notes

- Building envelopes: grey-fill segmentation + Moore boundary trace + RDP;
  near-rectangular shapes snap to min-area rectangles (IoU ≥ 0.88).
- Zones and corridors: **planar partition** — the drawn boundary lines (plus the
  parcel-union obuhvat clip) partition the sheet into cells, classified by hatch
  color measured on the eroded cell interior (hatch bleeds across thin lines).
- Georeference verified against the vector parcels: alignment ≈ 0.3 m.

## Version 1: the plan as drawn

`plan-topology.mjs` takes the plan extent from the union of `parcelation.geojson`, gives the roads their
official IS cells plus their regular-width corridors, folds fragments under 150 m² into the road or the
neighbouring plot, and returns one parcel layout per connected non-road block; it refuses a mesh with a gap,
overlap or area outside the extent, a broken plot or a block without plots. `flat-plan.mjs` fits every
traced building into its plot: only M1-9 (34.8 m², 5.8 %) and M1-11 (25.5 m², 1.1 %) lose an edge, and a
building that would lose more than 10 % or split is refused.

## Version 2: cadastral boundary

The first reconstruction took the plan's outer boundary from the traced sheet, and the trace sits 2.4–3.3 m
outside the drawn boundary line all the way round. Every neighbouring parcel lost a jagged strip to the plan
(48 cadastral parcels were cut, most of them private gardens south of the collector), and the collector's
centre line ran along the southern edge of its band, so its 19 m cross-section took the gardens as well.
The drawn boundary follows parcel lines, so `snap-to-cadastre.mjs` rebuilds the extent from whole parcels:

- a parcel is in when the plan holds its body, out when the plan only holds a strip of it;
- only parcels the plan genuinely divides (the city parcel 1791/69, the old road 4302/4, 1908/1, …) keep a
  cut, along the traced line moved 3 m back onto the drawn one and straightened;
- plots, street land and parks lose the strips; the existing housing row M1-12 keeps its own parcel line;
- the collector is re-centred in its band (plan sheet 2a draws it with its axis down the middle), and the
  crossings that end on it move with it;
- where the band is narrower than the 19 m profile (it pinches to 14.7 m where the boundary steps in around
  the tip of 1914/1), the collector narrows: that 51 m stretch is its own segment, 13.5 m without the verges;
- the compute refuses to write if a street's lanes run onto a parcel its land does not reach. A street takes
  exactly its land polygon (the parcels it binds are derived from that polygon); its lanes are drawn from the
  centre line and profile, so lanes beyond its land are drawn over ground it does not take. Where the
  collector meets the city streets at its ends its lanes run on onto them; that is reported as a join
  (1823/8, Letovanićka ulica) and left as it is.

```
node snap-to-cadastre.mjs --compute     # version 1 (borovje-designs.mjs) + the local cadastre → data/cadastral-snap.json
```

The geometry is computed once in local PostGIS (only `public.parcel` is read) and committed; the cadastre it
was computed on is identical on production for every parcel the plan touches (checked 2026-10-10). It changes
the three layouts, both streets and parks Z1-1 and Z1-5. Result: the extent goes from 73,635 to 69,983 m²,
the street binds 15 parcels instead of 49, and its cross-section leaves the extent by 40 m² instead of
1,160 m², all of it over land the street takes, apart from the 23 m² where its lanes meet Letovanićka ulica
(1823/8).

## Version 3: plots as drawn, streets on their bands

Version 2's plots came from cutting the land-use zones of sheet 1 around the streets, which left thin
spikes and notches the plan does not have. Version 3 traces the plots themselves, as the dark-red plot
outlines of sheet 4 draw them, and fits the streets between them:

- **Plots and parks as drawn.** `extract-plan.py --step plots` closes the sheet-4 outlines (and the sheet-1
  zone lines where a park meets a plot) into faces, keeps each face that holds a building or a park, and
  writes `data/plots.geojson` and `data/parks.geojson`. `fit-streets.mjs --compute` takes each one inside
  the plan's extent and off the lanes, keeping no part narrower than 3 m.
- **Streets on their bands.** Each IS-1/IS-2 stretch is moved onto the middle of the band between the
  traced plots and parks beside it (the centred shift at each end is recorded per stretch). IS-2 north
  ends at the R2 corner, since the R2 tail is park. Each street's land is exactly the ground its lanes
  cut, as the app draws it (`corridorSurfaceFootprintForDefinition`, captured from the running app),
  lanes at their standard widths.
- **The collector's north-east end as drawn.** The trace followed the middle of the red band, and where
  the band widens at the plan's east corner it turned north-west into the IS-1 cell and ended there.
  Sheet 2a draws the axis itself, a dashed line, which runs on north-east and leaves the plan through
  its north-east edge, towards Ulica I. gardijske brigade Tigrovi (`extract-plan.py --step axis` reads
  the dashes into `data/collector-axis.geojson`). `fit-streets.mjs` keeps the collector up to the vertex
  before that turn and lays the rest on the drawn axis, to the plan's edge; the 2.7 m it stood beside the
  axis (version 2 centred it in the corrected band) tapers out over 25 m. The IS-1 stretch at that
  corner, which the trace laid 8 m beside the turned end, crosses its own cell and meets the collector
  at a vertex. At the edge the lanes run 8.5 m² onto the street's own parcels (4304/1 and 1967/29), a
  join like the one at the west end, so those two parcels are inputs of the agreement.
- **The strips beside the lanes are plots of their own.** Where a plot's drawn edge stops short of the
  lanes, the strip between them is a plot in that layout (`ul-<layout>-<n>`, "Ulični pojas"), and a
  paving design on it says what it is used for. A crack between two traced outlines joins the park beside it, or the plot
  when there is none; a sliver narrower than 1.5 m throughout, or a crumb under 1 m², joins the outline
  it runs along. A leftover whose only neighbour is the plan's edge (between the collector and the
  gardens south of it) stays with its cadastral parcel.
- **No plot or park keeps a sliver.** A crack joins a plot only where the plot stays free of parts
  narrower than 3 m: the part that would stick out past a corner is offered to the next plot beside it
  and otherwise stays with its cadastral parcel (the ribbon round the transformer cell at the
  collector's north-east end, 61 m², so park Z1-4 ends at the road). The fit refuses a plot or park
  with more than 3 m² narrower than 3 m, with a slit, or with an outline that touches itself, and
  removes hairlines by the app's own rule (`withoutHairlines`, `docs/geometry-tolerances.md`).

```
node fit-streets.mjs --export-v2 ../../tmp/borovje-v2.json      # version 2 plots, parks and streets, to seed the trace
python3 extract-plan.py --step plots --v2 ../../tmp/borovje-v2.json   # → data/plots.geojson, data/parks.geojson
node fit-streets.mjs --capture --app <app url> [--api <api>]   # version 3 streets → data/street-footprints.json (agent-browser)
node fit-streets.mjs --compute                                 # plots, parks, footprints + local cadastre → data/streets-fit.json
```

Result: lanes 13,232 m²; six strip plots, 890 m²; 42 cracks, slivers and crumbs (779 m² in 50 parts)
joined to the plot or park beside them; 1,103 m² stays with its cadastral parcel, most of it the strip
south of the collector. The parks come to 17,522 m². All three layouts, both streets and all six parks change; the agreement takes 33 parcels and
derives 47 outputs.

A corrected design is a new design object, so a new CID: the corrections are folded into the published
designs, and the earlier versions exist only as the steps of this builder.

## Borovje – urbani blokovi

The alternative takes the same ground as the official plan (the plan's whole extent, plus the nine
parcels of the existing row of houses on Ulica Bože i Nikole Bionde, which the plan keeps as they are)
and lays it out again, to the plan's own totals: the same developed floor area (footprint × floors,
82,103 m² in the plan) and the same park area, each within a per cent.

- **Streets.** The plan's collector as drawn, and a grid of five 12 m streets parallel and square to
  Ulica Bože i Nikole Bionde; the second cross street continues Ulica Zdeslava Turića, where the plan
  enters too. One street design (`blokovi-ulice`), its land the ground its lanes cut.
- **Four blocks.** What the grid leaves along the two city streets. Every edge is a street's edge or a
  straight line, corners are the streets' rounded corners, the corner on the roundabout is chamfered
  and the line along Ulica I. gardijske brigade Tigrovi bends gently with the street. The spec refuses
  an outline with a tooth or a notch.
- **One lot per building.** A block's edge is cut into frontages (corner lots 20 m each way, the sides
  into lots of about 22 m); a lot is the ground of the block nearest its frontage, so it runs from the
  street to the middle of the block and the yard is divided among the lots. One parcel layout per block.
  A corner is where the edge turns by more than 30° within 10 m, so a rounded street corner is one
  corner however finely it is drawn; the cut depends on the edge's shape only, not on where its
  outline starts or on millimetres (`urban-blocks-lots.test.js`).
- **Buildings.** Each lot's part of a 13 m deep ring along the block's edge, around a closed yard:
  P+5 along Tigrovi and the collector, P+4 on Bionde and inside. One buildings design per block.
- **The existing row of houses** (1791/17…1791/25) is part of block 2: each house keeps its parcel as
  its lot, and a design of its own lets them build P+3 in the block's ring along the street.
- **Three parks and a square**: a central park that reaches the collector, two smaller ones, and a
  paved corner at the plan's east end, between Tigrovi and the collector where it leaves the plan.

```
node urban-blocks.mjs --capture --app <app url> [--api <api>]   # the streets' footprint → data/urban-blocks-footprint.json (agent-browser)
node urban-blocks.mjs --compute [--draw <file.geojson>]         # blocks, lots, buildings, parks + local cadastre → data/urban-blocks.json
```

`capture-footprints.mjs` is the footprint capture both `fit-streets.mjs` and `urban-blocks.mjs` use. The
geometry is computed once in local PostGIS and committed; `borovje-designs.mjs` builds the designs from it.

Result: lanes 19,080 m², blocks 33,554 m², parks 17,622 m² (the plan: 17,522 m²), square 893 m²; 46 new
buildings with 82,632 m² of floor area (the plan: 82,103 m²), and 5,262 m² allowed on the nine existing
lots. A park or the square keeps no part narrower than 3 m beside a notch in the plan's edge. The
agreement takes 41 parcels: the plan's 33 and the eight of the row outside it.
