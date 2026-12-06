# Building facts: one interface over many sources

Open plan, with the contract of the parts that are built. The status table at the end is kept
current as steps land; evidence goes in commits and tests.

## The rule

Code that needs something about an existing building (its height, its storeys, when it was built)
asks the building facts for a **field**. It never names a source, calls a source's client or reads a
property only one source writes. Which sources a place has, and which of them wins when two state
the same field, is the city's configuration.

A building's outline still comes from the city's building source list
([source loading plan](source-loading-plan.md), step F). Facts are everything else known about that
building, from the same source or any other.

## Model

**Building.** `{ key, geometry, record }`: the key is `<source>:<id>` as everywhere else, the
geometry its outline in WGS84, the record the building source's own entry.

**Field.** One of a closed list (`BuildingFactStore.FIELDS`), each with a unit and a rule for a valid
value. A source states a value in exactly that form or not at all.

| Field | Meaning | Unit |
|---|---|---|
| `height_m` | Ground to the top of the roof | metres |
| `eave_m` | Ground to the eaves | metres |
| `storeys` | Storeys above ground, as the source counts them | number |
| `built` | When it was built, `{ from, to }`, either end open | years |
| `roof_shape`, `parapet` | As the source words them | text, yes or no |
| `heritage` | A heritage register's listing | the register's entry |
| `dwellings` | The homes a building register describes in it, by kind | counts |
| `footprint_m2`, `row_size` | Outline area; buildings joined by shared walls | m², buildings |

A source's other attributes are not building facts. They stay in that source's own display (a card
section) and no rule, statistic or drawing computes with them. A new field is one entry in the list.

**Fact.** A row: `{ building, field, value, basis, sourceId, sourceName, sourceUrl, key, raw, asOf,
detail, via }`. `basis` is how the source came by the value: `measured` (a survey), `stated` (a tag,
a register entry) or `estimated` (a model's prediction). `sourceId` is who states it; `via` is the
listed source that delivered it (a source may deliver several underlying sources' statements, each
named). `key` and `raw` are the source's own key and text. `asOf` is the source's own date, never
the time of our read.

**The city's list.** `buildings.facts` in the city's configuration, best first: source ids, or
`{ id, fields }` to take only some of a source's fields.

```js
buildings: {
    sources: [{ id: 'osm' }],
    // The building source's own height first; the survey only where it states none.
    facts: ['building-source', 'gb-ea-lidar-composite-1m']
}
```

For each field of each building, the first source in the list that states a value supplies it. A
list that names an unknown source, a field its source does not state or a setting nobody reads is
refused, never read as something else. A city that declares no list takes every height survey and
then `building-source`: a measured height over a stated one, which is how rule results read existing
heights before this layer. A survey answers only inside its coverage and costs nothing outside it,
so one default serves every city and the explore mode.

**An answer** to "this field of this building" is one of:

| State | Meaning |
|---|---|
| known | A value, with its fact |
| unknown | Every listed source answered and none states it |
| unavailable | None states it, and at least one source did not answer |
| pending | (asking nothing) a source has not been asked yet |

Every answer lists why each source passed over gave nothing (`misses`). A known value found after a
better source failed is marked `degraded`: it stands for now, and a later question may answer with
the better source's.

## Sources and readers

A source is a definition in the `building-facts` registry (`js/source-runtime.js`): id, adapter and
the adapter's configuration. An adapter makes a **reader**:

```js
{ fields,                              // the fields it can state
  sync,                                // true: answers from the building's record, no request
  outlines,                            // true: it joins by the outline
  batch: { max, concurrency, timeoutMs, retryAfterMs },   // how it may be asked
  partial,                             // true: answers at least the fields asked, the rest later
  read(buildings, { signal, fields }) }  // → rows; a promise unless sync; fields: what the question wants
```

A read answers every field its source has for the buildings given, one row each:

| Row | Meaning |
|---|---|
| `{ building, field, value, basis, … }` | A value |
| `{ building, field, value: null, reason: { code, message } }` | The source states nothing, and why |
| `{ building, unavailable: message }` | It could not answer for that building |
| `{ building, field, unavailable: message, code }` | One of its upstreams could not read that field: it is asked again for it after the source's pause, the building's other fields stand meanwhile and if that read fails, and the source is not paused |

A read that throws leaves all its buildings unanswered. The join to a source's own records is the
reader's business: by id, by the outline (a raster under it, points inside it) or by address. A
reader that joins by the outline is asked again about a building it was first asked about without
one. A reader of the record in hand (`sync`) is read afresh for every question and never kept: what a
thinner record lacked is not held against a fuller one of the same building.

Each reader declares how it may be asked, and the store asks within that:

| Source | Adapter | Asked by | One read holds | In flight | State |
|---|---|---|---|---|---|
| `building-source`: the outline record's own height and storeys | `record` | nothing (the record is in hand) | – | – | built |
| A height survey (`gb-ea-lidar-composite-1m`): the height, and the eaves where it can read the roof's edge (where the walls end: a pitched roof's eaves, the roof's edge by the cells of it the roof rises inward from, and not its gable ends or the eaves of a lean-to or lower wing followed with it; a parapet; a flat roof's top), measured with the window's outlines slid onto the roofs it sees, a few buildings together with those standing within 50 m of them (the page names them from the map's building cells) | `wcs-surface-terrain` | area: one window of the survey per 600 m around the buildings asked about | every building asked about | 2 windows | built |
| `shared-api`: the shared API's building facts (OpenStreetMap tags, heritage registers, building registers: energy certificates, Colouring Britain) | `shared-building-facts` | ids, 200 a request; OpenStreetMap building keys only (`osm:w1`, `osm:way/1`) | 200 buildings | 2 | built |
| Zagreb's building claims | – | ids | – | – | open, step F |
| Static tiles on the bucket (precomputed heights) | – | area: fixed tiles | a tile | 6 | open |

