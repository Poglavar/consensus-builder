<!-- Contract: GET /plans/:cid/effects, what a published plan builds, lays out and clears over time. -->
# Plan effects

`GET /plans/<cid>/effects` answers what a published plan changes on the ground, building by building
and month by month. The transit planner reads it to add a plan's residents and jobs to its stations.
It is derived on each request (`backend/planning/plan-effects.js`) and stored nowhere.

- `buildings`: each new building with its geometry, storeys, floor area, homes, people and jobs by the
  Plan stats assumptions (`assumptions`). Homes are whole per building, so their sum can be a little
  under Plan stats' figure for the whole plan. An extended building counts only the floor area it
  gains. A building without a height keeps `floorAreaM2`, `homes`, `people` and `jobs` null.
- `plots`: the plots of the plan's parcel layouts, and the site of a building design that lays out
  none. Each building names the plot it stands on (`plotKey`). `publicLand`: its streets, parks, squares and lakes.
- `cleared`: the existing cadastral buildings the plan removes (`whole`) or cuts, by the map's
  demolition rules, with the residents and jobs of the shared building estimates; a cut building loses
  the `share` of its footprint. `plotKeys` are the plots it stood on. Null outside the Croatian cadastre, where no such estimates exist.
- `startMonth` and `endMonth` count from the plan's beginning: a site is under construction from the
  start month and stands from the end month. `timing` is `plan` when the plan has a schedule and
  `simulated` when it has none; members without a window draw theirs from the
  [simulated build-out](buildout-timeline.md#simulated-build-out), seeded by the plan's CID, so one
  plan always builds up the same way.

It says nothing about money. What land, building and streets cost, and what a plan makes the land worth,
is the consumer's own estimate; the transit planner's is in its `docs/city-budget.md`.

A plan naming a design that is not published answers 409.
