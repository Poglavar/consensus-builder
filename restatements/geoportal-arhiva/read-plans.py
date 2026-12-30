"""Turns the readings of archived plan sheets (readings/<plan>.json) into clean footprints
(data/<plan>.geojson, EPSG:3765). See README.md.

  python3 -I read-plans.py [--plan <key>] [--overlay]

Needs numpy, opencv-python-headless, pillow and shapely. The sheet is fetched from the City Geoportal once
and kept in data/sheets/ (gitignored); --overlay draws the result on it (data/sheets/<plan>-overlay.png)."""

import argparse
import json
import os
import statistics
import sys

import cv2
import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "lib"))
import geoportal  # noqa: E402
import sheet_fit as fit  # noqa: E402

SHEETS = os.path.join(HERE, "data", "sheets")


def snapped(rings, tolerance):
    """Walls of different buildings drawn on one line, put on one line: positions closer than the tolerance share their mean."""
    result = [list(ring) for ring in rings]
    for axis in (0, 1):
        values = sorted({corner[axis] for ring in rings for corner in ring})
        groups = []
        for value in values:
            if groups and value - groups[-1][0] <= tolerance:
                groups[-1].append(value)
            else:
                groups.append([value])
        mean = {value: sum(group) / len(group) for group in groups for value in group}
        result = [[tuple(mean[c] if i == axis else c for i, c in enumerate(corner)) for corner in ring] for ring in result]
    return result


def with_shared_corners(rings, tolerance=0.012):
    """Where a corner of one outline lies on a wall of another, that wall takes the corner as its own, so
    that neighbours drawn wall to wall touch exactly instead of overlapping by a rounding sliver. The
    tolerance (m) is that of centimetre rounding: a corner merely near a wall must not bend it."""
    corners = sorted({tuple(point) for ring in rings for point in ring})

    def on_wall(a, b):
        length2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
        hits = []
        for c in corners:
            t = ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / length2
            off = abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / length2 ** 0.5
            if off <= tolerance and tolerance < t * length2 ** 0.5 < length2 ** 0.5 - tolerance:
                hits.append((t, list(c)))
        return [c for _, c in sorted(hits)]

    return [[p for a, b in zip(ring, ring[1:]) for p in [a, *on_wall(a, b)]] + [ring[-1]] for ring in rings]


def footprints(reading, sheet):
    """{key: {rings in pixels: outer, court}, strength} for every read building."""
    regular = [b for b in reading["buildings"] if not b.get("asRead")]
    straight = [b["outline"] for b in regular if not b.get("turnDeg")]
    angle = fit.grid_angle(sheet, straight, reading["angleGuess"], reading["mode"])
    rings, strengths = [], {}
    for building in regular:
        own = angle + building.get("turnDeg", 0)
        for part in ("outline", "court"):
            if part in building:
                corners, strength = fit.fit_ring(sheet, building[part], own, reading["mode"])
                rings.append([building, part, own, corners])
                strengths.setdefault(building["key"], []).extend(strength)
    # One size per building type, each building keeping its own centre.
    for kind in {b["type"] for b in regular if b.get("type")}:
        same = [ring for ring in rings if ring[0].get("type") == kind]
        spans = [[max(c[axis] for c in ring[3]) - min(c[axis] for c in ring[3]) for ring in same] for axis in (0, 1)]
        half = [statistics.median(span) / 2 for span in spans]
        print(f"  {kind}: {' x '.join(f'{2 * h * sheet.mpp:.1f}' for h in half)} m "
              f"(read {min(spans[0]) * sheet.mpp:.1f}-{max(spans[0]) * sheet.mpp:.1f} x {min(spans[1]) * sheet.mpp:.1f}-{max(spans[1]) * sheet.mpp:.1f})")
        for ring in same:
            cu, cv = (statistics.mean(c[axis] for c in ring[3]) for axis in (0, 1))
            ring[3] = [(cu - half[0], cv - half[1]), (cu + half[0], cv - half[1]), (cu + half[0], cv + half[1]), (cu - half[0], cv + half[1])]
    if reading.get("snapM"):
        for ring, corners in zip(rings, snapped([ring[3] for ring in rings], reading["snapM"] / sheet.mpp)):
            ring[3] = corners
    result = {}
    for building, part, own, corners in rings:
        result.setdefault(building["key"], {"angle": own, "grid": {}})["grid"][part] = corners
    for building in reading["buildings"]:
        if building.get("asRead"):
            result[building["key"]] = {"angle": angle, "grid": {"outline": [fit.to_grid(p, angle) for p in building["outline"]]}}
    return angle, result, strengths


