# Adds roof faces seen in the top render that got no two-view height: each takes the median height of its three
# nearest fitted buildings and is back-projected at that height; overlaps with fitted boxes are skipped.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, backproject
GROUND_ABS = 115.5
ct = cam(sys.argv[1]); roofs = json.load(open(sys.argv[2])); reg = json.load(open(sys.argv[3])); out = sys.argv[4]
used = {b['id'] for b in reg if b['src'] == 'top'} | {b['pair'][0] for b in reg if 'pair' in b}
cand = [r for r in roofs if r['kind'] != 'white' and r['solidity'] >= 0.8 and r['area'] >= 30 and r['vertical_share'] <= 0.3 and r['id'] not in used]
cent = np.array([np.mean(b['footprint'], 0) for b in reg]); zs = np.array([b['z'] for b in reg])
def area(p): p = np.array(p); return 0.5 * abs(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(np.roll(p[:, 0], -1), p[:, 1]))
def inter(p, q):
    a, _ = cv2.intersectConvexConvex(cv2.convexHull(np.array(p, np.float32)), cv2.convexHull(np.array(q, np.float32))); return a
added = []
for r in cand:
    uv = np.array(r['poly'], float); z = 20.0
    for _ in range(3):
        c = backproject(ct, uv, GROUND_ABS + z - ct['O'][2])[:, :2].mean(0) + ct['O'][:2]
        near = np.argsort(np.linalg.norm(cent - c, axis=1))[:3]; z = float(np.median(zs[near]))
    fp = (backproject(ct, uv, GROUND_ABS + z - ct['O'][2])[:, :2] + ct['O'][:2]).round(2).tolist()
    if area(fp) < 100: continue
    if any(inter(fp, b['footprint']) > 0.3 * min(area(fp), area(b['footprint'])) for b in reg + added): continue
    added.append({'id': r['id'], 'src': 'top', 'kind': r['kind'], 'z': z, 'roof_abs': GROUND_ABS + z, 'base_abs': GROUND_ABS,
                  'footprint': fp, 'height_source': 'neighbours', 'levels': max(1, int(round(z / 3.3)))})
for b in reg: b.setdefault('height_source', 'two-view')
json.dump(reg + added, open(out, 'w')); print(len(cand), 'missed,', len(added), 'added ->', len(reg) + len(added))
