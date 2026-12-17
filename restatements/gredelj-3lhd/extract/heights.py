# For each roof face found in the top render, finds the roof height whose back-projected roof, drawn in the
# SW render, best matches a roof of the same colour there; writes footprints (HTRS96) with heights.
import json, sys, numpy as np, cv2
def cam(path):
    c = json.load(open(path)); f = c['f']; K = np.array([[f, 0, c['w']/2], [0, f, c['h']/2], [0, 0, 1]])
    R, _ = cv2.Rodrigues(np.array(c['rvec'])); t = np.array(c['tvec']).reshape(3, 1)
    return {'K': K, 'R': R, 't': t, 'C': (-R.T @ t).ravel(), 'O': np.array(c['origin'])}
def backproject(cm, uv, z):
    d = (cm['R'].T @ np.linalg.inv(cm['K']) @ np.c_[uv, np.ones(len(uv))].T).T
    s = (z - cm['C'][2]) / d[:, 2]
    return cm['C'] + d * s[:, None]
def project(cm, P):
    q = (cm['K'] @ (cm['R'] @ P.T + cm['t'])).T
    return q[:, :2] / q[:, 2:3]
if __name__ == '__main__':
    top_cam, sw_cam, roofs_path, sw_img, out = sys.argv[1:6]
    ct, cs = cam(top_cam), cam(sw_cam)
    im = cv2.imread(sw_img); H, W = im.shape[:2]
    rgb = im[:, :, ::-1].astype(np.float32)
    gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    dt = cv2.distanceTransform(1 - (gray < 110).astype(np.uint8), cv2.DIST_L2, 3)
    roofs = [r for r in json.load(open(roofs_path)) if r['kind'] in ('green', 'mauve') and r['solidity'] >= 0.85 and len(r['poly']) <= 10 and r['area'] >= 80]
    res = []
    for r in roofs:
        uv = np.array(r['poly'], float); col = np.array(r['rgb'], float)
        best = None
        for z in np.arange(3, 130, 0.5):
            P = backproject(ct, uv, z)
            q = project(cs, P)
            if (q < 0).any() or (q[:, 0] >= W).any() or (q[:, 1] >= H).any(): continue
            m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [np.round(q).astype(np.int32)], 1)
            er = cv2.erode(m, np.ones((3, 3), np.uint8))
            px = rgb[er > 0]
            if len(px) < 8: continue
            match = (np.abs(px - col).max(1) < 18).mean()
            # boundary chamfer
            pts = []
            for a, b in zip(q, np.roll(q, -1, 0)):
                n = max(2, int(np.linalg.norm(b - a)))
                pts.append(a + (b - a) * np.linspace(0, 1, n, endpoint=False)[:, None])
            pts = np.vstack(pts).astype(int)
            ch = np.minimum(dt[pts[:, 1], pts[:, 0]], 6).mean()
            score = match - 0.08 * ch
            if best is None or score > best[0]: best = (score, z, match, ch, P)
        if best is None: continue
        score, z, match, ch, P = best
        res.append({'id': r['id'], 'kind': r['kind'], 'z': float(z), 'score': round(float(score), 3), 'match': round(float(match), 2), 'chamfer': round(float(ch), 2),
                    'footprint': (P[:, :2] + ct['O'][:2]).round(2).tolist(), 'roof_abs': float(z + ct['O'][2])})
    json.dump(res, open(out, 'w'), indent=0)
    print(len(roofs), 'roofs ->', len(res), 'with heights')
    for x in sorted(res, key=lambda x: -x['score'])[:10]: print(x['id'], x['kind'], x['z'], x['score'], x['match'], x['chamfer'])
