"""Claude Code assignment
Run python crypto_scalper.py --test first. Work in a new directory and keep
this file as the baseline. Use Python 3.10+. No orders or trading credentials.
Run python crypto_scalper.py --days 30 for BTC/USD, then repeat with
--symbol ETH/USD. Archive each CSV and check coverage and zero-volume rates.
If blocked, report the error and support offline replay via --csv.
Develop a paper-only bot using the same signal function. Poll closed bars,
reject stale data, simulate buys at ask and sells at bid with additional
slippage, and persist positions, daily limits and last processed timestamp
in SQLite. Test restarts, duplicate bars, gaps and network failures.
Compare this baseline to a pullback/reclaim variant on chronological weekly
walk-forward windows with at least 90 days of history. Reserve the newest
20% untouched until parameters are frozen. Compare to cash and buy-and-hold.
Report net expectancy, profit factor, trades/day, drawdown, fees, time exits
and sensitivity to doubled friction. Flag sparse samples and negative results.
Never tune on the holdout, force trades, or enable live orders.
"""
import argparse, csv, json, math, os, time
from datetime import datetime, timezone
from urllib.parse import urlencode
from urllib.request import Request, urlopen

def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00","Z")

def timestamp(b):
    d = datetime.fromisoformat(b["t"].replace("Z","+00:00"))
    if d.tzinfo is None or d.second or d.microsecond:
        raise ValueError("Expected timezone-aware minute timestamps")
    return int(d.timestamp())

def download(symbol, days):
    end = int(time.time())//60*60 - 120
    params = dict(symbols=symbol, timeframe="1Min", start=iso(end-days*86400),
                  end=iso(end-60), limit=10000, sort="asc")
    headers = {}
    if os.getenv("APCA_API_KEY_ID"):
        headers = {"APCA-API-KEY-ID":os.environ["APCA_API_KEY_ID"],
                   "APCA-API-SECRET-KEY":os.environ["APCA_API_SECRET_KEY"]}
    rows = []
    while True:
        url = "https://data.alpaca.markets/v1beta3/crypto/us/bars?" + urlencode(params)
        with urlopen(Request(url, headers=headers),timeout=30) as response:
            data = json.load(response)
        rows.extend((data.get("bars") or {}).get(symbol, []))
        token = data.get("next_page_token")
        if not token:
            print("Bars received / requested:",len(rows),"/",days*1440)
            return rows
        params["page_token"] = token

def validate(rows):
    last = None
    for b in rows:
        t = timestamp(b)
        if last is not None and t-last != 60:
            raise ValueError("Gap, duplicate or unordered bar at "+b["t"])
        last = t
        for k in "ohlcv":
            b[k] = float(b[k])
            if not math.isfinite(b[k]):
                raise ValueError("Nonfinite data")
        if not (0 < b["l"] <= min(b["o"],b["c"]) <= max(b["o"],b["c"]) <= b["h"] and b["v"]>=0):
            raise ValueError("Invalid candle at "+b["t"])
    if len(rows)<62:
        raise ValueError("Need at least 62 contiguous completed bars")

def signal(history):
    # 60 completed bars only. Require rising trend and volume-backed breakout.
    b = history[-1]
    prior = history[-21:-1]
    fast = sum(x["c"] for x in history[-10:])/10
    slow = sum(x["c"] for x in history[-50:])/50
    return (b["c"] > fast > slow and b["c"] > max(x["h"] for x in prior)
            and b["v"] > 1.5*sum(x["v"] for x in prior)/20
            and sum(x["v"]>0 for x in prior)>=15
            and max(x["h"] for x in prior)/min(x["l"] for x in prior)>=1.01)

