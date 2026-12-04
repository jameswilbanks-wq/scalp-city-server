"""Curates the pixel-read candidates (px/cand_HHMM.json) into his drawn lines (px/his_lines_HHMM.json). Local, no network, no bars, no v2.
Exclusion rules (fixed here before any v2 line is compared; see the "Pixel-read clarifications" in algo-lines-live-2026-12-02.md):
  vertical : |dx| < 4 px (the pre-market boundary band at the left edge, not a channel line)
  premarket: the segment ends at or before the open (minute <= 1): the band edge, not a drawn line
  lastprice: near-flat and within $0.06 of the frame's last-price tag (the dotted price line)
  level    : near-flat and within $0.10 of a daily-SMA or axis-tag level (SMA curves, tagged horizontal levels)
Every other segment is kept; segments shorter than 40 px keep low_conf = true. Usage: python curate.py HHMM"""
import sys, json, os
HERE = os.path.dirname(os.path.abspath(__file__))
FRAME = {'0938': dict(minute=8, last=737.84, levels=[735.66, 734.16, 731.54, 730.99, 730.61, 739.05, 741.23, 736.90]),
         '1004': dict(minute=34, last=740.21, levels=[735.78, 734.17, 731.54, 731.44, 730.61, 739.05, 741.32, 736.75]),
         '1044': dict(minute=74, last=737.82, levels=[735.66, 734.16, 731.54, 730.96, 730.61, 739.05, 741.32, 736.75])}
tag = sys.argv[1]; f = FRAME[tag]
d = json.load(open(os.path.join(HERE, 'cand_%s.json' % tag))); kept, drop = [], []
for i, s in enumerate(d['lines']):
    s['id'] = i
    if s['slope'] is None or abs(s['x2'] - s['x1']) < 4:
        s['why'] = 'vertical'; drop.append(s); continue
    if s['min2'] <= 1.0:
        s['why'] = 'premarket'; drop.append(s); continue
    pt = s['p1'] + s['slope'] * (f['minute'] - s['min1']); s['p_at_frame'] = pt
    if abs(s['slope']) < 0.002 and abs(pt - f['last']) < 0.06:
        s['why'] = 'lastprice'; drop.append(s); continue
    if abs(s['slope']) < 0.004 and any(abs(pt - L) < 0.10 for L in f['levels']):
        s['why'] = 'level'; drop.append(s); continue
    kept.append(s)
json.dump(dict(frame=tag, minute=f['minute'], calib=d['calib'], his_lines=kept, excluded=drop), open(os.path.join(HERE, 'his_lines_%s.json' % tag), 'w'), indent=1)
print(tag, 'kept', len(kept), 'excluded', len(drop), {k: sum(1 for s in kept if s['cls'] == k) for k in ['orange', 'teal', 'blue', 'mauve', 'yellowgreen']}, 'low_conf', sum(1 for s in kept if s['low_conf']))
for s in kept: print('  %2d %-7s min %5.1f->%5.1f price %7.2f->%7.2f slope %+.4f at frame %7.2f len %3.0f%s' % (s['id'], s['cls'], s['min1'], s['min2'], s['p1'], s['p2'], s['slope'], s['p_at_frame'], s['len'], ' LOW' if s['low_conf'] else ''))
for s in drop: print('  x %2d %-7s %s' % (s['id'], s['cls'], s['why']))
