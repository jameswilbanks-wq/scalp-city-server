"""Crypto backtest engine (research only; no orders, no network). Spec = this docstring, FROZEN before the holdout is read.
Data: crypto/data/<SYM>_1m.csv from pull_data.py (Alpaca public bars). Bars are aggregated to TF minutes; a window with no trades is a MISSING bar, never filled.
A signal needs 60 bars whose time span is at most 1.5 x 60 x TF (no gap-straddling history); an exit needs a bar with volume (always true after aggregation).
Strategies (signal gets the last 60 completed bars, trades the NEXT bar's open):
  BASE  = the baseline's signal verbatim (rising 10/50 mean, close over prior 20 highs, volume > 1.5x prior-20 mean, >=15 of 20 prior bars with volume, prior-20 range >= 1%).
  PULL  = pullback/reclaim: 10-mean > 50-mean, one of the previous 5 bars closed below its own 10-mean, this bar closes back above the 10-mean and above the previous bar's high, volume > the prior-20 mean.
Trade: entry = next open x (1+friction); stop -0.6%, target +1.8%, time exit after 20 bars; stop wins a same-bar tie; gap through stop fills at the open.
Risk: $5 planned loss per trade (incl. fees), at most 25% of equity in the position, one position, 6 entries a day, stop for the day at -$20, pause after 3 straight losses until the next UTC day.
Costs: fee 25 bps a side (Alpaca crypto base tier taker) + friction 5 bps a side (half spread + slippage); stress = friction doubled. Missed fills are not modelled (the book will log them forward).
Split: first 80% of days = dev (reported per week), last 20% = holdout, run once with `holdout`. Nothing is tuned: parameters above are fixed.
Compare: cash (0) and buy-and-hold over the same period. Usage: python crypto/backtest.py dev|holdout [TF_BTC TF_ETH]"""
import csv, os, sys
from collections import defaultdict
from datetime import datetime, timezone
HERE = os.path.dirname(os.path.abspath(__file__))
FEE, FRIC, STOP, TARGET, HOLD, RISK, CAPFRAC, DAYLOSS, MAXDAY, PAUSE_AFTER = .0025, .0005, .006, .018, 20, 5., .25, 20., 6, 3
START = 2000.

def load(sym, tf):
    agg = {}
    with open(f"{HERE}/data/{sym}_1m.csv") as f:
        for r in csv.DictReader(f):
            t = int(datetime.fromisoformat(r["t"].replace("Z", "+00:00")).timestamp()); v = float(r["v"])
            if v <= 0: continue  # quote-only minute: not a trade, not a bar
            k = t // (60 * tf) * (60 * tf); o, h, l, c = (float(r[x]) for x in "ohlc")
            a = agg.get(k)
            if a is None: agg[k] = dict(t=k, o=o, h=h, l=l, c=c, v=v, _first=t, _last=t)
            else:
                if t < a["_first"]: a["o"], a["_first"] = o, t
                if t >= a["_last"]: a["c"], a["_last"] = c, t
                a["h"] = max(a["h"], h); a["l"] = min(a["l"], l); a["v"] += v
    return [agg[k] for k in sorted(agg)]

def base(h):
    b, p = h[-1], h[-21:-1]
    fast, slow = sum(x["c"] for x in h[-10:]) / 10, sum(x["c"] for x in h[-50:]) / 50
    return (b["c"] > fast > slow and b["c"] > max(x["h"] for x in p) and b["v"] > 1.5 * sum(x["v"] for x in p) / 20
            and sum(x["v"] > 0 for x in p) >= 15 and max(x["h"] for x in p) / min(x["l"] for x in p) >= 1.01)

def pull(h):
    b = h[-1]; fast, slow = sum(x["c"] for x in h[-10:]) / 10, sum(x["c"] for x in h[-50:]) / 50
    p = h[-21:-1]
    dipped = any(h[-1 - j]["c"] < sum(x["c"] for x in h[-1 - j - 10:-1 - j]) / 10 for j in range(1, 6))
    return fast > slow and dipped and b["c"] > fast and b["c"] > h[-2]["h"] and b["v"] > sum(x["v"] for x in p) / 20

