"""Read-only Moomoo option-quote logger and Alpaca-vs-Moomoo comparison. RESEARCH ONLY.
James 2026-12-03: "yes, write the moomoo comparison script". Standing rule (CLAUDE.md): Moomoo is paper only; never unlock trading, select a real account,
make OpenD reachable from outside this computer, or save Moomoo passwords or full account numbers.

HARD LIMITS BUILT IN: this file uses ONLY the quote context (OpenQuoteContext) on 127.0.0.1. It never imports or creates a trade context, never unlocks, never lists
accounts, never places or queries an order. A test fails if those words appear in the code. No password or account number is read, asked for or saved.
REQUIREMENTS (your PC): pip install moomoo-api; OpenD running locally on 127.0.0.1:11111 (already set up for your earlier read-only test).
NOT YET RUN AGAINST A LIVE OpenD: parsing is tested on mock data only. Run `probe` first (it prints one raw reply) before trusting `record`.

  python spy_moomoo_compare.py probe              # market hours: subscribes to ONE near-the-money same-day SPY option and prints the raw order book reply, then unsubscribes
  python spy_moomoo_compare.py record             # start before 09:30 ET, stops 11:36 ET; run it NEXT TO spy_quote_recorder.py on the same mornings
  python spy_moomoo_compare.py compare YYYY-MM-DD # after the close: Alpaca vs Moomoo on the same contracts, 1-second grid
Output: spy_quotes/SPY_<day>_moomoo_quotes.csv (same schema as the Alpaca recorder), spy_quotes/SPY_<day>_moomoo_raw.jsonl.
Subscription use: about 10 order-book subscriptions (account quota is 100 for a new account, 300 above 10,000 HKD); they are released when the script ends.
CAVEATS: polled about once a second, not a tick stream. Whether Moomoo's option bid/ask is consolidated OPRA or its own feed is exactly what this comparison cannot
prove by itself; it only shows how the two feeds differ. Quotes with an empty side, a crossed book or a non-whole-cent price are dropped and counted, never repaired.
"""
import json, os, re, sys, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'spy_quotes')
HOST, PORT = '127.0.0.1', 11111
START_MIN, END_MIN, POLL_S, WIDTH = 570, 696, 1.0, 2
CODE_RE = re.compile(r'^US\.SPY(\d{6})([CP])(\d+)$')


def code_to_occ(code):
    """US.SPY261203C500000 -> SPY261203C00500000 (strike is price x 1000 in Moomoo codes). None if not a SPY option code."""
    m = CODE_RE.match(code)
    return None if not m else f'SPY{m.group(1)}{m.group(2)}{int(m.group(3)):08d}'


def whole_cent(x):
    return abs(x * 100 - round(x * 100)) < 1e-6


def parse_book(ob):
    """Moomoo order book dict -> (row or None, drop_reason). Best level only. Bid/Ask are lists of (price, volume, order_num, detail)."""
    try:
        bid, ask = ob['Bid'], ob['Ask']
    except (KeyError, TypeError):
        return None, 'missing_field'
    if not bid or not ask:
        return None, 'empty_side'
    bp, bs, ap, as_ = float(bid[0][0]), int(bid[0][1]), float(ask[0][0]), int(ask[0][1])
    if ap <= 0 or bp < 0 or ap < bp:
        return None, 'crossed_or_zero'
    if not (whole_cent(bp) and whole_cent(ap)):
        return None, 'not_whole_cent'
    return dict(bid=bp, ask=ap, bid_size=bs, ask_size=as_), None


def row_line(ts, occ, a):
    return f"{ts.isoformat()},quote,,,,,{occ},{a['bid']:.2f},{a['ask']:.2f},{a['bid_size']},{a['ask_size']}"


def _ctx():
    try:
        import moomoo as ft
    except ImportError:
        sys.exit('pip install moomoo-api first')
    return ft, ft.OpenQuoteContext(host=HOST, port=PORT)


def near_codes(ft, ctx, day, width=WIDTH):
    """Today's SPY option codes within +/- width strikes of the last SPY price, from the option chain (codes are looked up, never constructed)."""
    ret, snap = ctx.get_market_snapshot(['US.SPY'])
    if ret != ft.RET_OK:
        sys.exit('snapshot failed: ' + str(snap)[:120])
    spot = float(snap['last_price'][0]); c = int(spot + 0.5)
    ret, chain = ctx.get_option_chain('US.SPY', start=day, end=day)
    if ret != ft.RET_OK:
        sys.exit('option chain failed: ' + str(chain)[:120])
    keep = chain[(chain['strike_price'] >= c - width) & (chain['strike_price'] <= c + width)]
    return list(keep['code']), spot


def probe():
    ft, ctx = _ctx()
    day = datetime.now(ET).date().isoformat()
    try:
        codes, spot = near_codes(ft, ctx, day, 0)
        code = codes[0]
        print('spot', spot, 'probing', code)
        ret, msg = ctx.subscribe([code], [ft.SubType.ORDER_BOOK])
        print('subscribe ->', ret, msg)
        time.sleep(2)
        ret, ob = ctx.get_order_book(code, num=3)
        print('get_order_book ->', ret); print(ob)
        if ret == ft.RET_OK:
            print('parsed:', parse_book(ob))
        ctx.unsubscribe([code], [ft.SubType.ORDER_BOOK])
    finally:
        ctx.close()


