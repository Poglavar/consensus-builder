# Cleans fitted boxes: drops ground-level pieces and slivers, squares near-rectangular footprints to their
# minimum-area rectangle snapped to the site's dominant grid angles, and removes duplicates seen from both renders.
import json, sys, numpy as np, cv2
boxes = json.load(open(sys.argv[1])); out = sys.argv[2]
def area(p): p = np.array(p); return 0.5 * abs(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(np.roll(p[:, 0], -1), p[:, 1]))
def rect_of(p):
    (cx, cy), (w, h), ang = cv2.minAreaRect(np.array(p, np.float32)); return cx, cy, w, h, ang
B = [b for b in boxes if b['z'] >= 6 and area(b['footprint']) >= 80]
# dominant angles (mod 90) weighted by area
angs = np.array([rect_of(b['footprint'])[4] % 90 for b in B]); wts = np.array([area(b['footprint']) for b in B])
hist, edges = np.histogram(angs, bins=90, range=(0, 90), weights=wts)
hist = np.convolve(np.r_[hist[-3:], hist, hist[:3]], np.ones(5) / 5, 'same')[3:-3]
peaks = []
for i in np.argsort(-hist):
    a = edges[i] + 0.5
    if all(min(abs(a - q), 90 - abs(a - q)) > 12 for q in peaks): peaks.append(a)
    if len(peaks) == 2: break
print('grid angles', [round(p, 1) for p in peaks])
res = []
for b in B:
    p = np.array(b['footprint']); cx, cy, w, h, ang = rect_of(p)
    fill = area(p) / max(w * h, 1e-9)
    if fill >= 0.75:
        a = ang % 90; snap = min(peaks, key=lambda q: min(abs(a - q), 90 - abs(a - q)))
        d = (snap - a + 45) % 90 - 45
        if abs(d) < 8: ang += d
        r = cv2.boxPoints(((cx, cy), (w, h), ang)).tolist()
        b = dict(b, footprint=[[round(x, 2), round(y, 2)] for x, y in r], shape='rect')
    else:
        b = dict(b, shape='poly')
    b['area'] = round(area(b['footprint']), 1); res.append(b)
# duplicates: overlap > 50 % of the smaller footprint -> keep the paired / larger one
def inter(p, q):
    p = np.array(p, np.float32); q = np.array(q, np.float32)
    try: a, _ = cv2.intersectConvexConvex(cv2.convexHull(p), cv2.convexHull(q)); return a
    except cv2.error: return 0.0
res.sort(key=lambda b: (-('pair' in b), -b['area']))
kept = []
for b in res:
    dup = False
    for k in kept:
        o = inter(b['footprint'], k['footprint'])
        if o > 0.5 * min(b['area'], k['area']) and abs(b['z'] - k['z']) < 8: dup = True; break
    if not dup: kept.append(b)
for b in kept: b['levels'] = max(1, int(round(b['z'] / 3.3)))
json.dump(kept, open(out, 'w'))
print(len(boxes), '->', len(B), 'real ->', len(kept), 'after duplicates;', sum(b['shape'] == 'rect' for b in kept), 'squared')
