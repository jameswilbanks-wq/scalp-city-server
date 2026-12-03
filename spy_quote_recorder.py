"""Forward quote recorder for spy_scalper.py. RESEARCH ONLY: reads Alpaca market data, writes LOCAL files, places NO orders, touches no server, Supabase or broker.
James 2026-12-03: "If historical quotes are unavailable, implement a forward quote recorder and tell me which data entitlement is missing. Never invent fills."

WHY: Alpaca has no historical option quote endpoint (only latest quotes, trades and 1-minute bars), so a bid/ask replay of past sessions is impossible from Alpaca.
Quotes must be recorded forward, one session at a time.
FEED CAVEAT: the free "indicative" options feed is, per Alpaca's docs, a derivative of OPRA, "not actual OPRA quotes". The missing entitlement is the OPRA options feed
(Alpaca Algo Trader Plus). Without it the recorded spreads are Alpaca indicative quotes and every result must say so. Pass --feed opra only if subscribed.
SAMPLING CAVEAT: this POLLS the latest quote (about once a second) and writes a row only when the quote changes. It is NOT a tick stream: updates between polls are lost
and ordering inside one second is not observable. Row time = local receipt time (the scalper doc says to use receipt times); the vendor quote time is kept in the JSONL.
Fills are never invented: a quote that is crossed, zero-ask, non-whole-cent or missing a size is DROPPED and COUNTED, never repaired.

Setup (your PC, keys in the LOCAL environment, never printed or saved): APCA_API_KEY_ID, APCA_API_SECRET_KEY.
  python spy_quote_recorder.py record            # start before 09:30 ET, runs to 11:36 ET, one session
  python spy_quote_recorder.py merge YYYY-MM-DD  # after 16:00 ET: fetch SIP bars for that day, build the replay CSV, report gaps
Output: spy_quotes/SPY_<day>_quotes.csv (kind=quote rows), spy_quotes/SPY_<day>_raw.jsonl (audit), spy_quotes/SPY_<day>_replay.csv (bars + quotes, after merge).
"""
import csv, json, os, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'spy_quotes')
DATA = 'https://data.alpaca.markets'
WIDTH = 4        # record strikes within +/- WIDTH dollars of spot, calls and puts, same-day
POLL_S = 1.0
START_MIN, END_MIN = 570, 696   # 09:30 .. 11:36 ET


def osym(day, side, strike):
    return f'SPY{day[2:4]}{day[5:7]}{day[8:10]}{side}{int(round(strike * 1000)):08d}'


def strikes_near(spot, width=WIDTH):
    c = int(spot + 0.5)
    return [c + k for k in range(-width, width + 1)]


def symbols_for(day, spot, width=WIDTH):
    return [osym(day, s, k) for k in strikes_near(spot, width) for s in ('C', 'P')]


def whole_cent(x):
    return x is not None and abs(x * 100 - round(x * 100)) < 1e-6


def accept(q):
    """Return (row_dict or None, drop_reason or None). No repair: bad quotes are dropped."""
    try:
        bp, ap, bs, as_ = q['bp'], q['ap'], q['bs'], q['as']
    except KeyError:
        return None, 'missing_field'
    if bp is None or ap is None or bs is None or as_ is None:
        return None, 'missing_field'
    if ap <= 0 or bp < 0 or ap < bp:
        return None, 'crossed_or_zero'
    if not (whole_cent(bp) and whole_cent(ap)):
        return None, 'not_whole_cent'
    if int(bs) < 0 or int(as_) < 0:
        return None, 'bad_size'
    return dict(bid=bp, ask=ap, bid_size=int(bs), ask_size=int(as_)), None


def quote_row(ts, symbol, a):
    return f"{ts.isoformat()},quote,,,,,{symbol},{a['bid']:.2f},{a['ask']:.2f},{a['bid_size']},{a['ask_size']}"


class Dedup:
    """Write a row only when bid/ask/sizes changed for that contract; keep arrival order."""
    def __init__(self):
        self.last = {}
    def changed(self, symbol, a):
        key = (a['bid'], a['ask'], a['bid_size'], a['ask_size'])
        if self.last.get(symbol) == key:
            return False
        self.last[symbol] = key
        return True


def _get(path, params):
    kid, sec = os.environ.get('APCA_API_KEY_ID'), os.environ.get('APCA_API_SECRET_KEY')
    if not kid or not sec:
        sys.exit('set APCA_API_KEY_ID and APCA_API_SECRET_KEY in the LOCAL environment first')
    req = urllib.request.Request(DATA + path + '?' + urllib.parse.urlencode(params), headers={'APCA-API-KEY-ID': kid, 'APCA-API-SECRET-KEY': sec})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)


