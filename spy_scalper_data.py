"""Data prep for spy_scalper.py (RESEARCH ONLY, local, stdlib, no network, no keys, no orders, no server hook).
James 2026-12-03 (pasted task): build a replay dataset, flag missing sessions/gaps, keep the final third of sessions chronological and untouched.

What it does:
  1. Reads the cached SIP 1-minute SPY bars (harness_local/sig/cache/SPY_YYYY.json; timestamps are bar START, UTC ms) and the exchange calendar.
  2. For each full regular session, relabels each bar by COMPLETION time (start + 1 minute), Eastern offset, window 09:31 to 11:36 (the scalper needs bars to 11:35).
  3. Flags: calendar sessions with no bars, half days (skipped), and sessions with a missing minute in the window (the scalper refuses those; they are listed, not repaired).
  4. Splits the usable sessions chronologically: first two thirds = DEV, last third = HOLDOUT. HOLDOUT IS SEALED: this script never computes anything from it
     except the count and the first date. Nothing is tuned on it.
  5. `signals`: bars-only count of entry SIGNALS on DEV sessions, by running the frozen replay() with no option quotes. With no fills there are no positions, so this
     is an UPPER BOUND on trades (ignores fills, spread/liquidity checks, cooldown, the 6-trade cap). It is NOT a trade count and NOT a P&L.
There is no option bid/ask history to replay (Alpaca has no historical option quotes endpoint; its latest-quote feed is indicative, not OPRA). See spy_quote_recorder.py.
Usage: python spy_scalper_data.py check | signals | csv YYYY-MM-DD OUTDIR
"""
import io, json, os, sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import spy_scalper as S

ROOT = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(ROOT, 'harness_local', 'sig', 'cache')
CAL = os.path.join(ROOT, 'harness_local', 'ger', 'calendar.json')
ET = ZoneInfo('America/New_York')
FIRST_MIN, LAST_MIN = 571, 696  # completion minutes 09:31 .. 11:36 inclusive (11:36 label = bar 11:35-11:36)


def load_bars():
    """{date: {completion_minute: (close, high, low, volume)}} for the window only; start-stamped source, relabeled to completion."""
    out = {}
    for fn in sorted(os.listdir(CACHE)):
        if not fn.startswith('SPY_'):
            continue
        d = json.load(open(os.path.join(CACHE, fn)))
        for t, h, l, c, v in zip(d['t'], d['h'], d['l'], d['c'], d['v']):
            end = datetime.fromtimestamp(t / 1000 + 60, tz=timezone.utc).astimezone(ET)
            m = end.hour * 60 + end.minute
            if FIRST_MIN <= m <= LAST_MIN:
                out.setdefault(end.date().isoformat(), {})[m] = (c, h, l, v)
    return out


def sessions():
    cal = json.load(open(CAL))
    bars = load_bars()
    full, flags = [], {'no_bars': [], 'half_day': [], 'gap': {}}
    for r in cal:
        day = r['date']
        if r['close'] != '16:00' or r['open'] != '09:30':
            flags['half_day'].append(day); continue
        b = bars.get(day)
        if not b:
            flags['no_bars'].append(day); continue
        miss = [m for m in range(FIRST_MIN, LAST_MIN + 1) if m not in b]
        if miss:
            flags['gap'][day] = miss; continue
        full.append(day)
    return full, bars, flags


def split(full):
    n = len(full); k = (n * 2) // 3
    return full[:k], full[k:]


def session_csv(day, b):
    off = ET.utcoffset(datetime.fromisoformat(day + 'T12:00:00').replace(tzinfo=ET))
    tz = timezone(off)
    rows = [S.HEADER]
    for m in range(FIRST_MIN, LAST_MIN + 1):
        c, h, l, v = b[m]
        t = datetime.fromisoformat(day).replace(tzinfo=tz) + timedelta(minutes=m)
        rows.append(f'{t.isoformat()},bar,{c},{h},{l},{v},,,,,')
    return '\n'.join(rows)


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'check'
    full, bars, flags = sessions()
    dev, hold = split(full)
    if cmd == 'check':
        print(f'calendar sessions with a full 09:30-16:00 day and complete 09:31-11:36 bars: {len(full)}')
        print(f'no bars: {len(flags["no_bars"])}  half days skipped: {len(flags["half_day"])}  sessions with a missing minute (excluded, not repaired): {len(flags["gap"])}')
        for d, m in list(flags['gap'].items())[:10]:
            print('  gap', d, 'missing minutes (completion):', [f'{x//60}:{x%60:02d}' for x in m][:6])
        print(f'DEV  {len(dev)} sessions {dev[0]} .. {dev[-1]}')
        print(f'HOLDOUT (sealed, final third) {len(hold)} sessions, starts {hold[0]}; nothing computed from it')
    elif cmd == 'signals':
        per, bad = [], 0
        for d in dev:
            try:
                r = S.replay(io.StringIO(session_csv(d, bars[d])))
                per.append(r['signals'])
            except ValueError:
                bad += 1
        n = len(per); ge3 = sum(1 for x in per if x >= 3)
        print(f'DEV bars-only signal upper bound (NOT trades): sessions {n}, replay refused {bad}')
        print(f'mean signals per session over ALL {n} sessions (zero days included): {sum(per)/n:.2f}; sessions with >=3 signals: {ge3} ({100*ge3/n:.1f}%); with 0: {sum(1 for x in per if x==0)}')
    elif cmd == 'csv':
        day, out = sys.argv[2], sys.argv[3]
        if day in hold:
            sys.exit('refused: that session is in the sealed HOLDOUT')
        os.makedirs(out, exist_ok=True)
        open(os.path.join(out, f'SPY_{day}_bars.csv'), 'w', newline='').write(session_csv(day, bars[day]))
    else:
        print(__doc__)


if __name__ == '__main__':
    main()
