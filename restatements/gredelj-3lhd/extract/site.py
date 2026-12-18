# Chooses the redevelopment parcels (render shows new buildings, parks or squares on them; not streets or the
# railway) and splits their open ground into park (green in both renders) and square (the rest), leaving out new
# footprints and retained buildings; parcels the chosen ones enclose join the site. Writes parcel ids and EPSG:3765 polygons.
import json, sys, numpy as np, cv2
d = np.load(sys.argv[1]); G = d['G'] > 0; x0 = float(d['x0']); y1 = float(d['y1']); res = float(d['res'])
parcels = json.load(open(sys.argv[2]))['features']; boxes = json.load(open(sys.argv[3])); kept = [k for k in json.load(open(sys.argv[4])) if k.get('score', 0) >= 0.25]   # white in either render or test
out = sys.argv[5]
H, W = G.shape
px = lambda ring: np.round(np.c_[(np.array(ring)[:, 0] - x0) / res, (y1 - np.array(ring)[:, 1]) / res]).astype(np.int32)
def mask_of(rings):
    m = np.zeros((H, W), np.uint8)
    for r in rings: cv2.fillPoly(m, [px(r)], 1)
    return m > 0
NEW = mask_of([b['footprint'] for b in boxes]); KEPT = mask_of([k['ring'] for k in kept])
def rings_of(g): return [p[0] for p in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']])]
chosen = []; SITE = np.zeros((H, W), bool)
for f in parcels:
    rs = rings_of(f['geometry']); m = mask_of(rs); a = m.sum() * res * res
    if a < 200 or a > 140000: continue
    r = np.array(rs[0]); per = np.sum(np.linalg.norm(np.diff(np.r_[r, r[:1]], axis=0), axis=1))
    compact = 4 * np.pi * a / per ** 2
    new = (m & NEW).sum() / m.sum(); green = (m & G).sum() / m.sum()
    if (new > 0.04 or green > 0.35) and compact > 0.12:
        chosen.append({'id': f['properties']['id'], 'broj': f['properties'].get('broj'), 'ko': f['properties'].get('ko'), 'area': round(a), 'new': round(new, 2), 'green': round(green, 2)})
        SITE |= m
# Parcels the chosen ones enclose (the factory's own parcels hold others in holes) are site too: the outer rings
# above already put their ground in SITE, so its open space covers them.
ids = {c['id'] for c in chosen}
for f in parcels:
    if f['properties']['id'] in ids: continue
    m = mask_of(rings_of(f['geometry']))
    if m.sum() and (m & SITE).sum() / m.sum() > 0.9:
        chosen.append({'id': f['properties']['id'], 'broj': f['properties'].get('broj'), 'ko': f['properties'].get('ko'), 'area': round(m.sum() * res * res), 'enclosed': True})
grow = lambda m, r: cv2.dilate(m.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))) > 0
OPEN = SITE & ~grow(NEW, 2) & ~grow(KEPT, 2)
k = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
GG = cv2.morphologyEx(cv2.morphologyEx(G.astype(np.uint8), cv2.MORPH_CLOSE, k(14)), cv2.MORPH_OPEN, k(8)) > 0
PARK = OPEN & GG; SQUARE = OPEN & ~GG
def polys(m, min_m2):
    m = cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_OPEN, k(3))
    cs, hier = cv2.findContours(m, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE); outp = []
    if hier is None: return outp
    for i, c in enumerate(cs):
        if hier[0][i][3] != -1: continue
        if cv2.contourArea(c) * res * res < min_m2: continue
        rings = [c]; j = hier[0][i][2]
        while j != -1:
            if cv2.contourArea(cs[j]) * res * res >= 20: rings.append(cs[j])
            j = hier[0][j][0]
        geo = []
        for rc in rings:
            a = cv2.approxPolyDP(rc, 2.0, True).reshape(-1, 2).astype(float)
            if len(a) < 3: continue
            ring = np.c_[x0 + a[:, 0] * res, y1 - a[:, 1] * res].round(2).tolist(); geo.append(ring + [ring[0]])
        outp.append({'rings': geo, 'area': round(cv2.contourArea(c) * res * res)})
    return outp
P = polys(PARK, 600); S = polys(SQUARE, 400)
json.dump({'parcels': chosen, 'parks': P, 'squares': S}, open(out, 'w'))
print(len(chosen), 'parcels', round(SITE.sum() * res * res / 1e4, 1), 'ha;', len(P), 'parks', sum(p['area'] for p in P), 'm2;', len(S), 'squares', sum(s['area'] for s in S), 'm2')
o = np.full((H, W, 3), 255, np.uint8); o[SITE] = (235, 235, 235); o[PARK] = (110, 200, 110); o[SQUARE] = (170, 205, 235); o[NEW] = (60, 60, 220); o[KEPT] = (150, 150, 150)
cv2.imwrite(sys.argv[6], o)
