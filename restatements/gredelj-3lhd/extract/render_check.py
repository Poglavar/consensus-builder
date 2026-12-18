# Renders fitted boxes (z-buffered) into a calibrated view and blends the result over the render, for review.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from sweep import View, box_faces, GROUND_ABS, box_faces_abs
from heights import cam, project
top_cam_p, cam_p, img_p, boxes_p, out = sys.argv[1:6]
tc = cam(top_cam_p); v = View(cam_p, img_p, 1.0)
from heights import backproject
lab = np.zeros((v.H, v.W), np.uint8); inv = np.full((v.H, v.W), -np.inf)
boxes = json.load(open(boxes_p))
for b in boxes:
    fp = np.array(b['footprint']) - tc['O'][:2]
    zr = b['roof_abs'] - tc['O'][2]; zb = b.get('base_abs', GROUND_ABS) - tc['O'][2]
    P = np.c_[fp, np.full(len(fp), zr)]; base = np.c_[fp, np.full(len(fp), zb)]
    faces = box_faces_abs(P, base, b['kind'])
    v.raster(faces, (0, 0, v.W, v.H), lab, inv)
col = np.zeros_like(v.im); col[lab == 1] = (60, 200, 60); col[lab == 2] = (200, 60, 200); col[lab == 3] = (60, 60, 230); col[lab == 4] = (60, 160, 255)
o = v.im.copy(); m = lab > 0
o[m] = (0.45 * v.im[m] + 0.55 * col[m]).astype(np.uint8)
edges = cv2.Canny((lab * 60).astype(np.uint8), 10, 30) > 0
o[edges] = (0, 0, 0)
for b in boxes:
    fp = np.array(b['footprint']) - tc['O'][:2]
    c = project(v.cm, np.c_[fp, np.full(len(fp), b['roof_abs'] - tc['O'][2])]).mean(0)
    cv2.putText(o, f"{b['id']}:{b['z']:.0f}", (int(c[0]) - 10, int(c[1]) + 3), cv2.FONT_HERSHEY_SIMPLEX, 0.3, (0, 0, 0), 1)
cv2.imwrite(out, o)
