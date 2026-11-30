#!/usr/bin/env python3
"""Convert the municipal WMS zoning export to the planning snapshot builder's GeoJSON."""

import argparse
import gzip
import html
import json
import re
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile


LAYER = "genplan_polygon_funczones"
KML = "{http://www.opengis.net/kml/2.2}"
ATTRIBUTE = re.compile(
    r'<span class="atr-name">(\w+)</span>:</strong>\s*<span class="atr-value">([^<]*)</span>'
)
FIELDS = ("objectid", "name", "description_ru", "description_kz", "label", "status", "kato")


def read_ring(boundary):
    packed = boundary.findtext(f"{KML}LinearRing/{KML}coordinates")
    coordinates = [list(map(float, position.split(",")[:2])) for position in (packed or "").split()]
    if not all(
        len(position) == 2 and 69.22 <= position[0] <= 69.95 and 42.06 <= position[1] <= 42.50
        for position in coordinates
    ):
        raise ValueError("Ring coordinates fall outside the municipal layer extent")
    if len(set(map(tuple, coordinates))) < 3:
        return None
    if coordinates[0] != coordinates[-1]:
        raise ValueError("Unclosed polygon ring")
    return coordinates


def read_export(filename):
    features = []
    ids = set()
    with ZipFile(filename) as archive:
        documents = [entry for entry in archive.infolist() if entry.filename.endswith(".kml")]
        if len(documents) != 1 or documents[0].file_size > 256 * 1024 * 1024:
            raise ValueError("Expected one municipal zoning KML document")
        with archive.open(documents[0]) as source:
            for _, element in ElementTree.iterparse(source, events=("end",)):
                if element.tag in {KML + "GroundOverlay", KML + "NetworkLink"}:
                    raise ValueError("Expected a polygon export without image overlays or linked regions")
                if element.tag != KML + "Placemark":
                    continue
                record_id = element.get("id", "")
                fields = dict(ATTRIBUTE.findall(element.findtext(KML + "description", "")))
                properties = {key: html.unescape(fields[key]).strip() for key in FIELDS if key in fields}
                if not re.fullmatch(rf"{LAYER}\.\d+", record_id) or record_id in ids:
                    raise ValueError(f"Invalid or duplicate municipal zoning ID {record_id}")
                if not properties.get("description_ru"):
                    raise ValueError(f"Missing zoning label for {record_id}")
                ids.add(record_id)
                polygons = []
                for polygon in element.iter(KML + "Polygon"):
                    outer = polygon.find(KML + "outerBoundaryIs")
                    if outer is None:
                        raise ValueError(f"Missing polygon outline for {record_id}")
                    outline = read_ring(outer)
                    if outline is not None:
                        holes = [read_ring(boundary) for boundary in polygon.findall(KML + "innerBoundaryIs")]
                        polygons.append([outline, *(hole for hole in holes if hole is not None)])
                if polygons:
                    features.append({
                        "type": "Feature", "id": record_id, "properties": properties,
                        "geometry": {"type": "MultiPolygon", "coordinates": polygons},
                    })
                element.clear()
    if not features:
        raise ValueError("The municipal export has no zoning polygons")
    return {"type": "FeatureCollection", "numberMatched": len(features), "features": features}, len(ids)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("kmz", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    collection, placemarks = read_export(args.kmz)
    with gzip.open(args.output, "xt", encoding="utf-8") as target:
        json.dump(collection, target, ensure_ascii=False, separators=(",", ":"))
    print(f"Converted {collection['numberMatched']} of {placemarks} placemarks with usable polygon rings")


if __name__ == "__main__":
    main()
