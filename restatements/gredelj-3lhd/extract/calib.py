# Calibrates a pinhole camera for a 3LHD render from hand-picked control points (HTRS96 + absolute height),
# optionally refines it by matching projected GDI roof outlines to the render's linework (chamfer), and
# writes the camera plus an overlay image for checking.
import json, sys, numpy as np, cv2
from scipy.optimize import minimize
O = np.array([459900.0, 5073900.0, 116.0])  # local origin

def load_points(path):
    pts = json.load(open(path))
    obj = np.array([[p['X'], p['Y'], p['Z']] for p in pts], float) - O
    img = np.array([[p['u'], p['v']] for p in pts], float)
    return pts, obj, img

def K_of(f, w, h): return np.array([[f, 0, w/2], [0, f, h/2], [0, 0, 1]], float)

def project(obj, rvec, tvec, K):
    p, _ = cv2.projectPoints(obj.astype(np.float64), rvec, tvec, K, None)
    return p.reshape(-1, 2)

def initial(obj, img, w, h):
    best = None
    for f in np.geomspace(500, 8000, 60):
        K = K_of(f, w, h)
        for flag in (cv2.SOLVEPNP_SQPNP, cv2.SOLVEPNP_EPNP, cv2.SOLVEPNP_ITERATIVE):
            try:
                ok, rvec, tvec = cv2.solvePnP(obj, img, K, None, flags=flag)
            except cv2.error:
                continue
            if not ok: continue
            rvec, tvec = cv2.solvePnPRefineLM(obj, img, K, None, rvec, tvec)
            err = np.sqrt(np.mean(np.sum((project(obj, rvec, tvec, K) - img) ** 2, 1)))
            # the camera must see the points in front of it
            R, _ = cv2.Rodrigues(rvec); zc = (R @ obj.T + tvec).T[:, 2]
            if (zc <= 0).any(): continue
            if best is None or err < best[0]: best = (err, f, rvec, tvec)
    return best

def roof_edges(gdi_path, region_filter, step=2.0):
    pts = []
    for f in json.load(open(gdi_path))['features']:
        p = f['properties']; z = float(p['eave']) + float(p['zmin']) if p['eave'] is not None else float(p['zmax'])
        for poly in f['geometry']['coordinates']:
            ring = np.array(poly[0], float)
            c = ring.mean(0)
            if not region_filter(c): continue
            for a, b in zip(ring[:-1], ring[1:]):
                n = max(1, int(np.linalg.norm(b - a) / step))
                for t in np.linspace(0, 1, n, endpoint=False):
                    q = a + (b - a) * t; pts.append([q[0], q[1], z])
    return np.array(pts) - O

if __name__ == '__main__':
    img_path, pts_path, gdi_path, out = sys.argv[1:5]
    refine = '--refine' in sys.argv
    im = cv2.imread(img_path); h, w = im.shape[:2]
    pts, obj, img = load_points(pts_path)
    err, f, rvec, tvec = initial(obj, img, w, h)
    print(f'initial: rms {err:.1f}px f {f:.0f}')
    K = K_of(f, w, h)
    res = project(obj, rvec, tvec, K) - img
    for p, r in zip(pts, res): print(f"  {p['name']:28s} du {r[0]:6.1f} dv {r[1]:6.1f}")
    # context outlines: everything outside a box around the development (local coords)
    outside = lambda c: not (459300 < c[0] < 460800 and 5073450 < c[1] < 5074000)
    ctx = roof_edges(gdi_path, lambda c: outside(c) and 458800 < c[0] < 461500 and 5073000 < c[1] < 5075000)
    gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    edges = (gray < 110).astype(np.uint8)
    dt = cv2.distanceTransform(1 - edges, cv2.DIST_L2, 3)
    def cost(params, verbose=False):
        rv, tv, ff = params[:3], params[3:6], params[6]
        q = project(ctx, rv, tv, K_of(ff, w, h))
        ins = (q[:, 0] >= 0) & (q[:, 0] < w - 1) & (q[:, 1] >= 0) & (q[:, 1] < h - 1)
        if ins.sum() < 500: return 1e9
        qi = q[ins].astype(int)
        d = np.minimum(dt[qi[:, 1], qi[:, 0]], 12)
        pc = np.sqrt(np.mean(np.sum((project(obj, rv, tv, K_of(ff, w, h)) - img) ** 2, 1)))
        return d.mean() + 0.05 * pc
    x0 = np.concatenate([rvec.ravel(), tvec.ravel(), [f]])
    print('chamfer initial', cost(x0))
    if refine:
        r = minimize(cost, x0, method='Powell', options={'maxiter': 20000, 'xtol': 1e-4, 'ftol': 1e-5})
        x0 = r.x; print('chamfer refined', r.fun)
        rvec, tvec, f = x0[:3].reshape(3, 1), x0[3:6].reshape(3, 1), x0[6]; K = K_of(f, w, h)
        res = project(obj, rvec, tvec, K) - img
        for p, rr in zip(pts, res): print(f"  {p['name']:28s} du {rr[0]:6.1f} dv {rr[1]:6.1f}")
    allr = roof_edges(gdi_path, lambda c: 458800 < c[0] < 461500 and 5073000 < c[1] < 5075000, step=1.0)
    q = project(allr, rvec, tvec, K)
    ov = im.copy()
    for u, v in q:
        if 0 <= u < w and 0 <= v < h: cv2.circle(ov, (int(u), int(v)), 1, (255, 0, 255), -1)
    for u, v in project(obj, rvec, tvec, K): cv2.circle(ov, (int(u), int(v)), 6, (0, 0, 255), 2)
    cv2.imwrite(out, ov)
    R, _ = cv2.Rodrigues(rvec); C = (-R.T @ tvec).ravel() + O
    json.dump({'f': float(f), 'w': w, 'h': h, 'rvec': rvec.ravel().tolist(), 'tvec': tvec.ravel().tolist(), 'origin': O.tolist(), 'camera_htrs': C.tolist()}, open(out + '.camera.json', 'w'), indent=1)
    print('camera position', C.round(1))
