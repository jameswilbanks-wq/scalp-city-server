"""Step 4 research: GROSS edge scan (before any cost) for multi-trade-per-day crypto ideas. DEV ONLY (first 80% of days); the final 20% is never read here.
For each signal family: events on BTC 5-min and ETH 15-min bars, mean forward return (gross) over a fixed horizon, count, win rate, t-stat with events clustered by UTC day.
Round-trip cost to beat: taker 2 x (25 + 5) bps = 0.60%; maker 2 x (15 + 2) bps = 0.34% (before missed fills and adverse selection, which this scan does not model).
Every family is printed, no cherry picking. Entry price here = close of the signal bar (the real fill would be the next open, so this flatters the result a little).
Usage: python crypto/edge_scan.py"""
import math
from collections import defaultdict
from backtest import load
HZ = {"BTCUSD": 5, "ETHUSD": 15}

def rsi(c, i, n=14):
    g = l = 0.
    for k in range(i - n + 1, i + 1):
        d = c[k] - c[k - 1]; g += max(d, 0); l += max(-d, 0)
    return 100. if l == 0 else 100 - 100 / (1 + g / l)

def families(rows, tf):
    """yield (family, index) for event bars; the signal is known at the CLOSE of bar i."""
    c = [r["c"] for r in rows]; v = [r["v"] for r in rows]; t = [r["t"] for r in rows]
    per_h = 60 // tf; seen_day = None; pv = vv = 0.; vwap = [0.] * len(rows)
    for i, r in enumerate(rows):
        d = r["t"] // 86400
        if d != seen_day: seen_day, pv, vv = d, 0., 0.
        pv += (r["h"] + r["l"] + r["c"]) / 3 * r["v"]; vv += r["v"]; vwap[i] = pv / vv if vv else r["c"]
    for i in range(24 * per_h, len(rows) - 1):
        if t[i] - t[i - 24 * per_h] > 24 * 3600 * 1.5: continue  # gap-straddling history
        h = c[i - 20:i + 1]; m = sum(h) / 21; sd = math.sqrt(sum((x - m) ** 2 for x in h) / 21)
        if sd > 0 and c[i] < m - 2.5 * sd: yield "BB lower 2.5sd (reversion)", i
        if rsi(c, i) < 20: yield "RSI14 < 20 (reversion)", i
        if c[i] / c[i - per_h] - 1 <= -0.01: yield "down 1% in 1h (reversion)", i
        if c[i] / c[i - 4 * per_h] - 1 <= -0.03: yield "down 3% in 4h (capitulation)", i
        if c[i] / c[i - per_h] - 1 >= 0.01 and v[i] > 2 * sum(v[i - 20:i]) / 20: yield "up 1% in 1h on 2x volume (momentum)", i
        if vwap[i] and c[i] < vwap[i] * 0.99: yield "1% under day VWAP (reversion)", i
        if c[i] >= max(c[i - 24 * per_h:i]): yield "24h high break (momentum)", i
        hi = max(rows[j]["h"] for j in range(i - per_h, i)); lo = min(rows[j]["l"] for j in range(i - per_h, i))
        if (hi - lo) / c[i] < 0.004 and c[i] > hi: yield "1h squeeze (<0.4% range) then break up", i

def main():
    for sym, tf in HZ.items():
        rows = load(sym, tf); days = sorted({r["t"] // 86400 for r in rows}); cut = days[int(len(days) * .8)]; dev = [r for r in rows if r["t"] // 86400 < cut]
        print(f"\n=== {sym} {tf}-min, DEV only: {len(dev)} bars, {len({r['t'] // 86400 for r in dev})} days")
        evs = list(families(dev, tf))
        for hz_min, name in ((60, "1h"), (180, "3h")):
            k = hz_min // tf; by = defaultdict(list)
            for fam, i in evs:
                j = i + k
                if j >= len(dev) or dev[j]["t"] - dev[i]["t"] > hz_min * 60 * 1.5: continue
                by[fam].append((dev[i]["t"] // 86400, dev[j]["c"] / dev[i]["c"] - 1))
            print(f"-- forward {name} after the signal (gross, before any cost)")
            for fam, ev in sorted(by.items()):
                r = [x[1] for x in ev]; n = len(r); m = sum(r) / n; dd = defaultdict(float)
                for d, x in ev: dd[d] += x
                dm = list(dd.values()); mean_d = sum(dm) / len(dm); var = sum((x - mean_d) ** 2 for x in dm) / max(1, len(dm) - 1)
                tt = mean_d / math.sqrt(var / len(dm)) if var > 0 else 0
                print(f"  {fam:46s} n={n:5d} days={len(dd):3d} mean={100 * m:+.3f}% win={100 * sum(x > 0 for x in r) / n:4.1f}% t(day-clustered)={tt:+.2f}")
    print("\nCost to beat per round trip: 0.60% taker (25+5 bps each side), 0.34% maker if fills were guaranteed (they are not).")

if __name__ == "__main__": main()