def spot_now():
    j = _get('/v2/stocks/SPY/trades/latest', {'feed': 'iex'})
    return float(j['trade']['p'])


def record(feed='indicative'):
    now = datetime.now(ET)
    day = now.date().isoformat()
    os.makedirs(OUT, exist_ok=True)
    qf, rf = os.path.join(OUT, f'SPY_{day}_quotes.csv'), os.path.join(OUT, f'SPY_{day}_raw.jsonl')
    dd, drops, n, polls, errs = Dedup(), {}, 0, 0, 0
    spot, spot_t, syms = None, 0, []
    with open(qf, 'a', newline='') as fq, open(rf, 'a') as fr:
        fr.write(json.dumps({'meta': 'start', 'day': day, 'feed': feed, 'width': WIDTH, 'poll_s': POLL_S}) + '\n')
        while True:
            t = datetime.now(ET); m = t.hour * 60 + t.minute
            if m >= END_MIN:
                break
            if m < START_MIN:
                time.sleep(5); continue
            try:
                if spot is None or time.time() - spot_t > 5:
                    s = spot_now()
                    if spot is None or int(s + 0.5) != int(spot + 0.5):
                        syms = symbols_for(day, s)
                    spot, spot_t = s, time.time()
                j = _get('/v1beta1/options/quotes/latest', {'symbols': ','.join(syms), 'feed': feed})
                rx = datetime.now(ET)
                polls += 1
                for sym in syms:
                    q = (j.get('quotes') or {}).get(sym)
                    if not q:
                        continue
                    a, why = accept(q)
                    if why:
                        drops[why] = drops.get(why, 0) + 1; continue
                    if dd.changed(sym, a):
                        fq.write(quote_row(rx, sym, a) + '\n'); n += 1
                        fr.write(json.dumps({'rx': rx.isoformat(), 'sym': sym, 'vendor_t': q.get('t'), 'q': q}) + '\n')
                fq.flush(); fr.flush()
            except Exception as e:   # a failed poll is a GAP, logged, never filled in
                errs += 1
                fr.write(json.dumps({'gap': datetime.now(ET).isoformat(), 'err': str(e)[:120]}) + '\n'); fr.flush()
            time.sleep(POLL_S)
        fr.write(json.dumps({'meta': 'end', 'rows': n, 'polls': polls, 'poll_errors': errs, 'dropped': drops}) + '\n')
    print(f'{day}: {n} quote rows, {polls} polls, {errs} failed polls (gaps), dropped {drops}')


def merge(day):
    """After the close: SIP 1-minute bars for the day + recorded quotes -> one replay CSV. Quotes are interleaved by receipt time; bars carry completion time."""
    start = datetime.fromisoformat(day).replace(tzinfo=ET, hour=9, minute=30)
    j = _get('/v2/stocks/SPY/bars', {'timeframe': '1Min', 'feed': 'sip', 'limit': 10000,
                                    'start': start.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z'),
                                    'end': (start + timedelta(minutes=127)).astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')})
    rows, have = [], set()
    for b in j.get('bars') or []:
        end = datetime.fromisoformat(b['t'].replace('Z', '+00:00')).astimezone(ET) + timedelta(minutes=1)
        have.add(end.hour * 60 + end.minute)
        rows.append((end, 0, f"{end.isoformat()},bar,{b['c']},{b['h']},{b['l']},{b['v']},,,,,"))
    missing = [m for m in range(571, 697) if m not in have]
    for i, line in enumerate(open(os.path.join(OUT, f'SPY_{day}_quotes.csv'))):
        rows.append((datetime.fromisoformat(line.split(',')[0]), 1, line.rstrip('\n')))
    rows.sort(key=lambda r: (r[0], r[1]))   # a bar and a quote at the same instant: bar first (the bar is "available" at its stamp)
    hdr = 'ts,kind,close,high,low,volume,contract,bid,ask,bid_size,ask_size'
    open(os.path.join(OUT, f'SPY_{day}_replay.csv'), 'w', newline='').write(hdr + '\n' + '\n'.join(r[2] for r in rows) + '\n')
    print(f'{day}: replay CSV written; missing bar minutes: {len(missing)}' + (f' (first {missing[:5]}) -> session NOT usable' if missing else ' (complete)'))


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] == ['record']:
        record('opra' if '--feed' in a and a[a.index('--feed') + 1] == 'opra' else 'indicative')
    elif a[:1] == ['merge'] and len(a) == 2:
        merge(a[1])
    else:
        print(__doc__)
