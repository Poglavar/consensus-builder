# Analysis by synthesis: every roof face found in the top render becomes a flat-roofed box whose roof is that
# face back-projected to height z. Heights are chosen building by building so that all boxes, rendered with a
# z-buffer into both calibrated renders, best reproduce the renders' roof and facade colour classes.
import json, sys, numpy as np, cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from heights import cam, backproject, project
GROUND_ABS = 115.5
ZS = [0.0] + list(np.arange(3, 131, 1.0))   # 0 = no building (ground-level surface)

def classes(im):
    # 1 pale-green roof, 2 mauve (roof or sunlit south wall), 3 grey wall, 0 ground/other, 255 ignored
    # (outlines, red street overlays, tree/lawn green which may hide walls)
    rgb = im[:, :, ::-1].astype(np.int32); r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    chroma = rgb.max(2) - rgb.min(2); val = rgb.mean(2)
    dist = lambda c: np.abs(rgb - np.array(c)).max(2)
    C = np.zeros(im.shape[:2], np.uint8)
    C[(chroma < 12) & (val > 110) & (val < 197)] = 3
    C[dist((212, 205, 199)) < 9] = 2
    C[dist((233, 243, 219)) < 8] = 1
    leafy = (g > r + 6) & (g > b + 18) & ~(dist((233, 243, 219)) < 8)
    C[leafy | (val < 100) | ((r > 200) & (g < 165) & (b < 145))] = 255
    return C

class View:
    def __init__(self, cam_path, img_path, weight):
        self.cm = cam(cam_path); self.im = cv2.imread(img_path); self.C = classes(self.im); self.w = weight
        self.Kinv = np.linalg.inv(self.cm['K']); H, W = self.C.shape; self.H, self.W = H, W
    def faces_px(self, faces):
        out = []
        for F, lab in faces:
            Xc = (self.cm['R'] @ F.T + self.cm['t']).T
            q = (self.cm['K'] @ Xc.T).T; uv = q[:, :2] / q[:, 2:3]
            n = np.zeros(3); best = 0
            for i in range(1, len(Xc) - 1):
                c = np.cross(Xc[i] - Xc[0], Xc[i + 1] - Xc[0]); m = np.linalg.norm(c)
                if m > best: best, n = m, c
            if best == 0: continue
            out.append((uv, n / np.dot(n, Xc[0]), lab))
        return out
    def raster(self, faces, reg, lab_buf, inv_buf):
        x0, y0, x1, y1 = reg
        for uv, nd, lab in self.faces_px(faces):
            m = np.zeros((y1 - y0, x1 - x0), np.uint8)
            cv2.fillPoly(m, [np.round(uv - [x0, y0]).astype(np.int32)], 1)
            ys, xs = np.nonzero(m)
            if not len(ys): continue
            rays = self.Kinv @ np.vstack([xs + x0, ys + y0, np.ones(len(xs))])
            inv = nd @ rays
            upd = inv > inv_buf[ys, xs]
            inv_buf[ys[upd], xs[upd]] = inv[upd]; lab_buf[ys[upd], xs[upd]] = lab
    def cost(self, lab_buf, reg):
        x0, y0, x1, y1 = reg; C = self.C[y0:y1, x0:x1]
        care = C != 255
        return self.w * int(((lab_buf != C) & care & ((lab_buf > 0) | (C > 0))).sum())

def box_faces(top_cam, uv, z, kind):
    if z <= 0: return []
    P = backproject(top_cam, uv, GROUND_ABS + z - top_cam['O'][2])
    base = P.copy(); base[:, 2] = GROUND_ABS - top_cam['O'][2]
    return box_faces_abs(P, base, kind)

def box_faces_abs(P, base, kind):
    faces = [(P, 1 if kind == 'green' else 2)]
    ccw = np.sum(P[:, 0] * np.roll(P[:, 1], -1) - np.roll(P[:, 0], -1) * P[:, 1]) > 0
    for i in range(len(P)):
        j = (i + 1) % len(P); e = P[j, :2] - P[i, :2]
        nrm = np.array([e[1], -e[0]]) if ccw else np.array([-e[1], e[0]]); nrm /= np.linalg.norm(nrm) + 1e-9
        faces.append((np.array([P[i], P[j], base[j], base[i]]), 4 if nrm[1] < -0.6 else 3))   # 4 = sunlit south wall
    return faces

