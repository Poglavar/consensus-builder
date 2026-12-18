# Finds candidate roof faces in the top render: flat-coloured regions bounded by the drawing's dark lines,
# kept when roof-coloured, compact and polygonal. Writes candidates JSON and a numbered overlay.
import json, sys, numpy as np, cv2
img_path, out_json, out_png = sys.argv[1:4]
x0, y0, x1, y1 = map(int, sys.argv[4:8])  # region of the development
im = cv2.imread(img_path); h, w = im.shape[:2]
roi = np.zeros((h, w), np.uint8); roi[y0:y1, x0:x1] = 1
gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
lines = (gray < 95).astype(np.uint8)
lines = cv2.dilate(lines, np.ones((2, 2), np.uint8))
# split flat regions also where colour jumps (faces of different shade touching without a line)
lab = cv2.cvtColor(cv2.GaussianBlur(im, (3, 3), 0), cv2.COLOR_BGR2LAB).astype(np.float32)
grad = sum(np.abs(cv2.Sobel(lab[:, :, c], cv2.CV_32F, 1, 0)) + np.abs(cv2.Sobel(lab[:, :, c], cv2.CV_32F, 0, 1)) for c in range(3))
edge = (lines > 0) | (grad > 60)
free = ((~edge) & (roi > 0)).astype(np.uint8)
n, labels, stats, cent = cv2.connectedComponentsWithStats(free, connectivity=4)
cands = []
rgb = im[:, :, ::-1].astype(np.float32)
for i in range(1, n):
    a = stats[i, cv2.CC_STAT_AREA]
    if a < 30 or a > 40000: continue
    mask = (labels == i)
    col = rgb[mask].mean(0); sd = rgb[mask].std(0).mean()
    r, g, b = col
    kind = None
    if sd < 12:
        if max(abs(r - 233), abs(g - 243), abs(b - 219)) < 11: kind = 'green'      # pale-green roof (lawn/trees are deeper green)
        elif max(abs(r - 212), abs(g - 205), abs(b - 199)) < 11: kind = 'mauve'   # mauve roof, or a sunlit south wall
        elif r > 240 and g > 240 and b > 240: kind = 'white'
    if kind is None: continue
    m8 = mask.astype(np.uint8)
    cs, _ = cv2.findContours(m8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = max(cs, key=cv2.contourArea)
    hull = cv2.convexHull(c); solidity = cv2.contourArea(c) / max(1, cv2.contourArea(hull))
    poly = cv2.approxPolyDP(c, 2.5, True).reshape(-1, 2)
    cands.append({'id': len(cands), 'kind': kind, 'area': int(a), 'solidity': round(float(solidity), 2), 'rgb': [round(float(v)) for v in col],
                  'poly': poly.tolist(), 'c': [round(float(cent[i][0]), 1), round(float(cent[i][1]), 1)]})
json.dump(cands, open(out_json, 'w'))
ov = im.copy()
colors = {'green': (0, 160, 0), 'mauve': (160, 0, 160), 'white': (200, 120, 0)}
for c in cands:
    cv2.polylines(ov, [np.array(c['poly'], np.int32)], True, colors[c['kind']], 1)
    cv2.putText(ov, str(c['id']), (int(c['c'][0]) - 6, int(c['c'][1]) + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.33, (0, 0, 255), 1)
cv2.imwrite(out_png, ov)
from collections import Counter
print(len(cands), Counter(c['kind'] for c in cands))