def record():
    ft, ctx = _ctx()
    now = datetime.now(ET); day = now.date().isoformat()
    os.makedirs(OUT, exist_ok=True)
    qf, rf = os.path.join(OUT, f'SPY_{day}_moomoo_quotes.csv'), os.path.join(OUT, f'SPY_{day}_moomoo_raw.jsonl')
    last, drops, n, polls, errs = {}, {}, 0, 0, 0
    try:
        while datetime.now(ET).hour * 60 + datetime.now(ET).minute < START_MIN:
            time.sleep(5)
        codes, spot = near_codes(ft, ctx, day)
        ret, msg = ctx.subscribe(codes, [ft.SubType.ORDER_BOOK])
        if ret != ft.RET_OK:
            sys.exit('subscribe failed (quote right / quota?): ' + str(msg)[:160])
        with open(qf, 'a', newline='') as fq, open(rf, 'a') as fr:
            fr.write(json.dumps({'meta': 'start', 'day': day, 'codes': codes, 'spot': spot}) + '\n')
            while datetime.now(ET).hour * 60 + datetime.now(ET).minute < END_MIN:
                for code in codes:
                    try:
                        ret, ob = ctx.get_order_book(code, num=1)
                        rx = datetime.now(ET); polls += 1
                        if ret != ft.RET_OK:
                            errs += 1; fr.write(json.dumps({'gap': rx.isoformat(), 'code': code, 'err': str(ob)[:100]}) + '\n'); continue
                        a, why = parse_book(ob)
                        if why:
                            drops[why] = drops.get(why, 0) + 1; continue
                        key = (a['bid'], a['ask'], a['bid_size'], a['ask_size'])
                        if last.get(code) != key:
                            last[code] = key; occ = code_to_occ(code)
                            fq.write(row_line(rx, occ, a) + '\n'); n += 1
                            fr.write(json.dumps({'rx': rx.isoformat(), 'code': code, 'svr_bid': ob.get('svr_recv_time_bid'), 'svr_ask': ob.get('svr_recv_time_ask')}) + '\n')
                    except Exception as e:
                        errs += 1; fr.write(json.dumps({'gap': datetime.now(ET).isoformat(), 'err': str(e)[:100]}) + '\n')
                fq.flush(); fr.flush(); time.sleep(POLL_S)
            fr.write(json.dumps({'meta': 'end', 'rows': n, 'polls': polls, 'errors': errs, 'dropped': drops}) + '\n')
        ctx.unsubscribe(codes, [ft.SubType.ORDER_BOOK])
    finally:
        ctx.close()
    print(f'{day}: {n} Moomoo quote rows, {polls} polls, {errs} errors, dropped {drops}')


def load_quotes(path):
    """{contract: [(datetime, bid, ask), ...]} in file order (receipt time)."""
    out = {}
    for line in open(path):
        p = line.rstrip('\n').split(',')
        if len(p) < 11 or p[1] != 'quote':
            continue
        out.setdefault(p[6], []).append((datetime.fromisoformat(p[0]), float(p[7]), float(p[8])))
    return out


def prevailing(rows, t):
    """Last quote at or before t (rows sorted by time); None if none yet."""
    lo, hi, best = 0, len(rows) - 1, None
    while lo <= hi:
        mid = (lo + hi) // 2
        if rows[mid][0] <= t:
            best, lo = rows[mid], mid + 1
        else:
            hi = mid - 1
    return best


def compare_series(A, M, start, end, step=1):
    """1-second grid over [start, end]; each side forward-filled from its last update (no look-ahead). Only contracts present in both."""
    pts = []
    for occ in sorted(set(A) & set(M)):
        t = start
        while t <= end:
            a, m = prevailing(A[occ], t), prevailing(M[occ], t)
            if a and m:
                pts.append((occ, a[1], a[2], m[1], m[2]))
            t += timedelta(seconds=step)
    return pts


def summarize(pts):
    if not pts:
        return 'no overlapping contract-seconds'
    n = len(pts); med = lambda v: sorted(v)[len(v) // 2]
    same = sum(1 for p in pts if p[1] == p[3] and p[2] == p[4])
    sa = [round((p[2] - p[1]) * 100) for p in pts]; sm = [round((p[4] - p[3]) * 100) for p in pts]
    mid_d = [abs(((p[1] + p[2]) - (p[3] + p[4])) * 50) for p in pts]   # |mid difference| in cents
    tighter = sum(1 for x, y in zip(sa, sm) if y < x); wider = sum(1 for x, y in zip(sa, sm) if y > x)
    return (f'contract-seconds compared: {n}; identical bid and ask: {100*same/n:.1f}%; median |mid difference|: {med(mid_d):.1f} cents; '
            f'median spread Alpaca {med(sa)} c vs Moomoo {med(sm)} c; Moomoo spread tighter {100*tighter/n:.1f}% / wider {100*wider/n:.1f}% of the time')


def compare(day):
    a = load_quotes(os.path.join(OUT, f'SPY_{day}_quotes.csv')); m = load_quotes(os.path.join(OUT, f'SPY_{day}_moomoo_quotes.csv'))
    start = datetime.fromisoformat(day).replace(tzinfo=ET, hour=9, minute=35); end = start.replace(hour=11, minute=30)
    print(f'{day}: Alpaca contracts {len(a)}, Moomoo contracts {len(m)}, in both {len(set(a) & set(m))}')
    print(summarize(compare_series(a, m, start, end)))


if __name__ == '__main__':
    c = sys.argv[1:2]
    if c == ['probe']:
        probe()
    elif c == ['record']:
        record()
    elif c == ['compare'] and len(sys.argv) == 3:
        compare(sys.argv[2])
    else:
        print(__doc__)
