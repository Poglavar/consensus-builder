#!/usr/bin/env bash
# Exports the context the render reading needs from the local geodata database into extract/cache/ (gitignored):
# GDI building footprints with surveyed heights (camera calibration, retained buildings) and current cadastral
# parcels (the site). Both EPSG:3765.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
set -a; . "$here/../../../backend/.env"; set +a
mkdir -p "$here/cache"
psql "$DATABASE_URL" -Atq > "$here/cache/gdi.geojson" <<'SQL'
select json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
  'type', 'Feature',
  'properties', json_build_object('id', f.object_id, 'zmin', b.z_min, 'zmax', b.z_max, 'h', b.height_m, 'eave', b.eave_height_m),
  'geometry', ST_AsGeoJSON(ST_Multi(f.geom), 2)::json)), '[]'::json))
from public.gdi_building_footprint f join public.gdi_building b on b.object_id = f.object_id
where f.geom && ST_Transform(ST_MakeEnvelope(15.962, 45.793, 16.010, 45.813, 4326), 3765);
SQL
psql "$DATABASE_URL" -Atq > "$here/cache/parcels.geojson" <<'SQL'
select json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
  'type', 'Feature',
  'properties', json_build_object('id', p.cestica_id, 'ko', p.maticni_broj_ko, 'broj', p.broj_cestice),
  'geometry', ST_AsGeoJSON(ST_Multi(p.geom), 2)::json)), '[]'::json))
from public.parcel p
where p.current and p.geom && ST_MakeEnvelope(458800, 5073200, 461300, 5074700, 3765);
SQL
echo "[$(date -u +%FT%TZ)] wrote $(grep -o '"Feature"' "$here/cache/gdi.geojson" | wc -l | tr -d ' ') GDI buildings and $(grep -o '"Feature"' "$here/cache/parcels.geojson" | wc -l | tr -d ' ') parcels to extract/cache/"
