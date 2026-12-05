"""Moomoo PAPER mechanics drill for the wheel (docs/wheel-strategy-draft-2026-12-04.md step 3). James 2026-12-04: "yes, run 1,2,3 and push now".
Run by hand on James's PC (OpenD on 127.0.0.1:11111). Subcommands:
  python moomoo_wheel_drill.py quote [YYYY-MM-DD] [put|call]   list SPY puts (default) or calls for that expiry (default: today) with bid/ask/delta/OI, read only
  python moomoo_wheel_drill.py sell  OPTION_CODE [PRICE]   one guarded paper SELL (limit; default price = current bid)
  python moomoo_wheel_drill.py buy   OPTION_CODE [PRICE]   one guarded paper BUY to close an existing short (limit; default price = current ask)
  python moomoo_wheel_drill.py sellcall OPTION_CODE [PRICE]   same as sell, for a covered call once 100 SPY shares are held
  python moomoo_wheel_drill.py status                 simulated account funds, positions, open and recent orders
All trade-side calls go through moomoo_paper_guard.PaperOnly: simulated account fixed, 1 contract, limit orders only, covered shorts only, SPY options only, MOOMOO_ORDERS_OFF=1 stops orders.
Writes nothing to disk and prints no account ids."""
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

from moomoo_paper_guard import PaperOnly, PaperGuardError

HOST, PORT = '127.0.0.1', 11111


def show(df, cols):
    keep = [c for c in cols if c in df.columns]
    print(df[keep].to_string(index=False) if len(df) else '(none)')


def quote_of(ft, code):
    q = ft.OpenQuoteContext(host=HOST, port=PORT)
    try:
        ret, sn = q.get_market_snapshot([code])
        if ret != ft.RET_OK or len(sn) == 0:
            raise SystemExit('no quote for %s: %s' % (code, sn))
        r = sn.iloc[0]
        return float(r['bid_price']), float(r['ask_price'])
    finally:
        q.close()


def cmd_quote(ft, exp, kind='put'):
    et = ZoneInfo('America/New_York')
    q = ft.OpenQuoteContext(host=HOST, port=PORT)
    try:
        ret, snap = q.get_market_snapshot(['US.SPY'])
        px = float(snap.iloc[0]['last_price'])
        print('SPY last %.2f at %s ET, %s chain, expiry %s' % (px, datetime.now(et).strftime('%H:%M:%S'), kind, exp))
        ret, ch = q.get_option_chain(code='US.SPY', start=exp, end=exp, option_type=ft.OptionType.CALL if kind == 'call' else ft.OptionType.PUT)
        if ret != ft.RET_OK:
            raise SystemExit('chain failed: %s' % (ch,))
        lo, hi = (0.99, 1.06) if kind == 'call' else (0.97, 1.03)  # calls: out-of-the-money side matters for a covered call
        ch = ch[(ch['strike_price'] > px * lo) & (ch['strike_price'] < px * hi)].sort_values('strike_price', ascending=False)
        ret, sn = q.get_market_snapshot(list(ch['code'])[:40])
        show(sn.sort_values('option_strike_price', ascending=False), ['code', 'option_strike_price', 'bid_price', 'ask_price', 'last_price', 'option_delta', 'option_open_interest', 'volume'])
    finally:
        q.close()


def with_paper(fn):
    import moomoo as ft
    ctx = ft.OpenSecTradeContext(filter_trdmarket=ft.TrdMarket.US, host=HOST, port=PORT, security_firm=ft.SecurityFirm.FUTUINC)
    try:
        paper = PaperOnly(ctx, ft)
        try:
            return fn(ft, paper)
        finally:
            paper.close()
    except PaperGuardError as e:
        print('GUARD REFUSED:', e)
        return 2


def main():
    import moomoo as ft
    a = sys.argv[1:]
    if not a:
        print(__doc__); return 1
    cmd = a[0]
    if cmd == 'quote':
        rest = a[1:]; kind = 'call' if 'call' in rest else 'put'; dates = [x for x in rest if x[:2] == '20']
        cmd_quote(ft, dates[0] if dates else datetime.now(ZoneInfo('America/New_York')).strftime('%Y-%m-%d'), kind); return 0
    if cmd in ('sell', 'sellcall', 'buy'):
        code = a[1]
        bid, ask = quote_of(ft, code)
        side = 'BUY' if cmd == 'buy' else 'SELL'
        price = float(a[2]) if len(a) > 2 else (ask if side == 'BUY' else bid)
        print('%s %s limit %.2f (bid %.2f ask %.2f)' % (side, code, price, bid, ask))

        def go(ft_, paper):
            r = paper.place_limit(code, side, 1, price, bid, ask, 'wheel drill')
            show(r, ['order_id', 'code', 'trd_side', 'order_status', 'qty', 'price', 'dealt_qty', 'dealt_avg_price'])
            return 0
        return with_paper(go)
    if cmd == 'status':
        def st(ft_, paper):
            show(paper.info(), ['total_assets', 'cash', 'market_val', 'power', 'long_mv', 'short_mv'])
            pos = paper.positions(); print('positions:', len(pos))
            show(pos, ['code', 'qty', 'position_side', 'cost_price', 'nominal_price', 'pl_val'])
            od = paper.orders(); print('orders:', len(od))
            show(od, ['order_id', 'code', 'trd_side', 'order_status', 'qty', 'price', 'dealt_qty', 'dealt_avg_price', 'create_time', 'updated_time', 'last_err_msg'])
            return 0
        return with_paper(st)
    print(__doc__); return 1


if __name__ == '__main__':
    sys.exit(main())
