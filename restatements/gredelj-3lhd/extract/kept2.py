# Retained buildings, second test: on both renders rectified to the ground, a retained building's own footprint
# shows its white roof or pale blue-grey walls; a removed one's shows park, paving or new grey buildings.
import json, sys, numpy as np, cv2
x0, y1, res = 459250, 5074150, 0.6
ims = [cv2.imread(p)[:, :, ::-1].astype(int) for p in sys.argv[1:3]]
K = json.load(open(sys.argv[3])); out = sys.argv[4]
for k in K:
    r = np.array(k['ring']); p = np.round(np.c_[(r[:, 0] - x0) / res, (y1 - r[:, 1]) / res]).astype(np.int32)
    fr = []
    for im in ims:
        m = np.zeros(im.shape[:2], np.uint8); cv2.fillPoly(m, [p], 1); m = cv2.erode(m, np.ones((5, 5), np.uint8))
        px = im[m > 0]
        if len(px) < 20: fr.append(None); continue
        white = (px.min(1) > 236) & (px.max(1) - px.min(1) < 10)
        bluegrey = (np.abs(px - [226, 228, 231]).max(1) < 12) | ((px[:, 2] > px[:, 0] + 4) & (px.min(1) > 150) & (px.max(1) - px.min(1) < 30))
        fr.append(round(float((white | bluegrey).mean()), 2))
    s = [v for v in fr if v is not None]
    k['ground_white'] = fr
    k['kept'] = bool(s) and min(s) >= 0.45
    # The halls' sawtooth roofs are half shade, so neither test alone finds them: a building counts as
    # retained (export.py, site.py) when either test sees at least a quarter of it white in either render.
    both = [v for v in k['white'] + fr if v is not None]
    k['score'] = max(both) if both else 0.0
json.dump(K, open(out, 'w'))
kk = [k for k in K if k['kept']]
print(len(kk), 'retained:', ', '.join(f"{k['id']}({k['area']})" for k in sorted(kk, key=lambda k: -k['area'])))
