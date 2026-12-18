# Finds the existing buildings the study keeps: GDI buildings whose roofs, projected into the calibrated renders
# at their surveyed height, land on the white roofs the model draws for retained buildings.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, project
views = [(cam(c), cv2.imread(i)) for c, i in [(sys.argv[1], sys.argv[2]), (sys.argv[3], sys.argv[4])]]
gdi = json.load(open(sys.argv[5])); out = sys.argv[6]
X0, Y0, X1, Y1 = 459500, 5073540, 460700, 5074100
res = []
for f in gdi['features']:
    pr = f['properties']; g = f['geometry']
    polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
    ring = np.array(max(polys, key=lambda p: len(p[0]))[0], float)[:, :2]
    c = ring.mean(0)
    if not (X0 < c[0] < X1 and Y0 < c[1] < Y1): continue
    a = 0.5 * abs(np.dot(ring[:, 0], np.roll(ring[:, 1], -1)) - np.dot(np.roll(ring[:, 0], -1), ring[:, 1]))
    if a < 150: continue
    zr = (pr.get('zmin') or 115.5) + (pr.get('eave') or pr.get('h') or 5)
    fr = []
    for cm, im in views:
        q = project(cm, np.c_[ring, np.full(len(ring), zr)] - cm['O'])
        m = np.zeros(im.shape[:2], np.uint8); cv2.fillPoly(m, [np.round(q).astype(np.int32)], 1)
        m = cv2.erode(m, np.ones((3, 3), np.uint8))
        px = im[m > 0].astype(int)
        if len(px) < 15: fr.append(None); continue
        white = ((px.min(1) > 232) & (px.max(1) - px.min(1) < 14)).mean()
        fr.append(round(float(white), 2))
    seen = [v for v in fr if v is not None]
    if not seen: continue
    res.append({'id': pr['id'], 'area': round(a), 'h': pr.get('h'), 'white': fr, 'kept': max(seen) >= 0.5 and min(seen) >= 0.3,
                'ring': ring.round(2).tolist()})
json.dump(res, open(out, 'w'))
k = [r for r in res if r['kept']]
print(len(res), 'existing buildings checked;', len(k), 'kept:')
for r in sorted(k, key=lambda r: -r['area']): print('  ', r['id'], r['area'], 'm2 h', r['h'], r['white'])
