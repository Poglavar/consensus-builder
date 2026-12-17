<!-- The Gredelj urban revitalization study (3LHD and partners, 2018–2020) restated as Consensus Builder designs with one agreement, its masses read off two renders of the study's 3D model. -->

# Gredelj – studija urbane revitalizacije (3LHD)

A restatement of a **published study**, not an adopted plan: *Urban revitalization of the former Gredelj factory zone* by Studio 3LHD, de Architekten Cie. and partners (PwC, Colliers International, M&S Partners, Institut IGH, HDC) for the City of Zagreb and the EBRD. The 3LHD project page dates the work 2018–2019 (site 543,000 m²); Archello describes a development study for the City (2018) and a *Study on Integrated Access to Donji Grad neighbourhood and Gredelj zone* for the EBRD (2020). The City's 2021 programme for the Gredelj urban project names the consortium's 2020 study and its chosen option 2, *Zeleni potez Paromlin–Gredelj*: a green pedestrian axis from Paromlin to the bus station with mixed uses north and south of it, the railway raised on arches with streets passing under it, the protected Gredelj halls kept and Paromlin becoming the city library.

No drawings, site plan or areas of the scheme are published. The designs are read off two renders of the study's 3D model, so every footprint and height is a measurement with the error stated below.

## Sources

| Source | Used for |
|---|---|
| [Archello: Urban revitalization of the Gredelj Zone](https://archello.com/project/urban-revitalization-of-the-gredelj-zone), images published 29 April 2021 | the two model views (below); text: dates, 45 ha, the 2018 and 2020 studies |
| [3LHD: Urban revitalization of the former Gredelj factory zone](https://3lhd.com/en/project/the-study-of-the-urban-revitalization-of-the-gredelj-zone/) | project number 279, 2018–2019, site area, authors, client |
| GDI 3D buildings and the cadastre (`public.parcel`, source `oss-wfs`) in the local `geodata` database | camera calibration, retained buildings, the site's parcels |

The two renders, fetched and hash-checked by `extract/extract.sh` (not committed):

- `top.jpg`, 2400 × 1350: the model from above the main station looking east (`…archello.1619700104.0445.jpg`). Primary view: footprints.
- `sw.jpg`, 1600 × 900: the model from the south-west with the new streets in red (`…archello.1619700103.5729.jpg`). Second view: heights.

The model draws new buildings with dark grey walls and pale-green or mauve roofs, the buildings it keeps with white roofs and blue-grey walls, and the surrounding city in black linework.

## Reading the renders

Everything is in EPSG:3765 (HTRS96/TM) with heights above sea level; the scripts are in `extract/`, inputs and intermediate files in `extract/cache/` (gitignored).

1. **Cameras.** Each render is a pinhole camera (one focal length, centred, no distortion). `calib.py` fits it to hand-picked control points on surveyed GDI roofs (`pts-top.json`, `pts-sw.json`: the Art Pavilion, Lisinski, the 97 m Strojarska tower) and then to the outlines of every GDI roof around the site. The committed `camera-top.json` and `camera-sw.json` put the control points within 0–2 px (top) and under 5 px (south-west) and overlay the Donji grad blocks, Lisinski and Paromlin to 2–4 m.
2. **Roofs.** `roofs.py` takes the flat roof-coloured faces between the drawing's outlines; `walls_filter.py` drops sunlit south walls, which share the mauve roof colour but show two plumb edges.
3. **Heights.** A roof seen in one render lies on that camera's ray; its height decides where it appears in the other. `sweep.py` makes each roof a flat-roofed box, renders all boxes with a depth buffer into both views and chooses each box's height so its roof lands on matching roof colour and its walls not on ground or roofs. It runs from each render's roofs in turn; where both find a building, their heights agree to a median of 1 m (21 of 31 within 4 m). `merge_sets.py`, `regularize.py` (minimum-area rectangles turned onto the site's two grid directions, 2.5° and 21.5°; ground-level pieces and duplicates removed) and `fill_missed.py` (roofs only the top view sees take their three nearest neighbours' median height) give the masses.
4. **Retained buildings.** `kept.py` and `kept2.py` project each GDI building into both renders at its surveyed height and onto the ground; one drawn white in either counts as retained (`data/retained.json`). The Gredelj halls need the looser of the two tests because their sawtooth roofs are half shade.
5. **Open ground.** `ground_cover.py` projects both renders onto the ground and keeps lawn and tree green and paving only where both agree, which removes buildings (they lean differently in each view). `site.py` takes the current parcels the renders cover with new buildings or green, and the parcels those enclose (the factory's parcels hold others in holes), leaves out new footprints and retained buildings with a 2 m margin, and splits the rest into parks (green) and paved squares.
6. `export.py` writes `data/`.

**Accuracy.** Footprints from the top view are within about 3 m where the roof is fully visible. Heights are within a storey or two for most buildings; a 5 m height error moves a footprint about 7.5 m along the top camera's view, which the second view constrains. Roofs hidden by trees or taller buildings in one view are partly lost or taken from neighbours (`heightSource: neighbours`). Storeys are height / 3.3 m.

## Designs and agreement

`gredelj-designs.mjs` builds the designs from the committed data only:

- **Buildings**: one freeform design (`goal: 'single'`) per building, its footprint its own land, so each forms its own parcel when applied. Masses are cut so a lower one never stands under a taller one or on a retained building; a mass the cut splits becomes one building per piece. Many stand outside the site's parcels (along Branimirova, on the railway land), taking only their footprints there.
- **Parks and squares**: one structure design each (`goal: 'park'` or `'square'`), cut to the ground no building or earlier space took. They take the cleared ground, so the factory sheds the study removes are razed while the retained halls stand.

Not restated: the raised railway and its arches, the streets that pass under it (the red lines of the south-west view), the underground bus terminal, the reuse of Paromlin as the library, and the study's uses and floor areas, which the renders do not show.

```sh
restatements/gredelj-3lhd/extract/extract.sh                         # renders and context → data/ (about ten minutes)
node restatements/gredelj-3lhd/build-and-upload.mjs --dry-run
node restatements/gredelj-3lhd/build-and-upload.mjs --designs --api <api> [--origin <app>] --apply
node restatements/gredelj-3lhd/build-and-upload.mjs --capture --app <app> --api <api>
node restatements/gredelj-3lhd/build-and-upload.mjs --agreement --api <api> [--origin <app>] [--app <app>] --apply
```

`extract.sh` ends with `cache/check-top.png` and `cache/check-sw.png`, the masses rendered back into both views, for review.
