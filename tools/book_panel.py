"""Live SPY/QQQ order-book panel for James's MANUAL trading (mockup approved 2026-12-08, docs/book-panel.md).

Run:  python tools/book_panel.py        then open http://127.0.0.1:8765
Test: python tools/book_panel.py --selftest

Moomoo OpenD on THIS computer, QUOTE connection only: no trade connection is ever opened and nothing here can place an order.
Display and log only. With BOOK_FEED_KEY set it posts a small book summary (for the AUTO v2/v3 and Gamma switch paper books) and today's option volume by strike (for the chart lines) to James's own server; nothing else leaves this computer. The definitions below are our own choices and are NOT TESTED as a signal.
"""
import datetime
import json
import os
import statistics
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

OPEND = ("127.0.0.1", 11111)
WEB = ("127.0.0.1", 8765)
STOCKS = ["US.SPY", "US.QQQ"]
ET = ZoneInfo("America/New_York")
LOG_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "harness_local", "bookpanel")

# All prices below are whole cents.
BAND = 5          # width of one price band
NEAR = 30         # a wall counts only this close to price
LARGE_X = 3       # times the typical band on its side
LARGE_S = 10      # seconds it must last
PULL_AWAY = 5     # PULLED needs price farther than this
PULL_LEFT = 0.3   # and the wall down to this share of its peak
TOUCH = 3         # HOLDING needs price this close
HOLD_S = 5
HOLD_LEFT = 0.5
FLICKER_S = 1     # PULLED and EATEN must last this long, so one odd update makes no call
GAP_S = 5         # a silence this long forgets every wall
CONTROL_S = 10    # "side in control" is averaged over this long, over shares within NEAR of price
# A STACK is the server's own definition (src/book_auto.js K.STACK_*): 3+ walls on one side, neighbours at most 10c apart, 15,000+ shares together.
STACK_N, STACK_GAP, STACK_SHARES = 3, 10, 15000
STACK_END_S = 3   # a stack must be gone this long before it counts as ended
FOLLOW_S = (60, 300, 900)  # price is read this long after a stack ends


def regular_hours(now):
    """Calls are made 09:30-16:00 ET on weekdays only: the thin pre-market book makes 200 shares look like a wall."""
    d = datetime.datetime.fromtimestamp(now, ET)
    # shortcut: holidays and 13:00 half days are not known, add a calendar if calls on those days get graded
    return d.weekday() < 5 and 570 <= d.hour * 60 + d.minute < 960


