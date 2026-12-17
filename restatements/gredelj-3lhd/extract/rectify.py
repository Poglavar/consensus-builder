# Resamples a calibrated render onto a horizontal plane (HTRS96, given absolute height) as a pseudo-orthophoto
# with a labelled 50 m grid: features at that height land in their true map position.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, project
cam_path, img_path, out = sys.argv[1:4]
x0, y0, x1, y1, z, res = map(float, sys.argv[4:10])
cm = cam(cam_path); im = cv2.imread(img_path)
W = int((x1 - x0) / res); H = int((y1 - y0) / res)
xs = x0 + (np.arange(W) + 0.5) * res; ys = y1 - (np.arange(H) + 0.5) * res
X, Y = np.meshgrid(xs, ys)
P = np.stack([X.ravel(), Y.ravel(), np.full(X.size, z)], 1) - cm['O']
q = project(cm, P).astype(np.float32)
mapx = q[:, 0].reshape(H, W); mapy = q[:, 1].reshape(H, W)
o = cv2.remap(im, mapx, mapy, cv2.INTER_LINEAR, borderValue=(255, 255, 255))
step = float(sys.argv[10]) if len(sys.argv) > 10 else 50
for gx in np.arange(np.ceil(x0 / step) * step, x1, step):
    u = int((gx - x0) / res); major = gx % (step * 5) == 0
    cv2.line(o, (u, 0), (u, H), (255, 0, 255) if major else (255, 200, 0), 1)
    cv2.putText(o, str(int(gx) % 1000), (u + 2, 12 if major else 24), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 0, 255) if major else (200, 120, 0), 1)
for gy in np.arange(np.ceil(y0 / step) * step, y1, step):
    v = int((y1 - gy) / res); major = gy % (step * 5) == 0
    cv2.line(o, (0, v), (W, v), (255, 0, 255) if major else (255, 200, 0), 1)
    cv2.putText(o, str(int(gy) % 1000), (2 if major else 30, v - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 0, 255) if major else (200, 120, 0), 1)
cv2.imwrite(out, o); print(W, H)
