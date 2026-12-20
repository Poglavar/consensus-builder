# A shared bird’s-eye city view

Architecture study for Urban Game Theory (UGT) Model mode and the city map at
`/zgrade/3d/`. Both use Three.js r184. The choice is how to load, position, draw
and interact with the city. The first experiment can be much smaller than a viewer swap.

## What each viewer does well

| Concern | UGT Model | City map |
| --- | --- | --- |
| Main task | Design, inspect, compare and measure changes on real parcels | Explore a continuous city, its buildings and transport |
| Existing buildings | Selected sources on the parcel grid. A fixed area around the entry or design, normally 300 m. Cached geometry and individual building meshes | Prebuilt binary tiles, decoded in a worker. Merged building meshes, surveyed shapes nearby and coarser shapes farther away. Detailed models have a triangle budget |
| Camera and ground | Local origin, east and north on the map plane, height along Z. Flat editing ground. Regional water can follow a distant camera. Photo has a separate terrain fit | Moving origin, east and south on the map plane, height along Y. Terrain and draped map. Visibility, detail and shadows depend on range |
| Selection | Source and design identities, parcel and object selection, editing handles, comparison, X-ray and flat addresses | Triangle ranges recover feature IDs inside a merged tile. Existing buildings have cards. A proposed block has no equivalent editing or selection path |
| Updating | Cancellable work in slices, refresh by object family, reused scene on return, quiet periods for idle animations | Visible tiles staged before replacement, bounded publication work, eviction, resolution adjustment and distance limits |

UGT's [camera range](../frontend/js/three-snapshot-navigation.js) and its
[loaded buildings](../frontend/js/three-mode.js) are different. Pulling out to see a
region does not populate that region with buildings. Conversely, a fast pan over empty
land says little about city rendering performance. Compare both coverage and frame cost.

The city page extends the **Maksimalni** map engine. Its `3d/vendor/maksimalni/` contains
the tile, coordinate and picking primitives. The city application's `3d/js/city-viewer.js`,
`buildings-layer.js`, `models-layer.js` and `proposal-layer.js` supply much of what makes the
viewer work. Sharing only the copied core would leave much of that work duplicated.

## What to share first

**From the city map to UGT.** Batch unchanged buildings and parcel surfaces by cell,
keeping a feature index for clicks. Draw selected outlines and edited features separately.
Retain an old cell until its replacement is complete. Prioritise buildings by visible
ground, then visible size. Prepare dense geometry off the main thread. Limit detail on
movement before lowering resolution, and restore detail for editing and captures.
Unloading a tile must never delete a selected object or alter a plan calculation.

**From UGT to the city map.** Share the interpretation of a proposal. The city already
reads a [portable plan](portable-plan-files.md) and imports UGT's height estimate. Its
`proposal-ugt-plan.js` separately interprets which ground to clear. It simplifies proposed
buildings to blocks, skips uploaded building models, draws road tunnels on the surface
and uses whole-building removal where UGT can keep a cut remainder. Give both viewers
the same surface footprints, retained pieces, openings, IDs and replacement decisions.
Keep the city map free to draw fewer details. Add UGT's explicit
[scene readiness](../frontend/js/three-scene-readiness.js) for captures and its policy
of parking optional animation when idle where appropriate.

The [underground garage](underground-buildings.md) is a useful first example. Every
viewer must agree on what stands above the garage, even when only UGT shows its interior.

## Smallest useful experiment

Keep UGT's renderer, camera, inputs and proposal layers. Try a single streamed layer
of existing buildings in one city. Use the existing source adapter boundary. The
prototype can be isolated from the main product until it proves equivalent.

1. **Resolve identity before drawing.** Map each tile feature to the source and object
   UGT uses for picking, replacement and X-ray. A register building may be part of a
   larger surveyed mesh. Match the actual piece. Where the relation is unknown, keep
   the complete local source in charge of the editing area. Never use a tile's current
   contents to decide parcel eligibility, replacement or compensation.
2. **Give every shape one owner.** Begin with the streamed context outside the editing
   area. Hand a building over as a whole only when its new geometry is ready. Hide the
   corresponding tile ranges, including any landmark stand-in. Keep unmodified ranges
   batched. Apply the same rule in both comparison panes and when the camera returns.
3. **Isolate coordinates.** Exchange geographic position, angles in degrees and distance
   in metres. Specify whether the angle starts at the horizon or straight down.
   Convert once at the scene boundary. The city map uses a fixed reference
   latitude for scale, while UGT scales the local scene with latitude. Align to UGT's
   existing ground in this trial. Verify edges, holes and picking on a hillside and
   after a change of origin before sharing terrain.
4. **Compare like for like.** Use the same building data and IDs, canvas resolution,
   field of view, light, route and visible layers. Measure cold time to a complete
   view, transferred bytes, retained memory after a return trip, median and slow frames,
   draw calls, triangles, graphics time, missing tiles and pending work. Sample host load.
   Include a dense centre, a long pan, a phone and a city without prebuilt tiles.
5. **Protect editing.** Test selection across a tile boundary, a partial removal, an
   uploaded building, a garage below a park, comparison, construction time, X-ray,
   saved view restoration and repeated switches to Photo. Require the same picked IDs,
   shapes and plan figures throughout. The [source loading plan](source-loading-plan.md)
   already identifies the need for independently replaceable cells.

If that trial works, extract one versioned aerial library from the map engine and
the city layers that use it. Give it responsibility for visibility, scheduling, tile
lifetimes, geometry batches, feature lookup and rendering budgets. Let applications
provide data sources and interaction layers. A city with a live building service
should be able to supply a cell through the same interface as a city with prepared tiles.
Precomputing and refreshing tiles adds storage and publication work. Requiring every
city to have that infrastructure would narrow UGT's coverage.

## Where Station3D fits

UGT launches a walk with geographic coordinates and published design IDs.
Station3D already has a station-centred orbit mode and aerial terrain for authored
flights. A street session also needs walkable ground, collision, entrances, vehicle
movement and near-field detail. The aerial view needs wide coverage, fast selection
and an inexpensive idle state.

Share proposal interpretation, coordinates, feature identity, terrain samples and
building assets first. Try the same site from orbit to walking and back, preserving
selection and ground height. Consider a single runtime only if it can drop street
simulation work while high up, prepare nearby walkable ground before descent and
match each application's load cost, memory and movement performance. The normal
cost of opening an aerial map should exclude starting a walking session.
