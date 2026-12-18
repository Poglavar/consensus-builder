# Writes the restatement's committed data from the extraction results in cache/: data/buildings.geojson (fitted
# masses), data/open-space.geojson (parks and squares), data/retained.json and data/site-parcels.json, all EPSG:3765.
import json, sys, numpy as np
C = 'cache'; OUT = '../data'
boxes = json.load(open(f'{C}/boxes-all.json'))
# No mass in either render rises above the tallest towers (about 90 m); a fit beyond 100 m is a mismatch.
boxes = [b for b in boxes if b['z'] <= 100]
def zone(c):
    x, y = c
    if y > 5074000: return 'uz Branimirovu'
    if x > 460330: return 'uz Autobusni kolodvor'
    return 'sjeverno od zelenog poteza' if y >= 5073800 else 'južno od zelenog poteza'
ZONES = ['uz Branimirovu', 'sjeverno od zelenog poteza', 'južno od zelenog poteza', 'uz Autobusni kolodvor']
feats = []
for b in boxes:
    ring = [[round(x, 2), round(y, 2)] for x, y in b['footprint']]; c = np.mean(ring, 0)
    seen = 'both' if 'pair' in b else b['src']
    feats.append({'type': 'Feature', 'properties': {'zone': zone(c), 'heightM': int(round(b['z'])), 'storeys': max(1, int(round(b['z'] / 3.3))),
                  'roof': b['kind'], 'heightSource': b.get('height_source', 'two-view'), 'seenIn': seen},
                  'geometry': {'type': 'Polygon', 'coordinates': [ring + [ring[0]]]}, '_c': c})
feats.sort(key=lambda f: (ZONES.index(f['properties']['zone']), round(f['_c'][0], 1), round(f['_c'][1], 1)))
for i, f in enumerate(feats):
    f['properties'] = {'key': f'z{i + 1:03d}', **f['properties']}; del f['_c']
crs = {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:EPSG::3765'}}
json.dump({'type': 'FeatureCollection', 'crs': crs, 'features': feats}, open(f'{OUT}/buildings.geojson', 'w'), indent=1)
site = json.load(open(f'{C}/site.json'))
space = []
for kind, items, prefix in (('park', site['parks'], 'park'), ('square', site['squares'], 'trg')):
    items = sorted(items, key=lambda p: (-p['area']))
    for i, p in enumerate(items):
        space.append({'type': 'Feature', 'properties': {'key': f'{prefix}{i + 1:02d}', 'kind': kind, 'areaM2': p['area']},
                      'geometry': {'type': 'Polygon', 'coordinates': p['rings']}})
json.dump({'type': 'FeatureCollection', 'crs': crs, 'features': space}, open(f'{OUT}/open-space.geojson', 'w'), indent=1)
kept = [k for k in json.load(open(f'{C}/kept2.json')) if k.get('score', 0) >= 0.25]
json.dump({'rule': 'GDI buildings drawn white in either render (kept.py, kept2.py: score >= 0.25)',
           'buildings': [{'objectId': k['id'], 'areaM2': k['area'], 'heightM': round(k['h'], 1) if k['h'] else None,
                          'footprint': [[round(x, 2), round(y, 2)] for x, y in k['ring']]} for k in sorted(kept, key=lambda k: k['id'])]},
          open(f'{OUT}/retained.json', 'w'), indent=1)
json.dump({'rule': 'current parcels (oss-wfs, local public.parcel) the renders cover with new buildings (>4 %) or green (>35 %), compact, under 14 ha (site.py)',
           'parcels': sorted(site['parcels'], key=lambda p: p['id'])}, open(f'{OUT}/site-parcels.json', 'w'), indent=1)
print(len(feats), 'buildings,', len(space), 'open spaces,', len(kept), 'retained,', len(site['parcels']), 'site parcels')
