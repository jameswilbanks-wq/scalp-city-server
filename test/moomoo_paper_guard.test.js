/* Moomoo paper-only safety (James 2026-12-04: "make sure and build some sort of safety measures that doesn't allow you to touch my live moomoo account with real $").
   1) static: no moomoo*.py file may name the real environment or call unlock/order methods; any file that opens a trade context must go through moomoo_paper_guard.
   2) behaviour: the guard run against a FAKE OpenD that lists a real and a simulated account must only ever query the simulated one, never show the real one, and refuse every other method.
   Run: node test/moomoo_paper_guard.test.js   (needs python with pandas, which the moomoo SDK installs; no network, no OpenD) */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);
const pyFiles = fs.readdirSync(ROOT).filter(f => /^moomoo.*\.py$|^spy_moomoo.*\.py$/.test(f));
const strip = s => s.replace(/"""[\s\S]*?"""/g, '').replace(/#.*$/gm, '');

t('there are moomoo scripts to scan, including the guard and the probe', () => { assert.ok(pyFiles.includes('moomoo_paper_guard.py') && pyFiles.includes('moomoo_wheel_probe.py'), pyFiles.join()); });
t('no moomoo script names the real environment or calls unlock / order / cancel methods (the guard may list them only as DENY strings)', () => {
  pyFiles.forEach(f => {
    const code = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.ok(!/TrdEnv\s*\.\s*REAL|trd_env\s*=\s*['"]REAL/i.test(code), f + ' names the real environment');
    ['unlock_trade', 'place_order', 'modify_order', 'cancel_all_order', 'order_cancel'].forEach(w => {
      if (f === 'moomoo_paper_guard.py' && (w === 'place_order' || w === 'modify_order')) return; // checked in the next test
      if (f === 'moomoo_paper_guard.py') assert.ok(!new RegExp('\\.' + w + '\\s*\\(').test(code), f + ' calls ' + w);
      else assert.ok(!new RegExp(w).test(code), f + ' mentions ' + w);
    });
  });
});
t('the guard has exactly ONE order call and ONE cancel call, each with the simulated environment fixed in the same call; the cancel op is CANCEL only', () => {
  const code = strip(fs.readFileSync(path.join(ROOT, 'moomoo_paper_guard.py'), 'utf8'));
  const po = code.match(/\.place_order\s*\([\s\S]*?\)\s*\n/g) || [], mo = code.match(/\.modify_order\s*\([\s\S]*?\)\s*\n/g) || [];
  assert.strictEqual((code.match(/\.place_order\s*\(/g) || []).length, 1); assert.strictEqual((code.match(/\.modify_order\s*\(/g) || []).length, 1);
  assert.ok(po.length === 1 && /trd_env=ft\.TrdEnv\.SIMULATE/.test(po[0]) && /order_type=ft\.OrderType\.NORMAL/.test(po[0]), po.join());
  assert.ok(mo.length === 1 && /ModifyOrderOp\.CANCEL/.test(mo[0]) && /trd_env=ft\.TrdEnv\.SIMULATE/.test(mo[0]), mo.join());
  assert.ok(!/OrderType\.MARKET/.test(code), 'market orders are not allowed');
});
t('every file that opens a trade context imports the guard; the quote-only compare script never opens one', () => {
  pyFiles.forEach(f => {
    if (f === 'moomoo_paper_guard.py') return;
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (/OpenSecTradeContext\s*\(|OpenTradeContext\s*\(/.test(strip(src))) assert.ok(/from moomoo_paper_guard import|import moomoo_paper_guard/.test(src), f + ' opens a trade context without the guard');
  });
  assert.ok(!/OpenSecTradeContext|OpenTradeContext/.test(strip(fs.readFileSync(path.join(ROOT, 'spy_moomoo_compare.py'), 'utf8'))));
});
t('guard against a fake OpenD (real + simulated rows): only the simulated account is queried, the real one is hidden, everything else is refused', () => {
  const py = `
import sys, types
sys.path.insert(0, ${JSON.stringify(ROOT)})
import pandas as pd
from moomoo_paper_guard import PaperOnly, PaperGuardError
ft = types.SimpleNamespace(RET_OK=0, TrdEnv=types.SimpleNamespace(SIMULATE='SIMULATE'))
class Ctx:
    def __init__(self, rows): self.rows, self.calls = rows, []
    def get_acc_list(self): return 0, pd.DataFrame(self.rows)
    def accinfo_query(self, **k): self.calls.append(('info', k)); return 0, pd.DataFrame([{'cash': 1}])
    def position_list_query(self, **k): self.calls.append(('pos', k)); return 0, pd.DataFrame([])
    def order_list_query(self, **k): self.calls.append(('ord', k)); return 0, pd.DataFrame([])
    def close(self): self.calls.append(('close', {}))
    def unlock_trade(self, *a, **k): raise SystemExit('LEAK unlock')
    def place_order(self, *a, **k): raise SystemExit('LEAK order')
real = {'acc_id': 111, 'trd_env': 'REAL', 'acc_type': 'MARGIN', 'sim_acc_type': 'N/A', 'trdmarket_auth': ['US'], 'acc_status': 'ACTIVE'}
sim = {'acc_id': 222, 'trd_env': 'SIMULATE', 'acc_type': 'MARGIN', 'sim_acc_type': 'STOCK_AND_OPTION', 'trdmarket_auth': ['US'], 'acc_status': 'ACTIVE'}
c = Ctx([real, sim]); p = PaperOnly(c, ft)
assert p.other_accounts_hidden == 1 and p.flags['trd_env'] == 'SIMULATE' and '111' not in str(p.flags) and 'REAL' not in str(p.flags), p.flags
p.info(); p.positions(); p.orders(); p.close()
qs = [k for n, k in c.calls if n != 'close']
assert len(qs) == 3 and all(k['trd_env'] == 'SIMULATE' and k['acc_id'] == 222 for k in qs), c.calls
for bad in ('unlock_trade', 'place_order', 'modify_order', 'accinfo_query', 'get_acc_list', 'anything'):
    try: getattr(p, bad)(); raise SystemExit('NOT REFUSED ' + bad)
    except PaperGuardError: pass
try: p.trd_env = 'REAL'; raise SystemExit('SET NOT REFUSED')
except PaperGuardError: pass
try: PaperOnly(Ctx([real]), ft); raise SystemExit('REAL-ONLY LIST NOT REFUSED')
except PaperGuardError: pass
try: PaperOnly(Ctx([]), ft); raise SystemExit('EMPTY NOT REFUSED')
except PaperGuardError: pass
print('GUARD_OK')`;
  const r = cp.spawnSync('python', ['-c', py], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, (r.stdout || '') + (r.stderr || '')); assert.ok(/GUARD_OK/.test(r.stdout), r.stdout);
});

t('guarded paper orders against a fake OpenD: simulated env and id are fixed; every refusal path refuses; nothing reaches the fake real account', () => {
  const py = `
import sys, types, os
sys.path.insert(0, ${JSON.stringify(ROOT)})
import pandas as pd
from moomoo_paper_guard import PaperOnly, PaperGuardError
ft = types.SimpleNamespace(RET_OK=0, TrdEnv=types.SimpleNamespace(SIMULATE='SIMULATE'), TrdSide=types.SimpleNamespace(SELL='SELL', BUY='BUY'), OrderType=types.SimpleNamespace(NORMAL='NORMAL'), ModifyOrderOp=types.SimpleNamespace(CANCEL='CANCEL'))
class Ctx:
    def __init__(self, rows, pos=None, cash=1000000.0):
        self.rows, self.calls, self.pos, self.cash = rows, [], pos or [], cash
    def get_acc_list(self): return 0, pd.DataFrame(self.rows)
    def accinfo_query(self, **k): return 0, pd.DataFrame([{'cash': self.cash, 'total_assets': 1000000.0}])
    def position_list_query(self, **k): return 0, pd.DataFrame(self.pos)
    def place_order(self, price, qty, code, side, **k): self.calls.append(('order', price, qty, code, side, k)); return 0, pd.DataFrame([{'order_id': 'A1'}])
    def modify_order(self, op, oid, p, q, **k): self.calls.append(('mod', op, oid, k)); return 0, pd.DataFrame([{'order_id': oid}])
    def close(self): pass
real = {'acc_id': 111, 'trd_env': 'REAL', 'acc_type': 'MARGIN', 'sim_acc_type': 'N/A', 'trdmarket_auth': ['US'], 'acc_status': 'ACTIVE'}
sim = {'acc_id': 222, 'trd_env': 'SIMULATE', 'acc_type': 'MARGIN', 'sim_acc_type': 'STOCK_AND_OPTION', 'trdmarket_auth': ['US'], 'acc_status': 'ACTIVE'}
def refused(fn, label):
    try: fn(); raise SystemExit('NOT REFUSED: ' + label)
    except PaperGuardError: pass
P = 'US.SPY261231P00713000'; C = 'US.SPY261231C00740000'
c = Ctx([real, sim]); p = PaperOnly(c, ft)
p.place_limit(P, 'SELL', 1, 7.85, 7.81, 7.99, 'x')
o = c.calls[-1]; assert o[0] == 'order' and o[5]['trd_env'] == 'SIMULATE' and o[5]['acc_id'] == 222 and o[5]['order_type'] == 'NORMAL' and o[2] == 1, c.calls
p.cancel('A1'); m = c.calls[-1]; assert m[0] == 'mod' and m[1] == 'CANCEL' and m[3]['trd_env'] == 'SIMULATE' and m[3]['acc_id'] == 222, m
p.place_limit('US.SPY261231P713000', 'SELL', 1, 7.85, 7.81, 7.99, 'real code shape'); assert c.calls[-1][3] == 'US.SPY261231P713000'
n = len(c.calls)
refused(lambda: p.place_limit(P, 'SELL', 2, 7.85, 7.81, 7.99), 'qty 2')
refused(lambda: p.place_limit('US.QQQ261231P00600000', 'SELL', 1, 5, 5, 5.1), 'non-SPY')
refused(lambda: p.place_limit('US.SPY', 'SELL', 1, 700, 700, 701), 'stock code')
refused(lambda: p.place_limit(P, 'SELL', 1, 7.0, 7.81, 7.99), 'sell far below bid')
refused(lambda: p.place_limit(P, 'BUY', 1, 9.0, 7.81, 7.99), 'buy far above ask')
refused(lambda: p.place_limit(P, 'BUY', 1, 7.9, 7.81, 7.99), 'buy without a short position')
refused(lambda: p.place_limit(C, 'SELL', 1, 3.0, 2.95, 3.05), 'uncovered call')
refused(lambda: p.place_limit(P, 'SELL', 1, 7.85, 0, 7.99), 'no bid')
refused(lambda: p.place_limit(P, 'HOLD', 1, 7.85, 7.81, 7.99), 'bad side')
refused(lambda: p.place_limit('US.SPY261231P01200000', 'SELL', 1, 90, 89.9, 90.1), 'notional over 10 percent')
os.environ['MOOMOO_ORDERS_OFF'] = '1'; refused(lambda: p.place_limit(P, 'SELL', 1, 7.85, 7.81, 7.99), 'kill switch'); del os.environ['MOOMOO_ORDERS_OFF']
assert len(c.calls) == n, 'a refused order reached the broker'
poor = PaperOnly(Ctx([real, sim], cash=50000.0), ft); refused(lambda: poor.place_limit(P, 'SELL', 1, 7.85, 7.81, 7.99), 'not cash secured')
sh = PaperOnly(Ctx([real, sim], pos=[{'code': 'US.SPY', 'qty': 100.0, 'position_side': 'LONG'}]), ft); sh.place_limit(C, 'SELL', 1, 3.0, 2.95, 3.05)
sp = PaperOnly(Ctx([real, sim], pos=[{'code': P, 'qty': 1.0, 'position_side': 'SHORT'}]), ft); sp.place_limit(P, 'BUY', 1, 7.9, 7.81, 7.99)
class Flip(Ctx):
    def get_acc_list(self):
        self.n = getattr(self, 'n', 0) + 1
        return 0, pd.DataFrame([real, sim] if self.n == 1 else [real])
f = Flip([]); pf = PaperOnly(f, ft); refused(lambda: pf.place_limit(P, 'SELL', 1, 7.85, 7.81, 7.99), 'account no longer simulated at order time')
assert not any(x[0] == 'order' for x in f.calls)
print('ORDERS_OK')`;
  const r = cp.spawnSync('python', ['-c', py], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, (r.stdout || '') + (r.stderr || '')); assert.ok(/ORDERS_OK/.test(r.stdout), r.stdout);
});

(async () => { let fails = 0; for (const [n, f] of tests) { try { await f(); console.log('ok -', n); } catch (e) { fails++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(fails ? 'FAILED ' + fails : 'all passed (' + tests.length + ')'); process.exit(fails ? 1 : 0); })();
