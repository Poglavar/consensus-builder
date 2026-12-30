"""The City of Zagreb Geoportal's public API (https://geoportal.zagreb.hr/Karta/): its catalogue, and a
plan sheet as one stitched image. A layer is served only with the hash and service id its catalogue item
carries, so a sheet is always looked up in the catalogue first."""

import io
import json
import math
import os
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

API = "https://geoportal.zagreb.hr/Karta/api/v1"
THEMES = ("glavni-preglednik", "planiranje-razvoj")
TILE_PX = 2000
PNG = b"\x89PNG"


def get(url, attempts=4):
    for attempt in range(attempts):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (restatement extractor)"})
            with urllib.request.urlopen(request, timeout=90) as response:
                return response.read()
        except OSError:
            if attempt == attempts - 1:
                raise
            time.sleep(2 ** attempt)


def catalogue_layers(theme):
    """Every layer of one theme: {id, path, layers, layerHash, serviceId}."""
    body = get(f"{API}/catalog/{theme}")
    if body.lstrip()[:1] not in (b"{", b"["):
        raise SystemExit(f"{API}/catalog/{theme}: not JSON (the Geoportal answers unknown addresses with its landing page)")
    found = []

    def walk(node, path):
        if isinstance(node, list):
            for item in node:
                walk(item, path)
        elif isinstance(node, dict):
            label = (node.get("label") or {})
            here = path + [label.get("hr", "")] if isinstance(label, dict) and label else path
            extension = node.get("extensionData") or {}
            layers = (extension.get("params") or {}).get("layers")
            if layers and extension.get("layerHash"):
                found.append({"id": str(node.get("id")), "path": here, "layers": str(layers),
                              "layerHash": extension["layerHash"], "serviceId": str(extension.get("serviceId"))})
            for value in node.values():
                if isinstance(value, (list, dict)):
                    walk(value, here)

    walk(json.loads(body), [])
    return found


def layer(match):
    """The one catalogue layer that `match` accepts, looked for in every theme."""
    for theme in THEMES:
        found = {item["id"]: item for item in catalogue_layers(theme) if match(item)}
        if len(found) == 1:
            return next(iter(found.values()))
        if found:
            raise SystemExit(f"expected one layer in {theme}, found {[item['path'] for item in found.values()]}")
    raise SystemExit("no such layer in the Geoportal catalogue")


def sheet(item, bbox, mpp, cache):
    """The layer over an EPSG:3765 bbox at `mpp` metres a pixel, as an RGB image on white (cached as PNG)."""
    if os.path.exists(cache):
        return Image.open(cache).convert("RGB")
    x0, _, _, y1 = bbox
    width, height = math.ceil((bbox[2] - x0) / mpp), math.ceil((y1 - bbox[1]) / mpp)
    canvas = Image.new("RGB", (width, height), "white")

    def tile(corner):
        tx, ty = corner
        w, h = min(TILE_PX, width - tx), min(TILE_PX, height - ty)
        box = (x0 + tx * mpp, y1 - (ty + h) * mpp, x0 + (tx + w) * mpp, y1 - ty * mpp)
        query = urllib.parse.urlencode({
            "SERVICE": "WMS", "VERSION": "1.1.1", "REQUEST": "GetMap", "LAYERS": item["layers"], "STYLES": "",
            "SRS": "EPSG:3765", "BBOX": ",".join(f"{value:.3f}" for value in box), "WIDTH": w, "HEIGHT": h,
            "FORMAT": "image/png", "layerHash": item["layerHash"], "serviceId": item["serviceId"]})
        body = get(f"{API}/gis/wms?{query}")
        if not body.startswith(PNG):
            raise SystemExit(f"{item['path'][-1]}: tile {corner} is not a PNG: {body[:200]!r}")
        return corner, Image.open(io.BytesIO(body)).convert("RGBA")

    corners = [(tx, ty) for ty in range(0, height, TILE_PX) for tx in range(0, width, TILE_PX)]
    with ThreadPoolExecutor(3) as pool:
        for corner, image in pool.map(tile, corners):
            canvas.paste(image, corner, mask=image.getchannel("A"))
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    canvas.save(cache + ".part", "PNG")
    os.replace(cache + ".part", cache)
    return canvas
