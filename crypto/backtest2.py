"""Step 3 research (dev first): wider-move long-only designs that can survive ~0.6% round-trip cost. Same data, costs, risk rules and 80/20 split as backtest.py.
Every variant is run and printed (no cherry picking). Alpaca spot crypto is long-only. Usage: python crypto/backtest2.py dev|holdout NAME [NAME...]  (holdout only for the one frozen choice)
Design: Donchian breakout of the prior N bars' high, close above SMA(F) trend filter, stop = K x ATR(14) below entry, optional target T x risk, trailing exit = close below the lowest low of the last X bars, max hold H bars."""
import sys
from backtest import *
import backtest as B

def atr(h, n=14): return sum(max(x["h"] - x["l"], abs(x["h"] - h[i]["c"]), abs(x["l"] - h[i]["c"])) for i, x in enumerate(h[-n:], len(h) - n - 1)) / n
VARS = {  # name: (tf, N breakout, F trend sma, K atr stop, T target R or None, X trail bars or None, H max hold bars)
 "A": (60, 24, 100, 2, 3, None, 48), "B": (60, 48, 100, 2, 3, None, 72), "C": (60, 24, 100, 2, None, 12, 120), "D": (60, 48, 100, 2.5, None, 24, 240),
 "E": (15, 96, 200, 2, 3, None, 192), "F": (15, 96, 200, 2, None, 48, 384), "G": (240, 20, 50, 2, None, 6, 60), "H": (240, 20, 50, 2, 3, None, 30),
}
def run(rows, tf, N, F, K, T, X, Hh, fric=FRIC, fee=FEE):
    eq, peak, dd, trades, pos, day, start, att, losses, paused = START, START, 0., [], None, None, 0, 0, 0, None
    for i in range(max(N, F, 15) + 1, len(rows)):
        b = rows[i]; d = b["t"] // 86400
        if d != day: day, start, att = d, eq, 0
        if losses >= PAUSE_AFTER and paused is None: paused = d
        if paused is not None and d > paused: losses, paused = 0, None
        if pos is None and att < MAXDAY and eq > start - DAYLOSS and paused is None and b["t"] - rows[i - 1]["t"] <= 2 * 60 * tf and rows[i - 1]["t"] - rows[i - F]["t"] <= 1.5 * F * 60 * tf:
            h = rows[:i]; hi = max(x["h"] for x in h[-N:]); sma = sum(x["c"] for x in h[-F:]) / F
            if h[-1]["c"] > hi * 0 and h[-1]["c"] >= max(x["h"] for x in h[-N - 1:-1]) and h[-1]["c"] > sma:
                a = atr(h); e = b["o"] * (1 + fric); sd = K * a; stop = e - sd; tgt = e + T * sd if T else None
                if sd / e < .004: continue
                unit = e * (1 + fee) - stop * (1 - fric) * (1 - fee); q = min(RISK / unit, eq * CAPFRAC * 4 / (e * (1 + fee)))
                pos = dict(i=i, e=e, stop=stop, tgt=tgt, q=q); att += 1
        if pos is None: continue
        reason = None; px = None
        if b["o"] <= pos["stop"]: px, reason = b["o"], "gap"
        elif b["l"] <= pos["stop"]: px, reason = pos["stop"], "stop"
        elif pos["tgt"] and b["h"] >= pos["tgt"]: px, reason = pos["tgt"], "target"
        elif X and i - pos["i"] >= X and b["c"] < min(x["l"] for x in rows[i - X:i]): px, reason = b["c"], "trail"
        elif i - pos["i"] + 1 >= Hh or i == len(rows) - 1: px, reason = b["c"], "time"
        if not reason: continue
        sale = px * (1 - fric); fees = pos["q"] * (pos["e"] + sale) * fee; pnl = pos["q"] * (sale - pos["e"]) - fees
        eq += pnl; peak = max(peak, eq); dd = max(dd, 1 - eq / peak); losses = losses + 1 if pnl <= 0 else 0
        trades.append(dict(t=rows[pos["i"]]["t"], pnl=pnl, fees=fees, why=reason, day=d)); pos = None
    return trades, eq, dd
if __name__ == "__main__":
    mode, names = sys.argv[1], sys.argv[2:] or list(VARS)
    for nm in names:
        tf, *p = VARS[nm]
        for sym in ("BTCUSD", "ETHUSD"):
            rows = load(sym, tf); days = sorted({r["t"] // 86400 for r in rows}); cut = days[int(len(days) * .8)]
            seg = [r for r in rows if (r["t"] // 86400 < cut) == (mode == "dev")]; nd = len({r["t"] // 86400 for r in seg})
            out = []
            for fr in (FRIC, FRIC * 2): tr, eq, dd = run(seg, tf, *p, fric=fr); out.append(stats(tr, eq, dd, nd))
            s = out[0]; print(nm, sym, mode, f"tf{tf}", dict(n=s.get("n"), win=s.get("win"), net=s.get("net"), day=s.get("per_day"), pf=s.get("pf"), dd=s.get("maxdd"), fees=s.get("fees"), net2x=out[1].get("net")), "B&H %+.1f%%" % (100 * (seg[-1]["c"] / seg[0]["o"] - 1)))
