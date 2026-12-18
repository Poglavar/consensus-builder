# Drops roof candidates that are really walls: faces whose outline runs largely along the image vertical
# (the direction plumb lines take in the calibrated top render).
import json, sys, numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, backproject, project
ct = cam(sys.argv[1]); roofs = json.load(open(sys.argv[2])); out = sys.argv[3]
keep = []
for r in roofs:
    P = np.array(r['poly'], float); tot = 0; vert = 0
    for a, b in zip(P, np.roll(P, -1, 0)):
        m = (a + b) / 2; X = backproject(ct, m[None], 20.0)[0]
        d = project(ct, (X - [0, 0, 10])[None])[0] - project(ct, X[None])[0]; d /= np.linalg.norm(d)
        e = b - a; L = np.linalg.norm(e)
        if L == 0: continue
        tot += L
        if abs(np.dot(e / L, d)) > 0.9993 and L > 8: vert += 1   # within 2 degrees of plumb
    r['vertical_share'] = 1.0 if vert >= 2 else 0.0   # a wall face shows two plumb edges
    keep.append(r)
json.dump(keep, open(out, 'w'))
print(sum(1 for r in keep if r['vertical_share'] > 0.3), 'look like walls of', len(keep))