def simulate(rows, fee=.0025, friction=.0005):
    validate(rows)
    equity = peak = 2000.
    drawdown = 0.
    trades = []
    day = pos = None
    ready = 60
    for i in range(60,len(rows)):
        b = rows[i]
        date = timestamp(b)//86400
        if day != date:
            day, start, attempts = date, equity, 0
        if (pos is None and ready<=i<len(rows)-1 and attempts<6
            and equity>start-20 and signal(rows[i-60:i])):
            entry = b["o"]*(1+friction)
            stop, target = entry*.994, entry*1.018
            unit_loss = entry*(1+fee)-stop*(1-friction)*(1-fee)
            qty = min(5/unit_loss, equity*.25/(entry*(1+fee)))
            pos = i
            attempts += 1
        if pos is None:
            continue
        # Quote-only bars cannot fill exits. Mark exposure until a trade bar.
        reason = None
        if b["v"]>0:
            if b["o"]<=stop:
                price,reason = b["o"],"gap"
            elif b["o"]>=target:
                price,reason = target,"target"
            elif b["l"]<=stop:
                price,reason = stop,"stop"
            elif b["h"]>=target:
                price,reason = target,"target"
            elif i-pos+1>=20 or i==len(rows)-1:
                price,reason = b["c"],"time" if i-pos+1>=20 else "end"
        if not reason:
            price = b["c"]
            if i==len(rows)-1:
                reason = "end_mark_only"
        sale = price*(1-friction)
        fees = qty*(entry+sale)*fee
        pnl = qty*(sale-entry)-fees
        mark = equity+pnl
        peak = max(peak,mark)
        drawdown = max(drawdown,1-mark/peak)
        if reason:
            equity = mark
            trades.append(dict(entry_bar=rows[pos]["t"],exit_bar=b["t"],entry=entry,
                               exit=sale,qty=qty,fees=fees,net=pnl,reason=reason))
            pos, ready = None, i+6
    return trades,equity,drawdown

def test():
    rows = [dict(t=iso(i*60),o=100,h=100.6,l=99.4,c=100,v=10) for i in range(65)]
    rows[59].update(c=101,h=101,v=20)
    rows[60].update(o=101,h=105,l=98,c=101)
    trades,end,_ = simulate(rows)
    assert len(trades)==1 and trades[0]["reason"]=="stop" and abs(end-1995)<1e-7
    assert trades[0]["entry_bar"]==iso(3600)
    rows[60]["l"]=101
    assert simulate(rows)[1]>2000
    rows[59]["v"]=0
    assert not simulate(rows)[0]
    try:
        simulate(rows[:10]+rows[11:])
    except ValueError:
        print("Passed next-bar entry, stop priority, sizing, target, volume and gap checks")
        return
    raise AssertionError("Missing gap rejection")

def save(path, fields, rows):
    with open(path,"x",newline="") as f:
        writer = csv.DictWriter(f,fields,extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)

if __name__=="__main__":
    p = argparse.ArgumentParser(description="Offline spot breakout simulation. No orders.")
    p.add_argument("--test",action="store_true")
    p.add_argument("--symbol",choices=["BTC/USD","ETH/USD"],default="BTC/USD")
    p.add_argument("--days",type=int,default=7)
    p.add_argument("--csv",help="Single symbol completed UTC minute bars with columns t,o,h,l,c,v")
    p.add_argument("--fee-bps",type=float,default=25)
    p.add_argument("--friction-bps",type=float,default=5,help="Half spread plus slippage per side")
    a = p.parse_args()
    if a.test:
        test()
        raise SystemExit
    if a.days<1 or not all(0<=x<1000 for x in [a.fee_bps,a.friction_bps]):
        p.error("Invalid days or costs")
    if a.csv:
        with open(a.csv,encoding="utf-8-sig") as f:
            rows = list(csv.DictReader(f))
    else:
        rows = download(a.symbol,a.days)
    prefix = ("offline" if a.csv else a.symbol.replace("/",""))+"_"+str(time.time_ns())
    if rows and not a.csv:
        save(prefix+"_bars.csv",list("tohlcv"),rows)
    trades,end,dd = simulate(rows,a.fee_bps/10000,a.friction_bps/10000)
    print(rows[0]["t"],rows[-1]["t"],"Zero volume: %.1f%%"%(100*sum(b["v"]==0 for b in rows)/len(rows)))
    print(f"Trades {len(trades)} | Net ${end-2000:.2f} | Equity ${end:.2f} | Marked drawdown {dd:.2%}")
    if trades:
        path = prefix+"_trades.csv"
        save(path,list(trades[0]),trades)
        print("Win %.1f%% | Mean net $%.2f | Fees $%.2f | %s"%(100*sum(t["net"]>0 for t in trades)/len(trades),
              (end-2000)/len(trades),sum(t["fees"] for t in trades),path))
