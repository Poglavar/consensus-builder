# Merges boxes fitted from the top render's roofs with boxes fitted from the SW render's roofs: pairs that
# overlap in plan are reported (height agreement) and kept once; unpaired boxes from either set are added.
import json, sys, numpy as np
import cv2
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2])); out = sys.argv[3]
for x in a: x['src'] = 'top'
for x in b: x['src'] = 'sw'
def iou(p, q):   # rasterised at 0.5 m
    p = np.array(p); q = np.array(q); lo = np.minimum(p.min(0), q.min(0)); hi = np.maximum(p.max(0), q.max(0))
    if (np.maximum(p.min(0), q.min(0)) > np.minimum(p.max(0), q.max(0))).any(): return 0.0
    W, H = (np.ceil((hi - lo) / 0.5) + 2).astype(int)
    m1 = np.zeros((H, W), np.uint8); m2 = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m1, [np.round((p - lo) / 0.5).astype(np.int32)], 1); cv2.fillPoly(m2, [np.round((q - lo) / 0.5).astype(np.int32)], 1)
    u = (m1 | m2).sum(); return float((m1 & m2).sum() / u) if u else 0.0
pairs = []; used_b = set()
for x in a:
    best = None
    for j, y in enumerate(b):
        v = iou(x['footprint'], y['footprint'])
        if v > 0 and (best is None or v > best[0]): best = (v, j)
    if best and best[0] > 0.25:
        pairs.append((x, b[best[1]], best[0])); used_b.add(best[1])
dz = np.array([p[0]['z'] - p[1]['z'] for p in pairs])
print('pairs', len(pairs), 'median |dz|', np.median(np.abs(dz)) if len(dz) else None, 'within 4 m', int((np.abs(dz) < 4).sum()))
for x, y, iou in pairs:
    if abs(x['z'] - y['z']) >= 4: print('  disagree top', x['id'], x['z'], 'sw', y['id'], y['z'], 'iou', round(iou, 2))
merged = []
for x, y, iou in pairs:
    keep = x if abs(x['z'] - y['z']) < 4 else x
    keep = dict(keep); keep['z_other'] = y['z']; keep['pair'] = [x['id'], y['id']]; merged.append(keep)
paired_a = {id(p[0]) for p in pairs}
merged += [x for x in a if id(x) not in paired_a]
merged += [y for j, y in enumerate(b) if j not in used_b]
json.dump(merged, open(out, 'w'))
print('merged', len(merged), '(top only', len(a) - len(pairs), ', sw only', len(b) - len(used_b), ')')
