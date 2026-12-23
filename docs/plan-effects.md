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
  the share of its footprint. `plotKeys` are the plots it stood on. Null outside the Croatian cadastre, where no such estimates exist.
- `startMonth` and `endMonth` count from the plan's beginning: a site is under construction from the
  start month and stands from the end month. `timing` is `plan` when the plan has a schedule and
  `simulated` when it has none; members without a window draw theirs from the
  [simulated build-out](buildout-timeline.md#simulated-build-out), seeded by the plan's CID, so one
  plan always builds up the same way.

## Land values

In Zagreb each plot has `land` (`backend/planning/plan-land-value.js`, assumptions in `assumptions.land`);
elsewhere it is null.

- `cityShare`: the part of the plot the city owns alone. Co-owned land and public good count as others'.
- `todayEur`: the plot at the assessed land value (PPV) of its block, latest year.
- `planEur`: what a developer can pay for the plot with the plan's building on it: sales, less the
  developer's margin, less building and soft costs, by the residual land value of zagreb.lol/neboderi.
  Never below `todayEur`, which comes from land sold under today's rules. Null without a measured
  building. New flats sell at the statistics office's (DZS) latest half-year price for Zagreb without
  VAT, scaled by how the assessed flat values (PPV) within 1 km compare with the city's median over two
  years. Building costs are the Chamber of Architects' (HKA) for apartment buildings; shops and
  offices count as flats.
- `chargeEur`: the development charge (komunalni doprinos) at the zone III rate, since the charge zones
  are not in the database.

The developer's margin is 7 %, not neboderi's 15 %. At 15 % land in an average location is worth
nothing, while 114 plots offered for sale in 2026 with room for over 1,000 m² asked a median of about
170 EUR per buildable m², which 7 % reproduces.

## Streets, parks and squares

In Zagreb each piece of `publicLand` has `costEur`, what the city pays to build it; elsewhere it is
null. The rates per m² (`assumptions.land.publicWorksEurM2`) are without VAT, with 15 % added for
design and supervision. They are rounded from city contracts (EOJN) over areas measured in our road
and OpenStreetMap data, so they are rough:

| Kind | Rate | Contracts |
|---|---|---|
| Street | 150 EUR | Klin extension 198 (new, with a bridge); Saljska 107, Kalabarovo vrelo 79, Virovitička 67 (rebuilt, if the contract covers the whole street) |
| Square | 200 EUR | Meštrovićev trg about 210 of paving; Stara Vlaška 840, in stone |
| Park | 30 EUR | Park mladenaca about 12, mostly existing lawn; raised by judgement for a small park with paths, playground and lighting |
| Lake | 30 EUR | none found; counted as a park |

`purchases` is what the city buys from private owners before building there, parcel by parcel: `areaM2`
and `landEur` of the land under the piece at its assessed value today (PPV), and `buildingsEur` for the
buildings the plan clears there, by the share of the footprint the piece takes. Null outside Zagreb. A parcel
without an assessed value takes the nearest one within 1 km. Land whose owner is not in
`parcel_owner_summary` is not counted; in Gredelj and Podbrežje it all turned out to belong to the
state, the railways or the city. A city-owned company still counts as private when the summary lists it
as a company.

A building's value on top of its land is `buildings.building_value` (cadastre-data,
`api/ddl/buildings/054_building_value.sql`, which gives the rates): flats at the assessed flat price less
the land, a house at 30 % of what a new one costs, which reproduces Zagreb's house sales of 2025. The
city's own plots sell at their land value, since its buildings there are run down.

A plan naming a design that is not published answers 409.
