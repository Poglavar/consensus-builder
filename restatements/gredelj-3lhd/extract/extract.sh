#!/usr/bin/env bash
# Reads the 3LHD Gredelj model renders into building masses, retained buildings and open ground (../README.md).
# Inputs land in cache/ (gitignored); results in ../data/. Takes about ten minutes.
set -euo pipefail
cd "$(dirname "$0")"
C=cache; P="python3 -I"
log() { echo "[$(date -u +%FT%TZ)] $*"; }
mkdir -p $C
fetch() {   # url file sha256
    [ -f "$C/$2" ] || curl -sSfL "$1" -o "$C/$2"
    echo "$3  $C/$2" | shasum -a 256 -c - >/dev/null || { echo "$2: unexpected content"; exit 1; }
}
S3=https://archello.s3.eu-central-1.amazonaws.com/images/2021/04/29/3lhd-urban-revitalization-of-the-gredelj-zone-heritages-archello
fetch "$S3.1619700104.0445.jpg" top.jpg 6835a53d39f7a560aa20f78d52a5a8532db79de84240f945d4f06ce05ea13938
fetch "$S3.1619700103.5729.jpg" sw.jpg 32721b97cf0e2b206cd76d9c16ec15babd7ff5b1eada60bfe9e75713db8e1225
[ -f $C/gdi.geojson ] && [ -f $C/parcels.geojson ] || ./export-context.sh
log 'roof faces'
$P roofs.py $C/top.jpg $C/roofs-top.json $C/roofs-top.png 1000 60 2150 1250
$P walls_filter.py camera-top.json $C/roofs-top.json $C/roofs-top.json
$P roofs.py $C/sw.jpg $C/roofs-sw.json $C/roofs-sw.png 330 0 1450 800
$P walls_filter.py camera-sw.json $C/roofs-sw.json $C/roofs-sw.json
log 'heights (two views)'
$P heights.py camera-top.json camera-sw.json $C/roofs-top.json $C/sw.jpg $C/heights-top.json
echo '[]' > $C/none.json
$P sweep.py camera-top.json $C/top.jpg camera-sw.json $C/sw.jpg $C/roofs-top.json $C/heights-top.json $C/boxes-top.json
$P sweep.py camera-sw.json $C/sw.jpg camera-top.json $C/top.jpg $C/roofs-sw.json $C/none.json $C/boxes-sw.json
$P merge_sets.py $C/boxes-top.json $C/boxes-sw.json $C/boxes-merged.json
$P regularize.py $C/boxes-merged.json $C/boxes-reg.json
$P fill_missed.py camera-top.json $C/roofs-top.json $C/boxes-reg.json $C/boxes-all.json
log 'retained buildings and open ground'
$P kept.py camera-top.json $C/top.jpg camera-sw.json $C/sw.jpg $C/gdi.geojson $C/kept.json
$P rectify.py camera-top.json $C/top.jpg $C/rect-top.png 459250 5073450 460850 5074150 115.5 0.6 1000000 >/dev/null
$P rectify.py camera-sw.json $C/sw.jpg $C/rect-sw.png 459250 5073450 460850 5074150 115.5 0.6 1000000 >/dev/null
$P kept2.py $C/rect-top.png $C/rect-sw.png $C/kept.json $C/kept2.json
$P ground_cover.py camera-top.json $C/top.jpg camera-sw.json $C/sw.jpg $C/ground.png $C/ground.npz
$P site.py $C/ground.npz $C/parcels.geojson $C/boxes-all.json $C/kept2.json $C/site.json $C/site.png
$P export.py
log 'review: cache/check-top.png, cache/check-sw.png'
$P render_check.py camera-top.json camera-top.json $C/top.jpg $C/boxes-all.json $C/check-top.png
$P render_check.py camera-top.json camera-sw.json $C/sw.jpg $C/boxes-all.json $C/check-sw.png
