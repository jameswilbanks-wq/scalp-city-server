"""READ-ONLY Moomoo PAPER probe for the wheel idea (docs/wheel-strategy-draft-2026-12-04.md, Phase 0). James 2026-12-04: "yes, start with step 1".
Run by hand on James's PC with OpenD running on 127.0.0.1:11111:   python moomoo_wheel_probe.py
Safety: the trade side goes ONLY through moomoo_paper_guard.PaperOnly (simulated account fixed inside, read queries only, no order methods, real accounts dropped and never shown).
Writes nothing to disk and prints no account ids. Quote calls are plain reads.
Prints: (1) the simulated account flags, (2) its virtual funds and positions, (3) a SPY put chain 21-35 days out with Moomoo's own delta, bid/ask and open interest."""
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

from moomoo_paper_guard import PaperOnly, PaperGuardError

HOST, PORT = '127.0.0.1', 11111


def show(df, cols):
    keep = [c for c in cols if c in df.columns]
    print(df[keep].to_string(index=False) if len(df) else '(none)')


def main():
    try:
        import moomoo as ft
    except Exception as e:
        print('moomoo-api is not installed: pip install moomoo-api', e); return 1
    et = ZoneInfo('America/New_York')
    print('== 1. paper account')
    try:
        ctx = ft.OpenSecTradeContext(filter_trdmarket=ft.TrdMarket.US, host=HOST, port=PORT, security_firm=ft.SecurityFirm.FUTUINC)
        paper = PaperOnly(ctx, ft)
        try:
            print('simulated US account flags:', paper.flags, '| other accounts hidden by the guard:', paper.other_accounts_hidden)
            print('== 2. virtual funds')
            show(paper.info(), ['currency', 'total_assets', 'cash', 'market_val', 'power', 'available_funds', 'max_power_short', 'initial_margin', 'maintenance_margin', 'risk_level', 'long_mv', 'short_mv'])
            pos = paper.positions()
            print('open simulated positions:', len(pos))
            show(pos, ['code', 'stock_name', 'qty', 'position_side', 'cost_price', 'nominal_price'])
        finally:
            paper.close()
    except PaperGuardError as e:
        print('guard stopped the probe (this is the safety working):', e)
    except Exception as e:
        print('trade-side read failed:', repr(e))
    qctx = ft.OpenQuoteContext(host=HOST, port=PORT)
    try:
        ret, snap = qctx.get_market_snapshot(['US.SPY'])
        if ret != ft.RET_OK:
            print('snapshot failed:', snap); return 1
        px = float(snap.iloc[0]['last_price']); print('\n== 3. SPY last %.2f at %s ET' % (px, datetime.now(et).strftime('%H:%M:%S')))
        ret, exps = qctx.get_option_expiration_date(code='US.SPY')
        if ret != ft.RET_OK:
            print('expiration dates failed:', exps); return 1
        today = datetime.now(et).date()
        pick = [d for d in exps['strike_time'] if 21 <= (datetime.strptime(d, '%Y-%m-%d').date() - today).days <= 35]
        print('expiries 21-35 days out:', pick)
        if not pick:
            print('none in range'); return 0
        exp = pick[0]
        ret, ch = qctx.get_option_chain(code='US.SPY', start=exp, end=exp, option_type=ft.OptionType.PUT)
        if ret != ft.RET_OK:
            print('option chain failed:', ch); return 1
        ch = ch[(ch['strike_price'] < px) & (ch['strike_price'] > px * 0.90)].sort_values('strike_price', ascending=False)
        codes = list(ch['code'])[:40]
        ret, sn = qctx.get_market_snapshot(codes)
        if ret != ft.RET_OK:
            print('option snapshot failed:', sn); return 1
        print('expiry %s, puts between 90%% and 100%% of price (%d shown), Moomoo greeks and quotes:' % (exp, len(codes)))
        show(sn.sort_values('option_strike_price', ascending=False) if 'option_strike_price' in sn.columns else sn,
             ['code', 'option_strike_price', 'bid_price', 'ask_price', 'last_price', 'option_delta', 'option_implied_volatility', 'option_open_interest', 'volume'])
        if 'option_delta' in sn.columns:
            band = sn[(sn['option_delta'] <= -0.18) & (sn['option_delta'] >= -0.42)]
            print("puts with delta -0.42..-0.18 (the article's band):", len(band))
    finally:
        qctx.close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