The `record` reader states only what a source states: a map cell's entry (`height_m`, `floors`) or a
provider's own feature (`measured_height_m`, `levels`), never a height a provider worked out from
storeys.

## Asking

`BuildingFactSources.withFacts(records, { keyOf })` is the question code asks: building records (map
features or flat entries) come back in the same order, each stating its height and storeys **as
resolved under the city's list and nothing else**, in the properties every reader of existing
buildings already reads (`height_m`, `floors`). A value from another source takes the place of the
record's own (a height with `height_source: 'measured'`, and `height_survey` where a survey measured
it). A value no listed source supplies is cleared, so a calculation never reads a height the city's
list left out. A height a source could have stated but did not answer for says so on the record:
`height_unanswered` lists those sources' names, whether the record then has no height or the next
source's in its place. A record the answers leave as it was is returned as it is.
`get(buildings, fields)` gives the answers themselves.

- **Each field on its own.** A slow source of build dates never delays a height or its next source.
- **Lazy by field.** Only sources that list an asked field are asked.
- **Lazy by order.** A source is asked only about the buildings no better source answered.
- **Batched.** Each source gets one read for all the buildings of a question, split only by its
  reader's `max`. An area reader gets every building at once and reads as few windows or tiles as
  hold them.
- **Parallel.** Sources of different fields are asked side by side; one source's reads run up to
  its `concurrency`, whoever asked.
- **Never blocking the map.** Outlines draw from their cells as before. A question waits only for
  the sources it needs. A read that outlasts its reader's `timeoutMs` is told to stop and counts as
  not answered.

## Cache

- What a source answered about a building is kept for the session, per source and building: its
  values, and "nothing" with the reason. It is never asked again. Changing the order of a list asks
  nothing: the list is a reading of what the sources already said.
- A read under way is shared: a second question about the same building waits for it.
- A source that did not answer is not remembered as "nothing". The whole source is left alone for
  30 seconds, or as long as its reader asks (a height survey: two minutes). A refusal for asking too
  often must not be met by asking more: questions in that time find the source unavailable at once,
  reads already waiting for their turn are not made, and the next question after it asks again.
- A process that lives for weeks (our Node backend) bounds what it keeps per source: past the bound
  the buildings asked about longest ago are let go and asked about again. It keeps one session per
  process, so a source's pause holds from one tool call to the next.
