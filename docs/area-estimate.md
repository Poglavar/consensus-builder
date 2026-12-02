# Area estimate

What a rule set would add across an area if every building it allows were built: the command-line
`backend/scripts/area-estimate.mjs`, with its pure parts in `backend/area-estimate/estimate.js`.
It is not part of the app.

## Method

Every building in the area is judged; nothing is sampled.

- **Area:** a WGS84 box, or the statistical small areas whose names start with a given name
  (England's MSOAs, so "Havering" is the borough), read from the shared API.
- **Buildings and streets:** OpenStreetMap through the app's Overpass chain (Tracestrack first),
  in 0.01° cells. A building belongs to the cell its footprint's centre lies in, and to the named
  street nearest that centre within 40 m. A street is the app's
  [Street](vocabulary.md#street): the connected road ways of one name. A named footpath is no
  street, and two streets of the same name in the area are two streets, each checked on its own.
- **Facts:** the shared API's building facts for every building (OSM tags, the heritage register,
  building registers for build dates). These are the facts the building card and the agreement
  editor read.
- **Living Tradition (mansards):** each building against the building eligibility set. Eligible or
  possibly eligible buildings get the mansard storey Plan stats measures on their footprint, with
  party walls from the buildings around.
- **Strong Suburbs:** each street's buildings redrawn on their footprints at the street's storey cap
  (from the density near it) with one setback storey (a mansard). Each street is then checked with
  `StreetCode.check`, the same check the agreement editor and `ugt_draft_agreement` run. The added
  floor area is the redrawn floor area less what the building has. A building whose height the
  facts do not give is counted as unmeasured. `--assume-storeys N` also reports them at N storeys,
  as a stated assumption beside the measured figures.
  - Each building is taken at the tallest height up to the cap that fails no test: one failing only
    tests that depend on height (storeys, the setback plane, the light planes, the historic cap) is
    checked a storey lower, down to its own storeys plus the mansard; one failing at every height
    keeps its result at the cap. Its storeys are recorded with it.
  - The light planes (paras 35 and 52) read the plots around each street from the city's parcel
    source (`--parcel-source`, else its default), one 0.01° cell a read, the last few cells kept;
    streets are taken in cell order so a cell is read about once.
  - The two ceiling tests (2.5 m minimum, 3 m in the setback storey) are about what the designer
    chooses, not about the site, so the estimate takes them as met and says so.
- **Money:** `moneyOf`, the rule of Plan stats and `ugt_compare`: value, all-in cost and profit of
  the added floor area at the city's prices where each building stands. Nothing is acquired,
  because the buildings are extended.
- **Homes:** the added floor area at Plan stats' efficiency and average flat.

## Output

`summary.json` gives each rule set's counts by verdict and its tests that fail or are unknown,
building by building. It gives three tiers:

- **eligible:** every test met;
- **possible:** no test fails, some fact unknown;
- **with waivers:** as possible, or failing only tests the protected neighbours may waive (the
  light planes), so buildable if those owners agree.

Each tier has its added floor area, homes, value, cost, profit and the viable part (profit above
zero). The per-cell and per-street files keep each building's verdict and figures. A rerun resumes
from them; a street's kept check stands only for the very buildings it read, so a street that has
gained or lost a building is checked again.

## Street league

`backend/scripts/street-league.mjs --estimate <folder>` ranks a finished estimate's streets as
street vote candidates, from the estimate's own files (it asks no source anything). Its pure parts
are in `backend/area-estimate/street-league.js`.

- **Candidates:** streets of houses. A house is a mapped building of 35–300 m² whose
  OpenStreetMap tag, where the cell kept it, is a house's; a pair of semi-detached houses drawn as
  one outline counts as one. A street is listed with at least 10 houses making up at least 80% of
  its buildings. The streets left out are counted by reason.
- **Each house's standing**, from the code's own effects: clear, possible (nothing fails, a fact is
  unknown), needing a waiver (it fails only tests the protected neighbours may waive), excluded, or
  breaking the code. Floor area counts only on houses the vote could change.
- **Order:** what the added floor area is worth per changeable house (profit at the city's prices,
  as in the estimate), then homes added. Every column is in `league.csv`; nothing is weighted.
- **Unknown facts stay visible:** the houses with a known build date and height, the floor area
  that rests on the estimate's stated height assumption, and the plots on other streets whose
  owners would have to waive a light plane.
- **Neighbourhood age:** `--build-periods` takes the Valuation Office Agency's council tax stock
  by build period (CTSOP4.1) and adds the share of homes built before 1919 in the small areas the
  street's storey cap was read from. It says how likely the pre-1918 exclusion is where no source
  dates the houses; it decides no verdict.

## Cost

Each cell is one Overpass call (6 Tracestrack credits). The building facts are read 200 buildings
at a time, each read also asking Overpass. The run is serial and paced. Its time is mostly those
reads, and it is logged per cell and per street with an ETA.
