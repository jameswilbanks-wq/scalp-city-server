"""Pixel read of the host's drawn lines on the saved 12-02 live-stream frames. Research only: local files, no network.
Rules frozen 2026-12-02 in docs/knowledge/algo-lines-live-2026-12-02.md ("Pixel-read clarifications"). Needs Pillow and numpy only.
Usage: python read_frame.py HHMM      (09:38 -> 0938, 10:04 -> 1004, 10:44 -> 1044)
Writes px/cand_HHMM.json (candidate segments, pixel coordinates and classes) and px/ov_HHMM.png (overlay for checking by eye).
It reads no v2 output and loads no bars: his lines are extracted blind to v2."""
import sys, json, math, os
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
FR = os.path.join(HERE, '..', 'frames-2026-12-02')
# per frame: chart rows to search, price-tag anchors (pixel row, price) from the coloured axis tags, time anchor (pixel x of a gridline, its minutes since 9:30) and px per minute
CAL = {
    '0938': dict(rows=(75, 300), x0=130, x1=300, tags=[(163.5, 741.23), (224, 739.05), (282, 736.90), (317.5, 735.66), (358.5, 734.16), (430.5, 731.54)], grid=(157, 0), pxmin=39.7 / 15),
    '1004': dict(rows=(75, 300), x0=75, x1=340, tags=[(141, 741.32), (203.5, 739.05), (267, 736.75), (294, 735.78), (338, 734.17), (436.5, 730.61)], grid=(304, 45), pxmin=70.0 / 15),
    '1044': dict(rows=(75, 285), x0=40, x1=720, tags=[(131.5, 741.32), (194, 739.05), (258, 736.75), (288.5, 735.66), (329.5, 734.16), (401.5, 731.54)], grid=(495, 90), pxmin=72.7 / 15),
}

def calib(c):
    y = np.array([t[0] for t in c['tags']]); p = np.array([t[1] for t in c['tags']])
    m, b = np.linalg.lstsq(np.vstack([y, np.ones_like(y)]).T, p, rcond=None)[0]
    res = p - (m * y + b)
    return m, b, res

def hsv(a):
    a = a / 255.0; mx = a.max(axis=2); mn = a.min(axis=2); d = mx - mn + 1e-9
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    s = d / (mx + 1e-9)
    return h, s, mx

BG = np.array([17.0, 23.0, 33.0])          # navy chart background

def classes(img, thr=float(os.environ.get("THR", "16"))):
    """One mask of thin, dim line pixels (excess over the background >= thr, candles removed). Colour class is decided per segment later."""
    a = np.array(img.convert('RGB')).astype(float)
    exc = (a - BG).clip(0)
    dim = exc.max(axis=2) >= thr
    strong = a.max(axis=2) > 105            # candle bodies, text, tags: bright
    blob = strong.copy()
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            blob |= np.roll(np.roll(strong, dy, 0), dx, 1)
    return {'any': dim & ~blob}, exc

def seg_class(exc, s, n=40):
    """Mean excess colour along the segment (a 3x3 neighbourhood maximum at each sample) -> class by hue."""
    xs = np.linspace(s['x1'], s['x2'], n); ys = np.linspace(s['y1'], s['y2'], n); acc = []
    for x, y in zip(xs, ys):
        xi, yi = int(round(x)), int(round(y)); blk = exc[yi - 1:yi + 2, xi - 1:xi + 2].reshape(-1, 3)
        acc.append(blk[blk.max(axis=1).argmax()])
    r, g, b = np.mean(acc, axis=0); mx, mn = max(r, g, b), min(r, g, b); sat = (mx - mn) / (mx + 1e-9)
    if mx == r: hue = (60 * ((g - b) / (mx - mn + 1e-9))) % 360
    elif mx == g: hue = 60 * ((b - r) / (mx - mn + 1e-9)) + 120
    else: hue = 60 * ((r - g) / (mx - mn + 1e-9)) + 240
    if sat < 0.30: return 'mauve', hue, sat
    if 12 <= hue < 52: return 'orange', hue, sat
    if 52 <= hue < 140: return 'yellowgreen', hue, sat
    if 140 <= hue < 212: return 'teal', hue, sat
    if 212 <= hue < 275: return 'blue', hue, sat
    return 'mauve', hue, sat

