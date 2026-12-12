"""Download completed 1-minute crypto bars (public endpoint, read-only, no orders) to data/<SYM>_1m.csv and report coverage. Never fills gaps."""
import csv, json, sys, time
from datetime import datetime, timezone
from urllib.parse import urlencode
from urllib.request import Request, urlopen
iso = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")
def pull(sym, days):
    end = int(time.time()) // 60 * 60 - 120
    params = dict(symbols=sym, timeframe="1Min", start=iso(end - days * 86400), end=iso(end), limit=10000, sort="asc")
    rows = []
    while True:
        url = "https://data.alpaca.markets/v1beta3/crypto/us/bars?" + urlencode(params)
        for attempt in range(5):
            try:
                with urlopen(Request(url), timeout=60) as r: d = json.load(r)
                break
            except Exception as e:
                if attempt == 4: raise
                time.sleep(2 * (attempt + 1))
        rows += (d.get("bars") or {}).get(sym, [])
        if not d.get("next_page_token"): return rows
        params["page_token"] = d["next_page_token"]
if __name__ == "__main__":
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 365
    for sym in ["BTC/USD", "ETH/USD"]:
        rows = pull(sym, days)
        f = "data/" + sym.replace("/", "") + "_1m.csv"
        with open(f, "w", newline="") as fh:
            w = csv.DictWriter(fh, ["t", "o", "h", "l", "c", "v", "n", "vw"], extrasaction="ignore"); w.writeheader(); w.writerows(rows)
        ts = [int(datetime.fromisoformat(b["t"].replace("Z", "+00:00")).timestamp()) for b in rows]
        gaps = [(b - a) // 60 - 1 for a, b in zip(ts, ts[1:]) if b - a > 60]
        zero = sum(float(b["v"]) == 0 for b in rows)
        print(sym, len(rows), "bars", rows[0]["t"], "->", rows[-1]["t"], "| expected", (ts[-1] - ts[0]) // 60 + 1, "| missing minutes", sum(gaps), "in", len(gaps), "gaps, longest", max(gaps or [0]), "| zero-volume", zero, "| median v", sorted(float(b["v"]) for b in rows)[len(rows) // 2])
