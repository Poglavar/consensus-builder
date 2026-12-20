# Underground buildings in proposals

Design study. The proposed editing and land rules below are open. The
[vocabulary](vocabulary.md#storey-level-and-storey-numbering) describes the current records.

## What belongs to which design

Store the garage once, even when several things stand on it.

| What the author draws | What the plan holds | What a surface click selects |
| --- | --- | --- |
| A square or park over a garage | A public space and a separate underground Freeform building | The public space |
| Two towers over one wide garage | Two buildings and one underground Freeform building | The relevant tower or open ground |
| One building with three basements | One Freeform building with an attached underground part | The building |

Use the attached part when it should move, be revised and be scheduled with the building.
Use a separate design when the garage has its own extent and life in the plan. A shared
garage can extend beneath several plots. Removing a tower must leave that garage in place.

## What already works

- The [floor model](building-floor-models.md) records signed storey levels, elevations in
  metres, reusable layouts and units of kind `garage`. The [unit counter](../frontend/js/proposals/plan-units.js)
  already excludes negative levels. A garage unit describes accommodation, without a count
  of parking spaces.
- The [bundled planner](../frontend/vendor/interior-viewer/interior-planner.js) can suggest
  one garage level automatically for some apartment buildings. Its regular apartment layout
  accepts a garage count and repeats the same layout below grade. The [layout inputs](../frontend/js/estimated-layout-inputs.js)
  provide no author control for that count. Some layouts have no garage generator. The ramp
  can be omitted and a repeated slab does not establish a continuous route between floors.
- [Model X-ray](../frontend/js/three-floor-plans.js) can hide the surface for a basement
  draw and restore the scene afterwards. [Uploaded models](../frontend/js/three-mode.js)
  with a geographic origin keep their own ground zero. Fitting an ordinary upload by its
  lowest point can lift a basement to street level.

## One representation to try

Extend the existing building design with an optional underground part. Keep
`geometry.buildings` for the above-ground shapes that current readers extrude. A wholly
underground design has only the underground part. It needs explicit support in
[validation](../frontend/js/proposals/apply/validate.js) and [apply](../frontend/js/proposals/apply/buildings.js).
A zero-height surface polygon is unsafe. The [shared height estimate](../frontend/js/building-height.js)
can give it 10 m, and the walk viewer can give it 6 m and hide existing buildings.

For the first version, support a single horizontal plate repeated downwards. Let the author
choose **Same outline as building** or draw a custom outline. A linked outline follows the
whole building, including stepped parts. A custom outline belongs to the design and moves
with it. Store the choice once. A detached garage needs its own outline.

Record use, number of levels, floor-to-floor height and depth from local ground to the
garage roof. Derive levels and elevations from those inputs. With the roof at grade and
3 m storeys, B1, B2 and B3 start at −3, −6 and −9 m. A metre of cover lowers all three by
a metre. Use one level reference across the plate. On slopes, compare it with terrain
across the site and flag exposed edges or unknown cover. Bending every floor to follow the
ground would give a different design.

Keep the distinction between an estimate and an authored choice. Preserve existing
suggestions when no choice is made. An explicit zero suppresses them. An explicit count
replaces them once per building, including buildings split into wings. For a shared
garage, let the author turn off individual estimates on the towers. Overlap alone
cannot establish which buildings use the garage. Detailed imported storeys supply
their own geometry. Flag a disagreement with the design before saving.
Keep existing published bytes intact. An edit creates a new revision, leaving earlier
agreements and flat links on the revision they reference.

## Three questions for every reader

1. **Whose land lies above the work?** Include the underground extent in site and parcel
   review, even where it reaches beyond the tower. [Site binding](../frontend/js/proposals/site-binding.js)
   prefers an authored site, so updating only the [footprint calculation](../frontend/js/proposals/footprint-parts.js)
   can miss those neighbours or fail the [server's containment check](../backend/proposals/binding.js).
   The existing exemption for a fully underground corridor without a site demonstrates
   an empty surface claim. A garage still needs a review of the affected plots.
   Show those plots separately from surface acquisitions.
   An intersection alone establishes neither agreement nor a transfer.
2. **What changes at street level?** Only the existing surface design and explicit openings
   claim ground. A basement alone must leave parcels, surroundings, trees, roads, proposed
   buildings and [existing buildings](../frontend/js/proposals/demolition-prefetch.js) alone.
   A ramp mouth, stair head or vent at the surface needs its own footprint. A park or square
   retains its usual effects independently. Keep the same distinction in Photo terrain cuts,
   city tiles and Station3D collision and replacement masks.
3. **What occupies the same space?** Check overlapping outlines against vertical intervals
   in metres with a common reference. Touching at a roof is allowed. Report penetrations of
   other garages, tunnels or stations. Flag unknown foundations, tree rooting depth and
   uncertain terrain separately. An outline on a map cannot establish clearance.

Count underground gross area once and price it separately when a cost is known. A 2,000 m² plate on three levels
adds 6,000 m² underground. It leaves the tower's height, housing, jobs and surface coverage
unchanged. Let a sourced local rule decide what counts against a planning limit. Keep
capacity and access unknown until stalls and a route to the street are actually established.

## Viewing and first delivery

Start with the three-level attached case and a simple plate wherever detailed layouts are
unavailable. Provide the same fields through the building editor and the agent tools
`ugt_draft_building`, `ugt_modify_design` and `ugt_inspect_design`. Then support an
independent garage and shared sites. Add explicit ramp connections
and surface openings before offering a walk or drive into it.

- **Normal map, Model, Photo and walk.** Keep buried geometry out of surface drawing,
  picking, shadows and navigation. Expose a named garage in the design list and the count in
  the building card. A selected garage can show a dashed outline.
- **X-ray.** Reuse the storey selector in 2D and Model. Offer a clearly labelled return to
  the surface. Keep B1 explicit for an all-underground building. Today [stepping to the top](../frontend/js/floor-plan-proximity.js)
  yields a null cut, and both selectors also turn the highest level into null. That would
  put the ground back over B1. Show only the requested plate of the selected garage, with
  street and building outlines for orientation. A small vertical section can show cover,
  heights and cores without cutting the whole city. Open the Model cut from Photo with the
  camera preserved until Photo can isolate the same geometry.
- **Acceptance.** Exercise both design orders, undo, removal, saved plans, shared B1 links,
  keyboard and narrow-screen selection, and browser and agent round trips. Check that the
  surface, selection, comparison, schedule and parcel totals return unchanged on closing
  X-ray. Include wider basements, no ramp, a tunnel crossing, a missing terrain sample and
  a building with its own floor model.