def hough(mask, rows, x0, x1, minlen=38, maxlines=int(os.environ.get("MAXL", "40"))):
    ys, xs = np.nonzero(mask)
    keep = (ys >= rows[0]) & (ys < rows[1]) & (xs >= x0) & (xs < x1)
    ys, xs = ys[keep].astype(float), xs[keep].astype(float)
    out = []
    thetas = np.deg2rad(np.arange(0, 180, 0.5)); ct, st = np.cos(thetas), np.sin(thetas)
    alive = np.ones(len(xs), bool)
    for _ in range(maxlines):
        if alive.sum() < minlen: break
        rho = np.outer(xs[alive], ct) + np.outer(ys[alive], st)
        ri = np.round(rho).astype(int); off = ri.min(); ri -= off
        acc = np.zeros((ri.max() + 1, len(thetas)), int)
        for j in range(len(thetas)): acc[:, j] = np.bincount(ri[:, j], minlength=ri.max() + 1)
        k = np.unravel_index(acc.argmax(), acc.shape)
        if acc[k] < minlen: break
        th = thetas[k[1]]; r0 = k[0] + off
        d = np.abs(xs * math.cos(th) + ys * math.sin(th) - r0)
        inl = alive & (d <= 1.3)
        t = -xs[inl] * math.sin(th) + ys[inl] * math.cos(th); order = np.argsort(t); t = t[order]
        best = (0, 0, 0); s = 0
        for i in range(1, len(t) + 1):
            if i == len(t) or t[i] - t[i - 1] > 9:
                if t[i - 1] - t[s] > best[0]: best = (t[i - 1] - t[s], s, i - 1)
                s = i
        ln, a, b = best
        alive &= ~inl
        if ln < minlen: continue
        px = xs[inl][order]; py = ys[inl][order]
        out.append(dict(x1=float(px[a]), y1=float(py[a]), x2=float(px[b]), y2=float(py[b]), len=float(ln), votes=int(b - a + 1)))
    return out

if __name__ == '__main__':
    tag = sys.argv[1]; c = CAL[tag]
    m, b, res = calib(c)
    print('price calibration: %.3f px per $, residual cents %s, rms %.1f' % (-1 / m, np.round(res * 100, 1).tolist(), float(np.sqrt((res ** 2).mean()) * 100)))
    img = Image.open(os.path.join(FR, 'spy_%sET.png' % tag))
    cl, exc = classes(img); cand = []
    for name, mask in cl.items():
        for sgm in hough(mask, c['rows'], c['x0'], c['x1']):
            sgm['cls'], sgm['hue'], sgm['sat'] = seg_class(exc, sgm)
            for k in ('1', '2'):
                sgm['min' + k] = (sgm['x' + k] - c['grid'][0]) / c['pxmin'] + c['grid'][1]
                sgm['p' + k] = m * sgm['y' + k] + b
            dm = sgm['min2'] - sgm['min1']
            if dm < 0: sgm['min1'], sgm['min2'], sgm['p1'], sgm['p2'] = sgm['min2'], sgm['min1'], sgm['p2'], sgm['p1']; dm = -dm
            sgm['slope'] = (sgm['p2'] - sgm['p1']) / dm if dm > 0.5 else None
            sgm['low_conf'] = bool(sgm['len'] < 40)
            cand.append(sgm)
    json.dump(dict(frame=tag, calib=dict(slope_price_per_px=m, intercept=b, resid_cents=(res * 100).tolist()), lines=cand), open(os.path.join(HERE, 'cand_%s.json' % tag), 'w'), indent=1)
    ov = img.convert('RGB').copy(); dr = ImageDraw.Draw(ov)
    col = dict(orange=(255, 160, 0), yellowgreen=(180, 255, 80), teal=(0, 255, 255), blue=(120, 120, 255), mauve=(255, 120, 255))
    for i, s in enumerate(cand):
        dr.line([(s['x1'], s['y1']), (s['x2'], s['y2'])], fill=col[s['cls']], width=1)
        dr.text(((s['x1'] + s['x2']) / 2 + 3, (s['y1'] + s['y2']) / 2 - 4), str(i), fill=(255, 255, 255))
    sc = 2; ov = ov.crop((c['x0'] - 10, c['rows'][0] - 10, min(c['x1'] + 10, 1040), c['rows'][1] + 10)); ov = ov.resize((ov.width * sc, ov.height * sc), Image.NEAREST)
    ov.save(os.path.join(HERE, 'ov_%s.png' % tag))
    print(len(cand), 'candidate segments:', {k: sum(1 for s in cand if s['cls'] == k) for k in ['orange','yellowgreen','teal','blue','mauve']})
