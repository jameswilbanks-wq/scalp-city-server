"""SPY pullback scalp, single-session event replay. Python 3.10+, standard library.
Usage: python spy_scalper.py session.csv   or   python spy_scalper.py --self-test

CSV header: ts,kind,close,high,low,volume,contract,bid,ask,bid_size,ask_size
All timestamps include an offset. Use US Eastern offsets for that session.
One normal full trading day per file, sorted by time. Supply uninterrupted SPY
one-minute completed regular-session bars from 09:31 ET (bar END). A bar's
timestamp is when it becomes available. kind=bar uses close/high/low/volume.
kind=quote uses standard OCC contract symbol, bid/ask and sizes in contracts.
Supply timestamped consolidated OPRA quotes for all relevant same-day strikes.
Use receipt times if available. Blank unused cells. USD prices, whole-cent
option quotes. Results depend on data completeness. No network or order routing.
"""
import argparse
import csv
import json
from collections import deque
from datetime import datetime, timedelta
from decimal import Decimal
from io import StringIO
from math import isfinite

HEADER = 'ts,kind,close,high,low,volume,contract,bid,ask,bid_size,ask_size'
FEE = 0.65  # assumed USD per side per contract
SLIP = 1    # cents per share per side

def cents(value):
    scaled = Decimal(value) * 100
    if not scaled.is_finite() or scaled != scaled.to_integral_value():
        raise ValueError('Expected a whole-cent option price')
    return int(scaled)

def replay(stream):
    history = deque(maxlen=6)
    trades = []
    pending = position = exit_order = cooldown = None
    previous = last_bar = session = None
    gross_volume = weighted = pnl = used_cash = 0.0
    signals = 0
    reader = csv.DictReader(stream)
    if reader.fieldnames != HEADER.split(','):
        raise ValueError('Unexpected CSV header')
    for r in reader:
        t = datetime.fromisoformat(r['ts'])
        offset = t.utcoffset()
        if offset not in (timedelta(hours=-4), timedelta(hours=-5)):
            raise ValueError('Use the correct Eastern offset for the session')
        if previous and (t < previous or t.date() != session):
            raise ValueError('Expected one ordered session per file')
        previous, session = t, t.date()
        minute = t.hour * 60 + t.minute
        if not 570 <= minute <= 960:
            raise ValueError('Expected regular-session data')
        if pending and t > pending[1] + timedelta(seconds=5):
            pending = None
        if r['kind'] == 'bar':
            if (t.second or t.microsecond or
                (not last_bar and minute != 571) or
                (last_bar and t-last_bar != timedelta(minutes=1))):
                raise ValueError('Missing or mislabeled minute bar')
            last_bar = t
            close, high, low, volume = (float(r[k]) for k in ('close','high','low','volume'))
            if not all(map(isfinite, (close,high,low,volume))) or not 0 < low <= close <= high or volume <= 0:
                raise ValueError('Invalid OHLCV')
            gross_volume += volume
            weighted += (high+low+close)/3 * volume
            vwap = weighted/gross_volume
            if (len(history) == 6 and 585 <= minute < 690 and
                not pending and not position and len(trades) < 6 and pnl > -40 and
                (not cooldown or t >= cooldown)):
                prev_close, prev_high, prev_low, prev_vwap = history[-1]
                rising = vwap > history[0][3]
                falling = vwap < history[0][3]
                side = None
                if rising and prev_low <= prev_vwap <= prev_close and close > max(prev_high,vwap):
                    side = 'C'
                if falling and prev_close <= prev_vwap <= prev_high and close < min(prev_low,vwap):
                    side = 'P'
                if side:
                    strike = int(Decimal(r['close']) + Decimal('0.5'))
                    symbol = f'SPY{t:%y%m%d}{side}{strike*1000:08d}'
                    pending = symbol, t
                    signals += 1
            history.append((close,high,low,vwap))
            continue
        if r['kind'] != 'quote':
            raise ValueError('Unknown event type')
        symbol = r['contract']
        if position and symbol == position[0]:
            if t-position[1] > timedelta(minutes=4) and exit_order is None:
                exit_order = (position[1]+timedelta(minutes=4), 'time')
        bid, ask = cents(r['bid']), cents(r['ask'])
        if bid < 0 or ask < bid:
            raise ValueError('Invalid option quote')
        if position and symbol == position[0]:
            _, entered, price = position
            if exit_order and t >= exit_order[0]+timedelta(seconds=1) and bid > 0 and int(r['bid_size']) >= 1:
                net = round(max(0,bid-SLIP)-price-2*FEE,2)
                trades.append(dict(contract=symbol, entry=entered.isoformat(), exit=t.isoformat(),
                                   entry_cents=price, exit_cents=max(0,bid-SLIP), net=net, reason=exit_order[1]))
                pnl += net
                position = exit_order = None
                cooldown = t+timedelta(minutes=3)
            elif not exit_order and int(r['bid_size']) >= 1:
                move = bid-price
                if move >= 12 or move <= -8:
                    exit_order = t, 'target' if move >= 12 else 'stop'
        elif pending and symbol == pending[0] and t >= pending[1]+timedelta(seconds=1):
            price = ask+SLIP
            if (bid > 0 and ask-bid <= 2 and min(int(r['ask_size']),int(r['bid_size'])) >= 1
                and price+2*FEE <= 150 and used_cash+price+FEE <= 2000):
                position = symbol,t,price
                used_cash += price+FEE
                pending = None
    if not last_bar or last_bar.hour*60+last_bar.minute < 695 or position:
        raise ValueError('Incomplete session or unresolved position; recover missing market data')
    return dict(session=str(session), signals=signals, trades=trades, net=round(pnl,2))

def self_test():
    start = datetime.fromisoformat('2026-12-03T09:31:00-05:00')
    for direction in (1,-1):
        for reason, move in [('target',13),('stop',-9),('time',0)]:
            rows = [HEADER]
            for i in range(125):
                t = start + timedelta(minutes=i)
                c = 500+direction*(0.01*i if i<14 else 0.28)
                hi,lo = c+0.01,c-0.01
                if i == 13:
                    hi,lo = max(c,500.1),min(c,499.9)
                rows.append(f'{t.isoformat()},bar,{c},{hi},{lo},100,,,,,')
                if i == 14:
                    symbol = 'SPY261203'+('C' if direction==1 else 'P')+'00500000'
                    delay = 242 if reason=='time' else 3
                    quotes = [(1,99,100),(2,101+move,102+move)]
                    if reason != 'time':
                        quotes.append((delay,101+move,102+move))
                    for sec,b,a in quotes:
                        qt = t+timedelta(seconds=sec)
                        rows.append(f'{qt.isoformat()},quote,,,,,{symbol},{b/100:.2f},{a/100:.2f},1,1')
                if reason=='time' and i==18:
                    qt = t+timedelta(seconds=2)
                    rows.append(f'{qt.isoformat()},quote,,,,,{symbol},1.01,1.02,1,1')
            result = replay(StringIO('\n'.join(rows)))
            assert len(result['trades'])==1 and result['trades'][0]['reason']==reason
            assert result['net']==round(move-1-2*FEE,2)
    print('Six synthetic call/put entry and exit scenarios passed.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('csv',nargs='?')
    parser.add_argument('--self-test',action='store_true')
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.csv:
        with open(args.csv,newline='') as stream:
            print(json.dumps(replay(stream),indent=2))
    else:
        parser.print_help()
