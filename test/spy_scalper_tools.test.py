"""Tests for spy_scalper_data.py and spy_quote_recorder.py (research tools). No network, no keys. Run: python test/spy_scalper_tools.test.py"""
import io, os, sys
from datetime import datetime, timedelta
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import spy_scalper as S, spy_quote_recorder as R, spy_scalper_data as D

fails = 0
def t(name, fn):
    global fails
    try:
        fn(); print('ok -', name)
    except Exception as e:
        fails += 1; print('FAIL -', name, repr(e))

def test_symbols_match_scalper():
    # the scalper picks strike int(close+0.5); the recorder must cover that strike for both sides in the exact OCC format
    for spot in (500.0, 500.49, 500.5, 500.51, 677.36):
        want = int(spot + 0.5)
        syms = R.symbols_for('2026-12-03', spot)
        for side in 'CP':
            assert f'SPY261203{side}{want*1000:08d}' in syms, (spot, side)
        assert len(syms) == 2 * (2 * R.WIDTH + 1)

def test_accept_drops_never_repairs():
    ok = dict(bp=1.01, ap=1.02, bs=3, **{'as': 4})
    a, why = R.accept(ok); assert why is None and a == dict(bid=1.01, ask=1.02, bid_size=3, ask_size=4)
    for bad, reason in [(dict(bp=1.05, ap=1.02, bs=1, **{'as': 1}), 'crossed_or_zero'), (dict(bp=0.0, ap=0.0, bs=1, **{'as': 1}), 'crossed_or_zero'),
                        (dict(bp=1.015, ap=1.03, bs=1, **{'as': 1}), 'not_whole_cent'), (dict(bp=1.01, ap=1.02, bs=None, **{'as': 1}), 'missing_field'), (dict(bp=1.01), 'missing_field')]:
        a, why = R.accept(bad); assert a is None and why == reason, (bad, why)

def test_dedup_keeps_changes_only():
    d = R.Dedup(); a = dict(bid=1.0, ask=1.02, bid_size=1, ask_size=1)
    assert d.changed('X', a) and not d.changed('X', dict(a)) and d.changed('X', dict(a, ask=1.03)) and d.changed('Y', a)

def test_whole_pipeline_replay_accepts_recorder_rows():
    # synthetic session: the self-test shape, but the quote rows are produced by the recorder's own formatter
    start = datetime.fromisoformat('2026-12-03T09:31:00-05:00'); rows = [S.HEADER]
    for i in range(125):
        tt = start + timedelta(minutes=i); c = 500 + (0.01 * i if i < 14 else 0.28); hi, lo = c + 0.01, c - 0.01
        if i == 13: hi, lo = max(c, 500.1), min(c, 499.9)
        rows.append(f'{tt.isoformat()},bar,{c},{hi},{lo},100,,,,,')
        if i == 14:
            sym = R.osym('2026-12-03', 'C', 500)
            for sec, b, a in [(1, .99, 1.00), (2, 1.14, 1.15), (3, 1.14, 1.15)]:
                rows.append(R.quote_row(tt + timedelta(seconds=sec), sym, dict(bid=b, ask=a, bid_size=1, ask_size=1)))
    r = S.replay(io.StringIO('\n'.join(rows)))
    assert len(r['trades']) == 1 and r['trades'][0]['reason'] == 'target'

def test_data_completion_label_and_gap_and_holdout():
    # a bar that STARTS 09:30 must be labeled 09:31 (completion); window is 571..696
    assert D.FIRST_MIN == 571 and D.LAST_MIN == 696
    full = [f'd{i}' for i in range(10)]; dev, hold = D.split(full)
    assert dev == full[:6] and hold == full[6:] and dev + hold == full   # chronological, no overlap, final third
    b = {m: (500, 500.1, 499.9, 100) for m in range(D.FIRST_MIN, D.LAST_MIN + 1)}
    txt = D.session_csv('2026-12-03', b).splitlines()
    assert txt[0] == S.HEADER and txt[1].startswith('2026-12-03T09:31:00-05:00,bar') and txt[-1].startswith('2026-12-03T11:36:00-05:00')
    assert D.session_csv('2026-07-01', b).splitlines()[1].startswith('2026-07-01T09:31:00-04:00')   # DST offset

def test_no_order_path_in_tools():
    for f in ('spy_quote_recorder.py', 'spy_scalper_data.py'):
        src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), f)).read()
        body = src.split('"""', 2)[2]
        assert '/orders' not in body and 'paper-api' not in body and 'POST' not in body and 'supabase' not in body.lower(), f

import spy_moomoo_compare as M

def test_moomoo_code_to_occ():
    assert M.code_to_occ('US.SPY261203C500000') == 'SPY261203C00500000' == R.osym('2026-12-03', 'C', 500)
    assert M.code_to_occ('US.SPY261203P677000') == R.osym('2026-12-03', 'P', 677)
    assert M.code_to_occ('US.QQQ261203C500000') is None and M.code_to_occ('HK.TCH261127C185000') is None

def test_moomoo_parse_book_drops_never_repairs():
    ok = {'Bid': [(1.01, 5, 2, {})], 'Ask': [(1.02, 7, 3, {})]}
    assert M.parse_book(ok) == (dict(bid=1.01, ask=1.02, bid_size=5, ask_size=7), None)
    assert M.parse_book({'Bid': [], 'Ask': [(1.02, 1, 1, {})]})[1] == 'empty_side'
    assert M.parse_book({'Bid': [(1.05, 1, 1, {})], 'Ask': [(1.02, 1, 1, {})]})[1] == 'crossed_or_zero'
    assert M.parse_book({'Bid': [(1.015, 1, 1, {})], 'Ask': [(1.03, 1, 1, {})]})[1] == 'not_whole_cent'
    assert M.parse_book({})[1] == 'missing_field' and M.parse_book(None)[1] == 'missing_field'

def test_moomoo_compare_grid_no_lookahead():
    t0 = datetime.fromisoformat('2026-12-03T09:35:00-05:00'); occ = 'SPY261203C00500000'
    A = {occ: [(t0 - timedelta(seconds=1), 1.00, 1.02)]}                       # Alpaca spread 2c from before the window
    Mq = {occ: [(t0 + timedelta(seconds=5), 1.00, 1.01)]}                      # Moomoo first quote 5 s in: must NOT be used before that
    pts = M.compare_series(A, Mq, t0, t0 + timedelta(seconds=9))
    assert len(pts) == 5 and all(p[4] == 1.01 for p in pts)                     # seconds 5..9 only
    assert 'tighter 100.0%' in M.summarize(pts) and M.summarize([]) == 'no overlapping contract-seconds'

def test_moomoo_script_is_quote_only():
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'spy_moomoo_compare.py')).read().split('"""', 2)[2].lower()
    for bad in ('opensectradecontext', 'unlock', 'place_order', 'accinfo', 'get_acc_list', 'trd_env', 'password', 'order_list', 'modify_order', 'supabase', 'process.env'):
        assert bad not in src, bad
    assert 'openquotecontext' in src and '127.0.0.1' in src

for n, f in list(globals().items()):
    if n.startswith('test_'):
        t(n, f)
print('FAILED' if fails else 'all passed'); sys.exit(1 if fails else 0)