def parts_of(building, grid, reading):
    """The building's masses in grid coordinates: [(polygon, storeys, height)]."""
    ground = Polygon(grid["outline"], [grid["court"]] if "court" in grid else [])
    if "zones" not in building:
        per_storey = building.get("storeyM", reading["storeyM"] if building["label"] else reading["lowM"])
        return [(ground, building["storeys"], building.get("heightM", building["storeys"] * per_storey))]
    u0, v0, u1, v1 = ground.bounds
    parts = []
    for zone in building["zones"]:
        a, b, c, d = zone["box"]
        piece = ground.intersection(box(u0 + a * (u1 - u0), v0 + b * (v1 - v0), u0 + c * (u1 - u0), v0 + d * (v1 - v0)))
        parts += [(p, zone["storeys"], zone["heightM"]) for p in getattr(piece, "geoms", [piece]) if p.area > 1]
    if abs(sum(p.area for p, _, _ in parts) - ground.area) > 1:
        raise SystemExit(f"{building['key']}: the zones do not cover the building once")
    return parts


def read(path, overlay):
    with open(path, encoding="utf-8") as source:
        reading = json.load(source)
    print(reading["title"], flush=True)
    wanted = reading["layer"]
    item = None
    cache = os.path.join(SHEETS, f"{reading['key']}.png")
    if not os.path.exists(cache):
        item = geoportal.layer(lambda layer: layer["path"][-len(wanted["path"]):] == wanted["path"])
    sheet = fit.Sheet(geoportal.sheet(item, reading["bbox"], reading["mpp"], cache), reading["bbox"], reading["mpp"])
    angle, prints, strengths = footprints(reading, sheet)
    print(f"  grid angle {angle}°; weakest walls: "
          + ", ".join(f"{key} {value:.0f}" for value, key in sorted((min(s), key) for key, s in strengths.items())[:5]))

    def ring(corners, turned):
        points = [[round(value, 2) for value in sheet.to_crs(fit.from_grid(corner, turned))] for corner in corners]
        return points if points[0] == points[-1] else points + [points[0]]

    features, masses = [], []
    for building in reading["buildings"]:
        own = prints[building["key"]]
        for polygon, storeys, height in parts_of(building, own["grid"], reading):
            polygon = polygon.normalize()
            rings = [ring(list(r.coords)[:-1], own["angle"]) for r in (polygon.exterior, *polygon.interiors)]
            masses.append((building["key"], Polygon(rings[0], rings[1:])))
            features.append({"type": "Feature", "properties": {"kind": "building", "key": building["key"], "name": building["name"],
                             "label": building["label"], "storeys": storeys, "heightM": height},
                             "geometry": {"type": "Polygon", "coordinates": rings}})
    for index, (key, one) in enumerate(masses):
        for other, two in masses[index + 1:]:
            if one.intersection(two).area > 0.5:
                raise SystemExit(f"{key} and {other} overlap by {one.intersection(two).area:.1f} m²")
    built = unary_union([mass for _, mass in masses])
    for space in reading["spaces"]:
        corners = ([sheet.to_crs(fit.from_grid(c, prints[space["court"]]["angle"])) for c in prints[space["court"]]["grid"]["court"]]
                   if "court" in space else [sheet.to_crs(c) for c in space["outline"]])
        ground = Polygon(corners).difference(built)
        if ground.geom_type != "Polygon":
            raise SystemExit(f"{space['key']}: buildings cut the space in pieces")
        rings = [[[round(x, 2), round(y, 2)] for x, y in r.coords] for r in (ground.exterior, *ground.interiors)]
        features.append({"type": "Feature", "properties": {"kind": space["kind"], "key": space["key"], "name": space["name"]},
                         "geometry": {"type": "Polygon", "coordinates": rings}})
    shared = iter(with_shared_corners([r for f in features for r in f["geometry"]["coordinates"]]))
    for feature in features:
        feature["geometry"]["coordinates"] = [next(shared) for _ in feature["geometry"]["coordinates"]]
    with open(os.path.join(HERE, "data", f"{reading['key']}.geojson"), "w", encoding="utf-8") as out:
        head = json.dumps({"type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "EPSG:3765"}}}, ensure_ascii=False)
        out.write(head[:-1] + ', "features": [\n' + ",\n".join(json.dumps(f, ensure_ascii=False) for f in features) + "\n]}\n")
    print(f"  {len(reading['buildings'])} buildings in {len(masses)} masses, {len(reading['spaces'])} spaces")
    if overlay:
        picture = (255 - (255 - sheet.rgb[:, :, ::-1].astype(np.float32)) * 0.55).astype(np.uint8)
        for feature in features:
            for points in feature["geometry"]["coordinates"]:
                pixels = np.array([[(x - sheet.bbox[0]) / sheet.mpp, (sheet.bbox[3] - y) / sheet.mpp] for x, y in points])
                colour = (0, 0, 230) if feature["properties"]["kind"] == "building" else (0, 140, 0)
                cv2.polylines(picture, [np.round(pixels * 16).astype(np.int32)], True, colour, 3, cv2.LINE_AA, 4)
        cv2.imwrite(os.path.join(SHEETS, f"{reading['key']}-overlay.png"), picture)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--plan")
    parser.add_argument("--overlay", action="store_true")
    options = parser.parse_args()
    for name in sorted(os.listdir(os.path.join(HERE, "readings"))):
        if options.plan in (None, name[:-5]):
            read(os.path.join(HERE, "readings", name), options.overlay)


if __name__ == "__main__":
    main()