def region(view, top_cam, uv, pad=4):
    pts = []
    for z in (3, 130):
        for F, _ in box_faces(top_cam, uv, z, 'green'):
            pts.append(project(view.cm, F))
    p = np.vstack(pts)
    x0, y0 = np.floor(p.min(0)).astype(int) - pad; x1, y1 = np.ceil(p.max(0)).astype(int) + pad
    return (max(0, x0), max(0, y0), min(view.W, x1), min(view.H, y1))

def overlaps(a, b): return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]

if __name__ == '__main__':
    top_cam_p, top_img, sw_cam_p, sw_img, roofs_p, init_p, out = sys.argv[1:8]
    views = [View(top_cam_p, top_img, 1.0), View(sw_cam_p, sw_img, 2.0)]
    tc = views[0].cm
    roofs = [r for r in json.load(open(roofs_p)) if r['kind'] in ('green', 'mauve') and r['solidity'] >= 0.8 and r['area'] >= 30 and r.get('vertical_share', 0) <= 0.3]
    init = {x['id']: x['z'] for x in json.load(open(init_p))}
    B = [{'id': r['id'], 'kind': r['kind'], 'uv': np.array(r['poly'], float), 'z': float(init.get(r['id'], 20.0))} for r in roofs]
    for b in B: b['reg'] = [region(v, tc, b['uv']) for v in views]
    order = sorted(range(len(B)), key=lambda i: -cv2.contourArea(B[i]['uv'].astype(np.float32)))
    for sweep in range(3):
        changed = 0
        for i in order:
            b = B[i]; costs = np.zeros(len(ZS))
            for vi, v in enumerate(views):
                reg = b['reg'][vi]; x0, y0, x1, y1 = reg
                if x1 <= x0 or y1 <= y0: continue
                lab_rest = np.zeros((y1 - y0, x1 - x0), np.uint8); inv_rest = np.full((y1 - y0, x1 - x0), -np.inf)
                for j, o in enumerate(B):
                    if j != i and o['z'] > 0 and overlaps(o['reg'][vi], reg):
                        v.raster(box_faces(tc, o['uv'], o['z'], o['kind']), reg, lab_rest, inv_rest)
                C = v.C[y0:y1, x0:x1]; roof_cls = 1 if b['kind'] == 'green' else 2
                for k, z in enumerate(ZS):
                    lab = np.zeros_like(lab_rest); inv = np.full(inv_rest.shape, -np.inf)
                    v.raster(box_faces(tc, b['uv'], z, b['kind']), reg, lab, inv)
                    vis = (lab > 0) & (inv > inv_rest) & (C != 255)
                    roof = vis & (lab <= 2); wall = vis & (lab >= 3)
                    tp = (roof & (C == roof_cls)).sum(); fp_roof = (roof & (C != roof_cls)).sum()
                    fp_wall = (wall & ((C == 0) | (C == 1))).sum()
                    costs[k] += v.w * float(-(tp - fp_roof - 0.5 * fp_wall))
            k = int(np.argmin(costs)); znew = ZS[k]
            srt = np.sort(costs)
            b['margin'] = float(srt[1] - srt[0]) if len(srt) > 1 else 0.0
            b['costs'] = costs.tolist()
            if znew != b['z']: changed += 1
            b['z'] = float(znew)
        print('sweep', sweep, 'changed', changed, flush=True)
        if changed == 0: break
    res = []
    for b in B:
        if b['z'] <= 0: continue
        P = backproject(tc, b['uv'], GROUND_ABS + b['z'] - tc['O'][2])
        res.append({'id': b['id'], 'kind': b['kind'], 'z': b['z'], 'roof_abs': GROUND_ABS + b['z'], 'base_abs': GROUND_ABS,
                    'footprint': (P[:, :2] + tc['O'][:2]).round(2).tolist(), 'costs': b['costs']})
    json.dump(res, open(out, 'w'))
    print(len(res), 'boxes kept of', len(B))