- Nothing is stored between sessions. A published design that rests on a fact carries the value
  itself (a Growth design's `existingHeight`), so a record never changes because a source did.
- `forget(keys)` drops what was said of some buildings, for "Check again" after an edit at the
  source. A read begun before it answers nothing after it.

## Where the union happens

The city's list is resolved in the app: the browser, and our Node backend and scripts through the
same module. The shared API is one source in that list, and the home of everything that needs a
server: keyed reads, database joins, registers, Zagreb's ranked claims. Public sources a browser can
read, and sources a person adds, are read directly, so a city of public sources works without our
server. This replaces the earlier arrangement in which the shared API was to combine every source
(user decision, 2026-12-06): what holds from it is that code never knows how a city stores facts,
and a city whose list is one server source is that arrangement.

## Steps

| Step | What | State |
|---|---|---|
| A | The store (fields, rows, session cache, batching, order), the `building-source` and height survey readers, the default list, `withFacts` | built: `js/buildings/building-fact-store.js`, `building-fact-sources.js` |
| A2 | Callers of the height survey client by name read through `withFacts`: Growth, Block's "Based on existing buildings", the Permitted check, Effects on neighbours. Plan stats, Compare plans, an agreement's Money tab and the square critic, which read source heights only, read existing buildings through it too | built |
| A3 | Plan stats and the Money tab say when a source of heights did not answer, instead of "states no height": the profit is not known for that reason, or the buildings stand at what their own source states. The Money tab offers Measure again | built: `plan-decision.js` `heightGaps` |
| A5 | The browser takes outlines to a British survey's grid by the official OSTN15 grid, as our Node backend does (`planning/restrictions.js` `projectorFor`). Today it uses the survey's own 7-parameter definition, which puts them 1.5 to 2 m east of their roofs across London; sliding the outlines absorbs that to the whole metre, for one building too since it is measured with its neighbours | open |
| A4 | A survey that fails at once (a refusal the browser cannot read as one) is asked again once, not five times: 24 requests in 15 seconds keep a refusal for asking too often alive | open |
| A6 | A height survey tells gable ends from eaves: a pitched roof's walls end at the cells of its edge it rises inward from, taken level by level from the highest down, so a gable end, a lean-to's eaves and a wall at a back wing's top say nothing of them | built: `height-survey.js` `roofShapes` |
| A7 | A height survey reads a roof on sloping ground over one ground level a building. Today each cell's height is taken above the ground under that cell, so a slope under a roof tilts it: the two eaves of a hillside terrace stand at different heights, and the roof can seem to rise more than a roof does and is then not read (Brighton Hanover, 2026-12: eaves read for 404 of 451 outlines, for 439 over one level, the spread of two-storey eaves 1.1 m in place of 1.4). Which ground a hillside building's height and eaves count from is not decided | open |
| A8 | A height survey states where a roof's edge stands, not what the cells a metre inside it read. A cell holds the mean height over it, so the cells that read as the roof does lie wholly on it; by each the edge stands half a cell and the covered part of the next cell further down the roof's fall. Read so where a level's cells agree, and the roof's rise counted from there, so hipped, narrow and shallow roofs over eaves are no longer read by their whole edge. Checked against the existing elevations of nineteen houses' planning applications in York and Eastleigh | built: `height-survey.js` `edgeBy` |
| A9 | Where a level's cells do not put the roof's edge at one height (three in ten pitched roofs in the eight sample areas: terraces with back additions, hillsides), its eaves stay the level's middle less half a cell, which stood 0.3 m above the drawings on two-storey houses. No drawing of such a house was read: the registers of Harrow, Wandsworth and Islington, where the terraces are, refuse requests from outside the United Kingdom | open |
| B | The shared API's building facts as a source (`shared-api`, last in the default list): the building card, the agreement editor's street code and eligibility checks, the agents' (`mcp-ground.js`) and the area estimate ask `contracts(buildings)`, which gives each building in the contract's form (`building-facts.js` `contractOf`) as the city's list resolves every field; `building-facts.js` keeps the API's transport and the card's wording. A question for only the height and storeys of a building whose OpenStreetMap entry is in hand asks the API nothing. A field one upstream could not read (`register-unavailable`) is asked again alone. Still open: the endpoint's own `fields` parameter (the store passes the asked fields, the API answers all of them), and vote evidence keeping the deciding values with their sources beside the verdict | built, two parts open |
| C | Display: a map cell's buildings are asked ahead as the cell lands; the 3D view, X-ray and the card's height read the store. A pending answer carries the best value already in hand, so a building draws at its own source's height and grows to a better one as it lands. The Built layer's Heights choice and the height survey client go. Estimated display heights (a 3D record's `height_source`) are decided here: a row's `basis` is known, and a question that must leave estimates out says so when the winner is chosen | open |
| D1 | `ugt_compare` through the same module and list (`planning/restrictions.js` `existingWithFacts`): the removed buildings' heights as Plan stats reads them, `removedHeights` and a `height-source-unanswered` measurement error when a source did not answer. One bounded session per process, so a source's pause holds across calls | built |
| D2 | The rest of our Node backend through the same module and list: parcel context and Growth drafting (they call the survey directly today, in the default list's order, under building ids without their source), thumbnails, the area estimate's heights (its facts and build dates go through `contracts`). Pacing a survey for one shared address and honouring a service's `Retry-After` | open |
| E | Computations that read 3D records' heights only: the 3D value panel (`gain.js`), parcel measurements and design stats; the street code's tallest neighbour | open |
| F | Zagreb: the GDI record's eave and survey year as facts; the building claims as a source | open |
