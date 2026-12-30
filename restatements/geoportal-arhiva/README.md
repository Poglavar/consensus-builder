<!-- Three superseded Zagreb plans (1964, 1986, 2006), read off the City Geoportal's archived sheets and restated as Consensus Builder designs with clean footprints. -->

# Plans from the Geoportal archive

Restatements of **published historical plans** that the City of Zagreb keeps only as sheet images. The designs show each plan as drawn, not what was built.

| Plan | Sheet | SGGZ | Designs |
|---|---|---|---|
| **DUP Zapruđe** (1964) | *Urbanističko rješenje* | 1/63, 17/65, 20/71 | 20 slabs, 8 towers, 15 public buildings, park, sports grounds |
| **PUP Središće** (1986) | *Plan detaljne namjene površina* | 1/76, 7/85, 17/85, 24/87, 19/89, 2/90 | 9 residential, 4 commercial, school and kindergarten envelopes, 3 green areas |
| **UPU Gradišćanska – Cankarova – Baruna Filipovića** (2006) | 3a *Način i uvjeti gradnje – nadzemna gradnja*, 1:1000 | 12/06 | 3 stepped blocks, 2 buildings, the 90 m tower, square, 4 green areas |

## Source

The Geoportal's viewer (`https://geoportal.zagreb.hr/Karta/`) lists them under *Prostorni planovi – arhiva*: *Urbanistički planovi uređenja – arhiva* holds the superseded UPU and DPU sheets, *PUP/DUP* the implementation plans from before 1990. Every sheet is a georeferenced image in EPSG:3765 with no vector buildings. Against the 2022 orthophoto the residential buildings of Zapruđe stand 2–4 m from their drawn places.

## From sheet to footprint

A traced scan gives jagged outlines, so nothing is traced. `readings/<plan>.json` holds each building's corners as a person reads them off the sheet, with its label. `read-plans.py` then

1. finds the plan's drawing grid, the one angle at which the read walls lie sharpest on the drawing;
2. moves every wall, as a straight line on that grid, to the drawn line within 2 m of its reading;
3. gives buildings drawn as one type (Zapruđe's slabs and towers) one size, the type's median, around their own centres;
4. splits stepped blocks at the heights their corners state;
5. makes neighbours share their corners, and refuses overlaps.

The result is `data/<plan>.geojson`, in EPSG:3765. An outline is the middle of the inked line. Zapruđe's walls are drawn 1.8 m thick, so its widths carry that uncertainty: the slabs come out 10.2–10.7 m deep.

## What the sheets do not say

- **Storey height.** Gradišćanska states heights in metres. The other two state storeys only: 3 m a storey for housing, 4 m for commercial and public buildings.
- **Zapruđe's public buildings** carry a number and no storeys, and the sheet has no key to the numbers. They are one storey of 4 m; their names (school, kindergartens, centre) are inferred from the drawing. Garages and the small buildings marked 13 are left out.
- **Središće**: P-C west is labelled P+1–2 and takes the higher. Basements, stair projections and set-back upper floors are not modelled. The school and the kindergarten are the drawn building envelopes, thin lines under hatching, kept as read.
- **Gradišćanska**: each corner height holds to the middle of the adjoining sides, and on A1's south side to the drawn line of the kindergarten. Footprints are the buildable areas. The existing building C1, which the plan keeps, is not a design.

## Commands

```sh
python3 -I restatements/geoportal-arhiva/read-plans.py [--plan <key>] [--overlay]   # sheet (cached, gitignored) → data/
node restatements/geoportal-arhiva/build-and-upload.mjs --dry-run
```

Publishing takes the shared `--designs`, `--capture` and `--agreement` steps ([restatements README](../README.md#designs-and-agreements)). No ground file has been captured yet. `--overlay` draws the footprints on the sheet for review.

To add a plan, find its sheet in the catalogue, write its readings and add its key to `PLAN_KEYS` in `archive-designs.mjs`.