class Watcher:
    """One stock. update() takes a whole book and returns the calls it makes right now."""

    def __init__(self, sym):
        self.sym, self.last, self.mid = sym, None, None
        self.walls, self.pending, self.sizes = {}, {}, {"buyers": {}, "sellers": {}}
        self.shares = []  # (time, buyers' share of the resting shares near price)
        self.live, self.follow = {}, []  # stacks on the book now (per side), and ended stacks waiting for their price follow-ups

    @staticmethod
    def bands(levels, side):
        out = {}
        for price, volume in levels:
            c = round(price * 100)
            b = c // BAND * BAND if side == "buyers" else -(-c // BAND) * BAND
            out[b] = out.get(b, 0) + volume
        return out

    def dist(self, side, band):
        edge = band + BAND - 1 if side == "buyers" else band - BAND + 1
        return max(0, self.mid - edge if side == "buyers" else edge - self.mid)

    def update(self, t, bids, asks):
        if not bids or not asks:
            return []
        best = {"buyers": round(bids[0][0] * 100), "sellers": round(asks[0][0] * 100)}
        if best["buyers"] > best["sellers"]:  # crossed book: seen in 2-4% of updates on 2026-11-30
            return []
        if self.last is not None and t - self.last > GAP_S:
            self.walls, self.pending, self.shares = {}, {}, []
        self.last, self.mid = t, (best["buyers"] + best["sellers"]) / 2
        calls = []
        for side, levels in (("buyers", bids), ("sellers", asks)):
            sizes = self.sizes[side] = self.bands(levels, side)
            if len(sizes) < 5:
                continue
            far = min(sizes) if side == "buyers" else max(sizes)  # the outermost band is cut off by the depth limit
            typical = statistics.median(v for b, v in sizes.items() if b != far)
            for band, size in sizes.items():
                key = (side, band)
                if key in self.walls or size < LARGE_X * typical or self.dist(side, band) > NEAR:
                    self.pending.pop(key, None)
                elif t - self.pending.setdefault(key, t) >= LARGE_S:
                    del self.pending[key]
                    self.walls[key] = {"peak": size, "touch": None, "low": None, "through": None, "held": False}
            for key in [k for k in self.pending if k[0] == side and k[1] not in sizes]:
                del self.pending[key]
            for key in [k for k in self.walls if k[0] == side]:
                call = self.check(t, key, sizes.get(key[1], 0), best)
                if call:
                    calls.append(call)
        near = {side: sum(v for b, v in self.sizes[side].items() if self.dist(side, b) <= NEAR) for side in self.sizes}
        if sum(near.values()):
            self.shares = [x for x in self.shares if t - x[0] <= CONTROL_S] + [(t, near["buyers"] / sum(near.values()))]
        return calls

    def stack_of(self, side):
        """The stack closest to price on this side, or None: {side, near, far, n, total, bands} (prices in whole cents)."""
        runs, run = [], []
        for b in sorted(b for (s, b) in self.walls if s == side):
            if run and b - run[-1] > STACK_GAP:
                runs.append(run)
                run = []
            run.append(b)
        runs.append(run)
        found = []
        for r in runs:
            total = sum(self.sizes[side].get(b, 0) for b in r)
            if len(r) >= STACK_N and total >= STACK_SHARES:
                near, far = (r[-1], r[0]) if side == "buyers" else (r[0], r[-1])
                found.append({"side": side, "near": near, "far": far, "n": len(r), "total": int(total), "bands": r})
        return min(found, key=lambda x: self.dist(side, x["near"])) if found else None

    def track(self, t, calls):
        """Follows each stack from the moment it forms until it has been gone STACK_END_S, then watches the price for FOLLOW_S more.
        Returns the finished rows (all follow-ups read). Log only: nothing here changes a call or a trade."""
        done = []
        if self.last == t:
            for side in ("buyers", "sellers"):
                st, lv = self.stack_of(side), self.live.get(side)
                if st and not lv:
                    lv = self.live[side] = {"t0": t, "p0": self.mid, "peak": 0, "n": 0, "near": st["near"], "pmin": self.mid, "pmax": self.mid, "gone": None, "calls": set()}
                if not lv:
                    continue
                lv["pmin"], lv["pmax"] = min(lv["pmin"], self.mid), max(lv["pmax"], self.mid)
                lv["calls"] |= {c["kind"] for c in calls if c["side"] == side}
                if st:
                    lv.update(gone=None, peak=max(lv["peak"], st["total"]), n=max(lv["n"], st["n"]), near=st["near"])
                    continue
                lv["gone"] = t if lv["gone"] is None else lv["gone"]
                if t - lv["gone"] >= STACK_END_S:
                    del self.live[side]
                    k = lv["calls"]
                    outcome = "EATEN" if "EATEN" in k else "PULLED" if "PULLED" in k else "HELD" if "HOLDING" in k else "FADED"
                    self.follow.append({"t_end": t, "p_end": self.mid, "row": {
                        "id": "%s|%s|%d" % (self.sym, side, lv["t0"]), "t0": round(lv["t0"], 1), "sym": self.sym, "side": side, "n": lv["n"],
                        "peak": int(lv["peak"]), "near": lv["near"] / 100, "p0": round(lv["p0"] / 100, 3), "p_end": round(self.mid / 100, 3),
                        "dur_s": round(t - STACK_END_S - lv["t0"]), "pmin": round(lv["pmin"] / 100, 3), "pmax": round(lv["pmax"] / 100, 3), "outcome": outcome}})
        for f in list(self.follow):
            for h in FOLLOW_S:
                key = "m%d" % h
                if key not in f["row"] and self.last == t and t - f["t_end"] >= h:
                    f["row"][key] = round((self.mid - f["p_end"]) / 100, 3)  # dollars, + = price went up
            if all(("m%d" % h) in f["row"] for h in FOLLOW_S):
                self.follow.remove(f)
                done.append(f["row"])
        return done

    def flush(self):
        """Market closed: finish what is waiting, with the follow-ups it did not get left empty."""
        rows = [dict({"m%d" % h: None for h in FOLLOW_S}, **f["row"]) for f in self.follow]
        self.live, self.follow = {}, []
        return rows

    def control(self):
        return round(sum(s for _, s in self.shares) / len(self.shares), 2) if self.shares else None

    def check(self, t, key, size, best):
        side, band = key
        w, away = self.walls[key], self.dist(side, band)

        def call(kind):
            return {"sym": self.sym, "kind": kind, "side": side, "level": band / 100, "size": int(size),
                    "peak": int(w["peak"]), "price": round(self.mid / 100, 3)}

        if (best["buyers"] < band) if side == "buyers" else (best["sellers"] > band):
            w["through"] = t if w["through"] is None else w["through"]
            if t - w["through"] >= FLICKER_S:
                del self.walls[key]
                return call("EATEN")
            return None
        w["through"] = None
        if away > NEAR:
            del self.walls[key]
        elif away > PULL_AWAY:
            w["touch"] = None
            if away > 2 * PULL_AWAY:
                w["held"] = False  # price left; a new visit can call HOLDING again
            if size < PULL_LEFT * w["peak"]:
                w["low"] = t if w["low"] is None else w["low"]
                if t - w["low"] >= FLICKER_S:
                    del self.walls[key]
                    return call("PULLED")
            else:
                w["low"], w["peak"] = None, max(w["peak"], size)
        else:
            w["low"] = None
            if away > TOUCH or size < HOLD_LEFT * w["peak"]:
                w["touch"] = None
            else:
                w["touch"] = t if w["touch"] is None else w["touch"]
                if not w["held"] and t - w["touch"] >= HOLD_S:
                    w["held"] = True
                    return call("HOLDING")
        return None

    def view(self):
        if self.mid is None:
            return None

        def rows(side, near_first):
            st = self.stack_of(side)
            lo, hi = (min(st["bands"]), max(st["bands"])) if st else (1, 0)  # every row from the first to the last wall of the stack, gaps included
            return [{"level": b / 100, "size": int(v), "large": (side, b) in self.walls, "stack": lo <= b <= hi}
                    for b, v in sorted(self.sizes[side].items(), reverse=near_first)[:7]]

        testing = [{"side": s, "level": b / 100, "left": round(self.sizes[s].get(b, 0) / w["peak"], 2)}
                   for (s, b), w in self.walls.items() if self.dist(s, b) <= PULL_AWAY]
        stacks = [{"side": x["side"], "near": x["near"] / 100, "far": x["far"] / 100, "n": x["n"], "total": x["total"]}
                  for x in (self.stack_of("buyers"), self.stack_of("sellers")) if x]
        return {"price": round(self.mid / 100, 3), "buyers": rows("buyers", True), "sellers": rows("sellers", False),
                "testing": testing, "control": self.control(), "stacks": stacks}


PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Book panel</title><style>
body{margin:0;background:#10141a;color:#e8edf2;font:14px/1.4 system-ui,sans-serif;padding:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
.card{background:#171d25;border:1px solid #2a333f;border-radius:8px;padding:10px}
h2{margin:0 0 6px;font-size:18px;display:flex;justify-content:space-between}
.call{font-size:26px;font-weight:800;padding:8px;border-radius:6px;text-align:center;margin-bottom:8px;background:#232d39}
.call small{display:block;font-size:13px;font-weight:500}
.UP{background:#0f3d2a;color:#7ef0b4}.DOWN{background:#4a1620;color:#ff9aa6}.NO{background:#4a3300;color:#ffd36b}
.tag{font-weight:800;padding:1px 6px;border-radius:4px}
.STALE{background:#b3202e;color:#fff}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td{padding:2px 6px;height:20px;white-space:nowrap}
td.p{text-align:center;width:90px}.l{text-align:right}
.bar{display:inline-block;height:12px;vertical-align:middle;border-radius:2px}.b{background:#2f8f68}.a{background:#b4505c}
tr.wall{background:#232d39;font-weight:700}
tr.now td{border-top:2px solid #6aa9ff;border-bottom:2px solid #6aa9ff;color:#9cc7ff;text-align:center}
.log td{border-top:1px solid #2a333f}p{color:#9fb0c0}
.ctl{text-align:center;font-weight:800;border-radius:6px;padding:5px;margin-bottom:6px;background:#8896a3;color:#000}
body.mini{background:#fff;color:#0f1c26;padding:2px;font-size:13px}.mini p,.mini details,.mini #logbox{display:none}
.mini .card{background:#fff;border-color:#dde5ec}.mini .call{background:#f5f7fa;font-size:19px}.mini .UP{background:#e3f4ec;color:#0b8f55}
.mini .DOWN{background:#fbe7ea;color:#cc2d44}.mini .NO{background:#fff1d6;color:#8a5200}.mini .STALE{background:#b3202e;color:#fff}
.mini tr.wall{background:#f0f3f6}.mini tr.now td{color:#1c6fc4}
.mini table{table-layout:fixed;font-size:12px}.mini td{padding:1px 2px;overflow:hidden}.mini td:first-child{width:42%}.mini td.p{width:56px}
.mini .bar{max-width:48px}.mini .tag{padding:1px 2px;font-size:11px}body.mini{overflow-x:hidden}
.tag.flip{color:#c98a1b}tr.stk td{background:#3a2330}tr.stk.b td{background:#16382b}.tag.stk{background:#6a2a3c;color:#ffd0d8}.tag.stk.b{background:#1d6b49;color:#d3ffe9}
.mini tr.stk td{background:#fbe7ea}.mini tr.stk.b td{background:#e3f4ec}.mini .tag.stk{background:#cc2d44;color:#fff}.mini .tag.stk.b{background:#0b8f55}</style>
<p>Live book from Moomoo. Not tested as a signal. Places no orders.</p>
<details class="card" style="margin-bottom:12px"><summary style="cursor:pointer">What the six messages mean</summary><div class="grid" id="six" style="margin-top:8px"></div></details>
<div class="grid" id="g"></div>
<section class="card" id="logbox" style="margin-top:12px"><h2>Calls today</h2><table class="log" id="log"></table></section>
<script>
const SYMS=['SPY','QQQ'],$=id=>document.getElementById(id),n=v=>v.toLocaleString('en-US');let STK=[];
for(const s of SYMS){$('g').insertAdjacentHTML('beforeend',`<section class="card"><h2><span>${s}</span><span id="${s}p">-</span></h2>
<p style="margin:0 0 6px"><label>My level &#9733; <input id="${s}l" size="7"></label></p><div class="ctl" id="${s}k"></div><div class="call" id="${s}c" aria-live="polite">waiting</div><table id="${s}t"></table></section>`);
 const i=$(s+'l');i.value=localStorage.getItem(s)||'';i.oninput=()=>localStorage.setItem(s,i.value);}
const ACT={
 'HOLDING buyers':['UP','▲ BUY OPPORTUNITY','Support is holding. Calls side. Wrong if price drops under this level.'],
 'HOLDING sellers':['DOWN','▼ PUT OPPORTUNITY','Ceiling is holding. Puts side, or take profit on calls. Wrong if price climbs over it.'],
 'EATEN sellers':['UP','▲ BREAKOUT: BUY SIDE','The ceiling broke. Calls side. Get out of puts.'],
 'EATEN buyers':['DOWN','▼ SUPPORT BROKE','Get out of calls. Puts side.'],
 'PULLED buyers':['NO','✖ FAKE FLOOR: DO NOT BUY','The buyers left before price got there. Do not lean on this level.'],
 'PULLED sellers':['NO','✖ FAKE CEILING: NO PUTS','The sellers left before price got there. Price may keep climbing.']};
function row(s,side,r,max,hit){const lv=parseFloat($(s+'l').value),c=Math.round(lv*100),
 band=side==='buyers'?Math.floor(c/5)*5:Math.ceil(c/5)*5,star=band===Math.round(r.level*100)?' &#9733;':'';
 const bar=`<span class="bar ${side==='buyers'?'b':'a'}" style="width:${Math.round(45*r.size/max)}%"></span>`,tag=r.large?(side==='buyers'?'SUPPORT ':'CEILING '):'';
 const act=hit&&hit.show===side&&hit.level===r.level?ACT[hit.kind+' '+hit.side]:null,flip=parseFloat(new URLSearchParams(location.hash.slice(1)).get(s)),fc=Math.round(flip*100),
 atFlip=(side==='buyers'?Math.floor(fc/5)*5:Math.ceil(fc/5)*5)===Math.round(r.level*100),
 sk=STK.find(k=>k.side===side&&k.near===r.level),sw=side==='buyers'?'b':'',
 mark=act?`<span class="tag ${act[0]}">${act[1]}</span>`:sk?`<span class="tag stk ${sw}">${side==='buyers'?'▲ BUY':'▼ SELL'} STACK ×${sk.n} · ${n(sk.total)}</span>`:atFlip?'<span class="tag flip">◆ GAMMA FLIP</span>':'';
 const mid=`<td class="p">${r.level.toFixed(2)}${star}</td>`;
 return `<tr class="${r.large?'wall':''}${r.stack?' stk '+(side==='buyers'?'b':''):''}">`+(side==='buyers'?`<td class="l">${tag}${n(r.size)} ${bar}</td>${mid}<td>${mark}</td>`:`<td class="l">${mark}</td>${mid}<td>${bar} ${n(r.size)} ${tag}</td>`)+'</tr>';}
const MINI=location.search==='?mini',DEEP=MINI?5:7;if(MINI)document.body.className='mini';
// darker = more lopsided; the words and the arrow say it too, not only the colour
function control(el,p){el.style.background=el.style.color='';
 if(p==null){el.textContent='side in control: -';return}
 const pct=Math.round(p*100),lead=Math.abs(p-0.5);
 if(lead<0.05){el.textContent=`EVEN · buyers ${pct}% / sellers ${100-pct}%`;return}
 const k=Math.min(1,(lead-0.05)/0.2),light=85-63*k;
 el.style.background=`hsl(${p>0.5?150:355} 70% ${light}%)`;el.style.color=light>55?'#000':'#fff';
 el.textContent=p>0.5?`▲ BUYERS IN CONTROL ${pct}%`:`▼ SELLERS IN CONTROL ${100-pct}%`}
function draw(d){for(const s of SYMS){const x=d.syms[s],c=$(s+'c');
 if(!x||!x.view){c.className='call STALE';c.textContent='NO BOOK YET';continue}
 const v=x.view;STK=v.stacks||[];const last=d.calls.filter(k=>k.sym===s).pop(),max=Math.max(1,...v.buyers.concat(v.sellers).map(r=>r.size));
 $(s+'p').textContent=v.price.toFixed(2);
 control($(s+'k'),x.age>2?null:v.control);
 if(x.age>2){c.className='call STALE';c.innerHTML=`STALE<small>no book update for ${Math.round(x.age)} s</small>`}
 else if(!d.open){c.className='call';c.innerHTML='NO CALLS<small>outside 9:30-16:00 ET the book is too thin</small>'}
 else if(last&&d.now-last.t<60){const a=ACT[last.kind+' '+last.side];c.className='call '+a[0];c.innerHTML=`${a[1]} ${last.level.toFixed(2)}<small>${a[2]}</small><small>${Math.round(d.now-last.t)} s ago · untested idea, your decision</small>`}
 else if(v.testing.length){const w=v.testing[0];c.className='call';c.innerHTML=`WAIT ${w.level.toFixed(2)}<small>Price is at the ${w.side==='buyers'?'support':'ceiling'}, ${Math.round(w.left*100)}% still there. No answer yet.</small>`}
 else{c.className='call';c.innerHTML='NOTHING TO DO<small>price is not at a wall</small>'}
 const hit=last&&d.open&&x.age<=2&&d.now-last.t<60?{...last}:null;
 if(hit)hit.show=v[hit.side].some(r=>r.level===hit.level)?hit.side:hit.side==='buyers'?'sellers':'buyers';
 $(s+'t').innerHTML=v.sellers.slice(0,DEEP).reverse().map(r=>row(s,'sellers',r,max,hit)).join('')+`<tr class="now"><td colspan="3">price ${v.price.toFixed(2)}</td></tr>`+v.buyers.slice(0,DEEP).map(r=>row(s,'buyers',r,max,hit)).join('')}
 $('log').innerHTML=d.calls.slice(-15).reverse().map(k=>`<tr><td>${k.at.slice(11,19)} ET</td><td>${k.sym}</td><td><b>${k.kind}</b> ${k.level.toFixed(2)} ${k.side}</td><td>price then ${k.price.toFixed(2)}</td></tr>`).join('')||'<tr><td>none yet</td></tr>';}
async function tick(){try{draw(await (await fetch('/state',{cache:'no-store'})).json())}
 catch(e){for(const s of SYMS){$(s+'c').className='call STALE';$(s+'c').textContent='PANEL PROGRAM STOPPED'}}setTimeout(tick,300)}
for(const [k,a] of Object.entries(ACT)){const [kind,side]=k.split(' ');$('six').insertAdjacentHTML('beforeend',`<div class="call ${a[0]}" style="margin:0;font-size:18px">${a[1]}<small>${a[2]}</small><small>when a ${side}' wall is ${kind}</small></div>`)}
tick();
</script>"""

LOCK = threading.Lock()
WATCH = {s.split(".")[1]: Watcher(s.split(".")[1]) for s in STOCKS}
CALLS = []
SNAPPED = {}  # sym -> time of the last saved snapshot
SNAP_S = 5    # seconds between saved snapshots (docs/book-auto-shadow-spec.md)
STACK_DONE = []  # finished stack rows, sent with every feed message for 2 minutes (the server skips repeats)
VOL = {}      # sym -> today's option volume by strike, for the lines on James's chart
VOL_S = 30    # seconds between option chain reads
VOL_BAND = 0.02


def vol_rows(rows):
    """(strike, 'CALL' or 'PUT', volume) -> [[strike, calls, puts]], strikes with no volume left out."""
    out = {}
    for strike, kind, volume in rows:
        out.setdefault(float(strike), [0, 0])[0 if str(kind).upper() == "CALL" else 1] += int(volume or 0)
    return [[k, c, p] for k, (c, p) in sorted(out.items()) if c + p > 0]


def vol_loop(ctx, ok):
    """Quote requests only: today's expiry, strikes within 2% of price."""
    chains, said = {}, None
    while True:
        time.sleep(VOL_S)
        now = time.time()
        if not regular_hours(now):
            continue
        day = datetime.datetime.fromtimestamp(now, ET).date().isoformat()
        for code in STOCKS:
            sym = code.split(".")[1]
            try:
                mid = WATCH[sym].mid
                if mid is None:
                    continue
                if (sym, day) not in chains:
                    ret, ch = ctx.get_option_chain(code, start=day, end=day)
                    if ret != ok or not len(ch):
                        raise RuntimeError("no option chain: %s" % (ch if ret != ok else "empty"))
                    chains[(sym, day)] = list(zip(ch["code"], ch["strike_price"]))
                px = mid / 100
                codes = [c for c, k in chains[(sym, day)] if abs(k - px) <= VOL_BAND * px][:400]
                ret, d = ctx.get_market_snapshot(codes)
                if ret != ok:
                    raise RuntimeError("no option snapshot: %s" % d)
                with LOCK:
                    VOL[sym] = {"t": now, "rows": vol_rows(zip(d["option_strike_price"], d["option_type"], d["volume"]))}
                state = "ok"
            except Exception as e:  # the book feed must keep running whatever the chain does
                state = "failed: %s" % str(e)[:120]
            if state != said:
                said = state
                print("option volume:", sym, state)
FEED_URL = "https://scalp-city-server.onrender.com/api/bookfeed"  # James's own server (docs/auto-v2-v3-spec.md)


def feed_key():
    """BOOK_FEED_KEY from the environment, or from the user variables if this window is older than the setx."""
    key = os.environ.get("BOOK_FEED_KEY")
    if not key:
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as h:
                key = winreg.QueryValueEx(h, "BOOK_FEED_KEY")[0]
        except (ImportError, OSError):
            key = None
    return key


def feed_message(now):
    with LOCK:
        syms = {s: {"price": round(w.mid / 100, 3), "control": w.control(),
                    "walls": [{"side": side, "level": b / 100, "size": int(w.sizes[side].get(b, 0))} for side, b in w.walls]}
                for s, w in WATCH.items() if w.last is not None and now - w.last <= 5}
        calls = [{k: c[k] for k in ("t", "sym", "kind", "side", "level", "peak")} for c in CALLS[-40:] if now - c["t"] <= 30]
        vol = {s: v for s, v in VOL.items() if now - v["t"] <= 120}
        stacks = [r for r, t in STACK_DONE if now - t <= 120][-20:]
    return {"now": now, "syms": syms, "calls": calls, "vol": vol, "stacks": stacks}


def feed_loop(key):
    """Every 2 s in market hours. A call is also in the next messages for 30 s; the server ignores repeats."""
    said = None
    while True:
        time.sleep(2)
        now = time.time()
        if not regular_hours(now):
            continue
        msg = feed_message(now)
        if not msg["syms"]:
            continue
        try:
            req = urllib.request.Request(FEED_URL, json.dumps(msg).encode(), {"Content-Type": "application/json", "x-feed-key": key})
            urllib.request.urlopen(req, timeout=5).close()
            state = "ok"
        except OSError as e:
            state = "failed: %s" % getattr(e, "code", type(e).__name__)  # never print the request: it carries the key
        if state != said:
            said = state
            print("feed to the server:", state)


def save(kind, rows):
    os.makedirs(LOG_DIR, exist_ok=True)
    with open(os.path.join(LOG_DIR, "%s-%s.jsonl" % (kind, rows[0]["at"][:10])), "a", encoding="utf-8") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)


def on_book(code, bids, asks, now=None):
    now = time.time() if now is None else now
    sym = code.split(".")[1]
    with LOCK:
        new = WATCH[sym].update(now, [(lv[0], lv[1]) for lv in bids], [(lv[0], lv[1]) for lv in asks])
        if not regular_hours(now):
            new = []
            WATCH[sym].walls, WATCH[sym].pending, WATCH[sym].shares = {}, {}, []  # nothing seen on the thin book carries into 09:30
        for c in new:
            c.update(control=WATCH[sym].control(), t=now, at=datetime.datetime.fromtimestamp(now, ET).isoformat(timespec="seconds"))
            CALLS.append(c)
        w, snap = WATCH[sym], None
        fin = w.track(now, new) if regular_hours(now) else w.flush()
        for r in fin:
            r["at"] = datetime.datetime.fromtimestamp(r["t0"], ET).isoformat(timespec="seconds")
            STACK_DONE.append((r, now))
        del STACK_DONE[:-200]
        if w.last == now and regular_hours(now) and now - SNAPPED.get(sym, 0) >= SNAP_S:
            SNAPPED[sym] = now
            snap = {"t": round(now, 1), "at": datetime.datetime.fromtimestamp(now, ET).isoformat(timespec="seconds"), "sym": sym,
                    "price": round(w.mid / 100, 3), "control": w.control(),
                    "walls": [{"side": side, "level": b / 100, "size": int(w.sizes[side].get(b, 0)), "peak": int(x["peak"])}
                              for (side, b), x in w.walls.items()]}
    if snap:
        save("snaps", [snap])
    if fin:
        save("stacks", fin)
        for r in fin:
            print(r["at"][11:19], r["sym"], "STACK ended", r["side"], r["outcome"], r["near"])
    if new:
        save("calls", new)
        for c in new:
            print(c["at"][11:19], c["sym"], c["kind"], c["level"], c["side"])


def state():
    now = time.time()
    with LOCK:
        syms = {s: {"view": w.view(), "age": None if w.last is None else round(now - w.last, 1)} for s, w in WATCH.items()}
        is_open = regular_hours(now)
        if not is_open:
            for x in syms.values():
                if x["view"]:
                    x["view"]["testing"] = []
                    x["view"]["control"] = None
                    x["view"]["stacks"] = []
                    for r in x["view"]["buyers"] + x["view"]["sellers"]:
                        r["large"] = r["stack"] = False
        return {"now": now, "open": is_open, "syms": syms, "calls": CALLS[-200:]}


class Web(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/state":
            body, kind = json.dumps(state()), "application/json"
        elif self.path.split("?")[0] == "/":
            body, kind = PAGE, "text/html; charset=utf-8"
        else:
            self.send_error(404)
            return
        data = body.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def selftest():
    global LOG_DIR
    LOG_DIR = tempfile.mkdtemp()  # never write test rows into the real logs
    def book(price, bid_wall=None, wall_size=20000):
        """A flat book of 1,000-share penny levels around price (cents), optionally with a buyers' wall."""
        bids = [((price - 1 - i) / 100, 1000) for i in range(60)]
        asks = [((price + 1 + i) / 100, 1000) for i in range(60)]
        if bid_wall:
            bids = [(p, wall_size / 5 if bid_wall <= round(p * 100) < bid_wall + 5 else v) for p, v in bids]
        return bids, asks

    def run(w, start, seconds, **kw):
        out = []
        for i in range(int(seconds * 2) + 1):
            out += w.update(start + i / 2, *book(**kw))
        return [c["kind"] for c in out]

    w = Watcher("SPY")
    assert run(w, 0, 11, price=50015, bid_wall=49995) == [] and ("buyers", 49995) in w.walls
    assert run(w, 11.5, 8, price=50001, bid_wall=49995) == ["HOLDING"]  # once, not every update
    assert run(w, 20, 3, price=49990) == ["EATEN"]

    w = Watcher("SPY")
    run(w, 0, 11, price=50015, bid_wall=49995)
    assert run(w, 11.5, 3, price=50015) == ["PULLED"]

    w = Watcher("SPY")
    assert run(w, 0, 5, price=50015, bid_wall=49995) == [] and not w.walls  # under 10 s is not LARGE
    run(w, 5.5, 11, price=50015, bid_wall=49995)
    assert w.walls and run(w, 30, 3, price=50015) == []  # after a silence the wall is forgotten, not "pulled"

    flat, heavy = Watcher("SPY"), Watcher("SPY")
    flat.update(0, *book(50015))
    heavy.update(0, *book(50015, bid_wall=49995))
    assert flat.control() == 0.5 and heavy.control() > 0.55
    assert w.update(40, [(500.10, 1)], [(500.00, 1)]) == []  # crossed book ignored
    assert Watcher.bands([(500.01, 1), (500.05, 1)], "sellers") == {50005: 2}
    assert Watcher.bands([(499.99, 1), (499.95, 1)], "buyers") == {49995: 2}
    at = lambda h, m: datetime.datetime(2030, 1, 2, h, m, tzinfo=ET).timestamp()  # a Wednesday
    assert [regular_hours(at(*x)) for x in ((9, 29), (9, 30), (15, 59), (16, 0))] == [False, True, True, False]
    code, w = "US.SPY", WATCH["SPY"]
    for i in range(41):  # a wall sits on the book 09:29:20-09:29:40, price goes through it after 09:30
        on_book(code, *book(50015, bid_wall=49995), now=at(9, 29) + 20 + i / 2)
    assert not w.walls and not w.pending
    for i in range(9):
        on_book(code, *book(49990), now=at(9, 30) + i / 2)
    assert CALLS == []
    with open(os.path.join(LOG_DIR, "snaps-2030-01-02.jsonl"), encoding="utf-8") as f:
        rows = [json.loads(x) for x in f]
    assert len(rows) == 1 and rows[0]["sym"] == "SPY" and rows[0]["price"] == 499.9  # regular hours only, once per SNAP_S
    assert vol_rows([(725.0, "CALL", 5), (725.0, "PUT", 2), (726.0, "PUT", 0)]) == [[725.0, 5, 2]]
    msg = feed_message(at(9, 30) + 4)
    assert msg["syms"]["SPY"]["price"] == 499.9 and msg["calls"] == [] and "key" not in json.dumps(msg)
    # stacks (log only): three big neighbouring bands on the sell side form one, it ends, and the price is read 1, 5 and 15 minutes later
    def sbook(price, walls=()):
        asks = [((price + 1 + i) / 100, 4000 if any(wb - 4 <= price + 1 + i <= wb for wb in walls) else 1000) for i in range(60)]  # a wall is a 5-cent band, 4x the normal shares per level
        return [((price - 1 - i) / 100, 1000) for i in range(60)], asks

    def go(w, start, seconds, price, walls=()):
        out = []
        for i in range(int(seconds * 2) + 1):
            t = start + i / 2
            out += w.track(t, w.update(t, *sbook(price, walls))) or []
        return out
    STACK = (50005, 50010, 50020)  # neighbours 5c and 10c apart
    w = Watcher("SPY")
    assert go(w, 0, 11, 50000, walls=(50005,)) == [] and w.stack_of("sellers") is None, "one wall is not a stack"
    w = Watcher("SPY")
    go(w, 0, 11, 50000, walls=(50005, 50020, 50035))
    assert w.stack_of("sellers") is None, "neighbours more than 10c apart are not a stack"
    w = Watcher("SPY")
    go(w, 0, 11, 50000, walls=STACK)
    st = w.stack_of("sellers")
    assert st and st["n"] == 3 and st["near"] == 50005 and st["far"] == 50020 and st["total"] >= STACK_SHARES and w.stack_of("buyers") is None
    v = w.view()
    assert [r["stack"] for r in v["sellers"]][:5] == [True, True, True, True, False] and v["stacks"][0]["n"] == 3 and v["stacks"][0]["side"] == "sellers"
    assert go(w, 11.5, 4, 49950) == []  # price left (more than 30c away): nothing finishes until the price follow-ups are in
    assert len(w.follow) == 1 and w.follow[0]["row"]["outcome"] == "FADED" and w.follow[0]["row"]["n"] == 3
    rows = go(w, 20, 1, 49950) + go(w, 80, 1, 50010) + go(w, 400, 1, 49900) + go(w, 1000, 1, 50000)
    assert len(rows) == 1 and (rows[0]["m60"], rows[0]["m300"], rows[0]["m900"]) == (0.6, -0.5, 0.5) and not w.follow
    w = Watcher("SPY")
    go(w, 0, 11, 50000, walls=STACK)
    go(w, 11.5, 4, 50060)  # price runs through where the stack was
    assert w.follow and w.follow[0]["row"]["outcome"] == "EATEN"
    w = Watcher("SPY")
    go(w, 0, 11, 50000, walls=STACK)
    go(w, 11.5, 4, 50000)  # the sellers take the orders away while price waits
    assert w.follow and w.follow[0]["row"]["outcome"] == "PULLED"
    assert w.flush()[0]["m900"] is None and not w.follow  # the market closed first
    print("selftest passed")


def main():
    try:
        from moomoo import RET_OK, RET_ERROR, OpenQuoteContext, OrderBookHandlerBase, SubType
    except ImportError:
        sys.exit("The moomoo package is not installed. Run:  pip install moomoo-api")

    class Books(OrderBookHandlerBase):
        def on_recv_rsp(self, rsp_pb):
            ret, data = self.parse_rsp_pb(rsp_pb)
            if ret != RET_OK:
                print("book error:", data)
                return RET_ERROR, data
            on_book(data["code"], data.get("Bid") or [], data.get("Ask") or [])
            return RET_OK, data

    ThreadingHTTPServer.allow_reuse_address = False  # Windows would otherwise let a second copy share the port
    web = ThreadingHTTPServer(WEB, Web)
    ctx = OpenQuoteContext(host=OPEND[0], port=OPEND[1])  # quotes only
    try:
        ctx.set_handler(Books())
        ret, msg = ctx.subscribe(STOCKS, [SubType.ORDER_BOOK], subscribe_push=True)
        if ret != RET_OK:
            sys.exit("Moomoo refused the book subscription: %s" % msg)
        key = feed_key()
        if key:
            threading.Thread(target=feed_loop, args=(key,), daemon=True).start()
            threading.Thread(target=vol_loop, args=(ctx, RET_OK), daemon=True).start()
        else:
            print("BOOK_FEED_KEY is not set: nothing is sent to the server")
        print("Panel: http://%s:%d   (Ctrl+C to stop)" % WEB)
        web.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        ctx.close()


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else main()
