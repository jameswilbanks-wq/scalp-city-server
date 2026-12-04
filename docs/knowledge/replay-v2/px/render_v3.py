"""Demo picture of the v3 lines (rules frozen 2026-12-02) over one day's 1-minute bars. James 2026-12-04: "yes, but use today".
Called by hand after `node draw_v3.js`; reads px/v3_today_lines.json (written by draw_v3.js: T, bars [o,h,l,c], CLASSES, lines [{x,p,m,kind,cls,born}]),
writes px/v3_today_demo.png. No network, nothing trades, nothing in the app uses it. Colours follow the slope classes James's chart uses
(orange shallow rising, teal shallow falling, blue steep, mauve flat). Demo only, not a test."""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

here = os.path.dirname(os.path.abspath(__file__))
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, 'v3_today_lines.json')
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, 'v3_today_demo.png')
title = sys.argv[3] if len(sys.argv) > 3 else 'SPY 1-min 2026-12-04'
d = json.load(open(src))
bars, lines, T = d['bars'], d['lines'], d['T']
W, H, L, R, TOP, BOT, FWD = 1700, 990, 70, 90, 60, 100, 45
lo = min(b[2] for b in bars) - 1.0
hi = max(b[1] for b in bars) + 1.0
n = len(bars) + FWD
X = lambda i: L + (i + 0.5) * (W - L - R) / n
Y = lambda p: TOP + (hi - p) * (H - TOP - BOT) / (hi - lo)
COL = {0: (255, 165, 40), 1: (0, 225, 225), 2: (110, 125, 255), 3: (110, 125, 255), 4: (110, 125, 255), 5: (235, 120, 235)}
NAME = {0: 'orange  +0.035 $/min', 1: 'teal    -0.054', 2: 'blue    +0.24', 3: 'blue    -0.41', 4: 'blue    +0.45', 5: 'mauve   flat'}
try:
    f = ImageFont.truetype('arial.ttf', 15); fb = ImageFont.truetype('arial.ttf', 20)
except Exception:
    f = fb = ImageFont.load_default()

img = Image.new('RGBA', (W, H), (16, 20, 32, 255))
g = ImageDraw.Draw(img)
step = 1 if hi - lo < 6 else 2
p = int(lo) + 1
while p < hi:
    g.line([(L, Y(p)), (W - R, Y(p))], fill=(34, 40, 56, 255)); g.text((W - R + 6, Y(p) - 8), str(p), fill=(150, 160, 180, 255), font=f); p += step
for i in range(0, len(bars), 30):
    hh, mm = divmod(9 * 60 + 30 + i, 60)
    g.line([(X(i), TOP), (X(i), H - BOT)], fill=(34, 40, 56, 255)); g.text((X(i) - 18, H - BOT + 8), '%d:%02d' % (hh, mm), fill=(150, 160, 180, 255), font=f)

ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
o = ImageDraw.Draw(ov)
for ln in lines:  # from the anchor, far forward, never removed (James: lines are never removed)
    x0, x1 = ln['x'], n - 1
    pa, pb = ln['p'] + ln['m'] * (x0 - ln['x']), ln['p'] + ln['m'] * (x1 - ln['x'])
    o.line([(X(x0), Y(pa)), (X(x1), Y(pb))], fill=COL[ln['cls']] + (120,), width=1)
box = (L, TOP, W - R, H - BOT)  # keep the lines inside the plot area
clipped = Image.new('RGBA', (W, H), (0, 0, 0, 0)); clipped.paste(ov.crop(box), box)
img = Image.alpha_composite(img, clipped)
g = ImageDraw.Draw(img)
for i, (op, h, l, c) in enumerate(bars):
    col = (60, 200, 150, 255) if c >= op else (235, 80, 90, 255)
    g.line([(X(i), Y(h)), (X(i), Y(l))], fill=col)
    g.rectangle([X(i) - 2, min(Y(op), Y(c)), X(i) + 2, max(Y(op), Y(c)) + 1], fill=col)
g.line([(X(T) + 3, TOP), (X(T) + 3, H - BOT)], fill=(255, 255, 255, 90))
g.text((X(T) + 8, TOP + 4), 'now (last bar)', fill=(220, 220, 230, 255), font=f)
g.text((L, 14), title + ' with v3 lines (rules frozen 2026-12-02), drawn only from bars up to the last bar. DEMO: not scored, not a signal.', fill=(235, 238, 245, 255), font=fb)
cnt = {}
for ln in lines: cnt[ln['cls']] = cnt.get(ln['cls'], 0) + 1
y = H - 46
x = L
for k in sorted(NAME):
    g.line([(x, y + 9), (x + 26, y + 9)], fill=COL[k] + (255,), width=3); g.text((x + 32, y), '%s (%d)' % (NAME[k], cnt.get(k, 0)), fill=(200, 205, 220, 255), font=f); x += 255
img.convert('RGB').save(out)
print('saved', out, 'lines', len(lines))
