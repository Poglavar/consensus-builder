# Ground cover from both renders: rectifies each onto the ground plane and keeps green (lawn, tree canopy) and
# beige (paved square) only where both views agree, so buildings, which lean differently in each, drop out.
# Writes a class raster (PNG) and its georeference for polygon tracing.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, project
x0, y0, x1, y1, res = 459250, 5073450, 460850, 5074150, 0.5
def rect(cp, ip, z=115.5):
    cm = cam(cp); im = cv2.imread(ip)
    W = int((x1 - x0) / res); H = int((y1 - y0) / res)
    X, Y = np.meshgrid(x0 + (np.arange(W) + .5) * res, y1 - (np.arange(H) + .5) * res)
    q = project(cm, np.stack([X.ravel(), Y.ravel(), np.full(X.size, z)], 1) - cm['O']).astype(np.float32)
    inside = (q[:, 0] >= 0) & (q[:, 0] < im.shape[1]) & (q[:, 1] >= 0) & (q[:, 1] < im.shape[0])
    o = cv2.remap(im, q[:, 0].reshape(H, W), q[:, 1].reshape(H, W), cv2.INTER_LINEAR, borderValue=(255, 255, 255))
    return o, inside.reshape(H, W)
def cls(im):
    rgb = cv2.medianBlur(im, 5)[:, :, ::-1].astype(np.int32); r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    green = (g > r + 5) & (g > b + 15) & (g > 150)
    beige = (r > g + 8) & (g > b + 6) & (r > 200) & (r < 245) & ~((r > 220) & (g < 170))
    return green, beige
a, ia = rect(sys.argv[1], sys.argv[2]); b, ib = rect(sys.argv[3], sys.argv[4])
ga, ba = cls(a); gb, bb = cls(b)
both = ia & ib
G = ga & gb & both; B = ba & bb & both
k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
G = cv2.morphologyEx(cv2.morphologyEx(G.astype(np.uint8), cv2.MORPH_CLOSE, k), cv2.MORPH_OPEN, k)
B = cv2.morphologyEx(cv2.morphologyEx(B.astype(np.uint8), cv2.MORPH_CLOSE, k), cv2.MORPH_OPEN, k)
o = np.full(a.shape, 255, np.uint8); o[G > 0] = (90, 190, 90); o[B > 0] = (150, 190, 235)
o = (0.55 * o + 0.45 * a).astype(np.uint8)
for gx in range(int(np.ceil(x0 / 50) * 50), x1, 50):
    u = int((gx - x0) / res); cv2.line(o, (u, 0), (u, o.shape[0]), (255, 0, 255) if gx % 100 == 0 else (255, 200, 0), 1)
    if gx % 100 == 0: cv2.putText(o, str(gx % 1000), (u + 2, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (160, 0, 160), 1)
for gy in range(int(np.ceil(y0 / 50) * 50), y1, 50):
    v = int((y1 - gy) / res); cv2.line(o, (0, v), (o.shape[1], v), (255, 0, 255) if gy % 100 == 0 else (255, 200, 0), 1)
    if gy % 100 == 0: cv2.putText(o, str(gy % 1000), (2, v - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (160, 0, 160), 1)
cv2.imwrite(sys.argv[5], o)
np.savez_compressed(sys.argv[6], G=G, B=B, x0=x0, y1=y1, res=res)
print(G.mean().round(3), B.mean().round(3))