def simulate(rows, tf, sig, fric=FRIC, fee=FEE):
    eq, peak, dd, trades, pos = START, START, 0., [], None
    day = start = attempts = None; losses = 0; paused_day = None; span = 60 * tf * 60 * 1.5
    for i in range(60, len(rows)):
        b = rows[i]; d = b["t"] // 86400
        if d != day: day, start, attempts = d, eq, 0
        if losses >= PAUSE_AFTER and paused_day is None: paused_day = d
        if paused_day is not None and d > paused_day: losses, paused_day = 0, None
        if (pos is None and attempts < MAXDAY and eq > start - DAYLOSS and paused_day is None and rows[i - 1]["t"] - rows[i - 60]["t"] <= span
                and b["t"] - rows[i - 1]["t"] <= 2 * 60 * tf and sig(rows[i - 60:i])):
            e = b["o"] * (1 + fric); stop, tgt = e * (1 - STOP), e * (1 + TARGET)
            unit = e * (1 + fee) - stop * (1 - fric) * (1 - fee); q = min(RISK / unit, eq * CAPFRAC / (e * (1 + fee)))
            pos = dict(i=i, e=e, stop=stop, tgt=tgt, q=q); attempts += 1
        if pos is None: continue
        reason = None
        if b["o"] <= pos["stop"]: px, reason = b["o"], "gap"
        elif b["l"] <= pos["stop"]: px, reason = pos["stop"], "stop"
        elif b["o"] >= pos["tgt"]: px, reason = pos["tgt"], "target"
        elif b["h"] >= pos["tgt"]: px, reason = pos["tgt"], "target"
        elif i - pos["i"] + 1 >= HOLD or i == len(rows) - 1: px, reason = b["c"], "time"
        if not reason: continue
        sale = px * (1 - fric); fees = pos["q"] * (pos["e"] + sale) * fee; pnl = pos["q"] * (sale - pos["e"]) - fees
        eq += pnl; peak = max(peak, eq); dd = max(dd, 1 - eq / peak); losses = losses + 1 if pnl <= 0 else 0
        trades.append(dict(t=rows[pos["i"]]["t"], pnl=pnl, fees=fees, why=reason, day=d)); pos = None
    return trades, eq, dd

def stats(trades, eq, dd, days):
    if not trades: return dict(n=0)
    w = [t["pnl"] for t in trades if t["pnl"] > 0]; l = [-t["pnl"] for t in trades if t["pnl"] <= 0]
    return dict(n=len(trades), win=round(len(w) / len(trades), 3), net=round(eq - START, 2), per_trade=round((eq - START) / len(trades), 3), pf=round(sum(w) / sum(l), 2) if l else None,
                per_day=round((eq - START) / days, 3), trades_day=round(len(trades) / days, 3), maxdd=round(dd, 4), fees=round(sum(t["fees"] for t in trades), 2),
                time_exits=sum(t["why"] == "time" for t in trades), stops=sum(t["why"] in ("stop", "gap") for t in trades), targets=sum(t["why"] == "target" for t in trades))

def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "dev"; tfs = {"BTCUSD": int(sys.argv[2]) if len(sys.argv) > 2 else 5, "ETHUSD": int(sys.argv[3]) if len(sys.argv) > 3 else 15}
    for sym, tf in tfs.items():
        rows = load(sym, tf); days = sorted({r["t"] // 86400 for r in rows}); cut = days[int(len(days) * .8)]
        seg = [r for r in rows if r["t"] // 86400 < cut] if mode == "dev" else [r for r in rows if r["t"] // 86400 >= cut]
        nd = len({r["t"] // 86400 for r in seg}); first, last = seg[0], seg[-1]
        print(f"\n=== {sym} {tf}-min bars, {mode}: {len(seg)} bars, {nd} days, {datetime.fromtimestamp(first['t'], timezone.utc):%Y-%m-%d} .. {datetime.fromtimestamp(last['t'], timezone.utc):%Y-%m-%d}; buy&hold {last['c'] / first['o'] - 1:+.1%} (cash 0%)")
        for name, sig in (("BASE", base), ("PULL", pull)):
            for lab, fr in (("1x", FRIC), ("2x friction", FRIC * 2)):
                tr, eq, dd = simulate(seg, tf, sig, fr); print(f"{name} {lab:>11}:", stats(tr, eq, dd, nd))
            if mode == "dev":  # weekly stability (dev only)
                tr, _, _ = simulate(seg, tf, sig); wk = defaultdict(float)
                for t in tr: wk[t["day"] // 7] += t["pnl"]
                ws = list(wk.values()); print(f"   weekly P&L: {len(ws)} traded weeks of {nd // 7}, positive {sum(x > 0 for x in ws)}, worst ${min(ws, default=0):.2f}, best ${max(ws, default=0):.2f}")
if __name__ == "__main__": main()
