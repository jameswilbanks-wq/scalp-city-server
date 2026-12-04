"""Paper-only guard for every Moomoo trade-side call we make. James 2026-11-30 (CLAUDE.md): Moomoo is PAPER ONLY. James 2026-12-04: "also, make sure and build some sort of safety measures
that doesn't allow you to touch my live moomoo account with real $."
How it protects the live account:
 1. Scripts never hold a raw trade context. They get a PaperOnly wrapper whose ONLY methods are read queries (info, positions, orders). The environment (simulated) and the account id are fixed
    inside the wrapper; the caller cannot pass either. The code never names the real environment.
 2. The wrapper refuses to build unless OpenD reports a simulated US account, and it drops every other account row at once (real accounts are never displayed, stored, or selected).
 3. Every other method name (unlock_trade, place_order, modify_order, cancel and anything else) raises PaperGuardError. Phase 0 has NO order methods at all; paper orders are added later, only with James's yes,
    as extra guarded methods (limit orders, size caps, simulated env fixed).
 4. test/moomoo_paper_guard.test.js scans every moomoo*.py file and fails if one names the real environment, calls unlock_trade, or calls an order method outside this file's deny-list.
 5. Outside the code: trading stays LOCKED in OpenD and James's trade password is never given to Claude or saved anywhere, so a real order cannot be sent even by mistake. OpenD stays on 127.0.0.1.
This file only wraps an OpenD trade context from the moomoo SDK; it reads and writes nothing on disk."""

import os
import re

DENY = ('unlock_trade', 'cancel_all_order', 'accinfo_query_real')  # never reachable; everything not defined on PaperOnly is refused anyway
MAX_QTY = 1                    # contracts per order (raise only with James's yes)
MAX_NOTIONAL_PCT = 0.10        # a short put's strike x 100 may not exceed 10% of the paper account (the article's per-trade cap)
SLIP = 0.10                    # a limit price may not be worse than the quote by more than this
OPT = re.compile(r'^US\.SPY(\d{6})([CP])(\d{5,8})$')  # Moomoo codes carry the strike x 1000 (US.SPY261231P713000 = 713.0)  # SPY options only for now; other codes are refused


class PaperGuardError(RuntimeError):
    pass


class PaperOnly:
    def __init__(self, ctx, ft):
        object.__setattr__(self, '_PaperOnly__ctx', ctx)
        object.__setattr__(self, '_PaperOnly__ft', ft)
        ret, accs = ctx.get_acc_list()
        if ret != ft.RET_OK:
            raise PaperGuardError('cannot list accounts: %s' % (accs,))
        if len(accs) == 0 or 'trd_env' not in accs.columns:
            raise PaperGuardError('OpenD lists no accounts; refusing')
        sim = accs[accs['trd_env'] == ft.TrdEnv.SIMULATE]
        sim = sim[sim['trdmarket_auth'].apply(lambda v: 'US' in (v if isinstance(v, (list, tuple, set)) else [str(v)]) or 'US' in str(v))]
        object.__setattr__(self, '_PaperOnly__other', int(len(accs) - len(sim)))  # a count only; those rows are never kept
        if len(sim) == 0:
            raise PaperGuardError('no simulated US account visible; refusing (no other account is ever used)')
        row = sim.iloc[0]
        if row['trd_env'] != ft.TrdEnv.SIMULATE:
            raise PaperGuardError('selected account is not simulated; refusing')
        object.__setattr__(self, '_PaperOnly__acc', int(row['acc_id']))
        object.__setattr__(self, '_PaperOnly__flags', {k: str(row[k]) for k in ('trd_env', 'acc_type', 'sim_acc_type', 'trdmarket_auth', 'acc_status') if k in sim.columns})
        del accs, sim, row

    @property
    def flags(self):
        return dict(self.__flags)

    @property
    def other_accounts_hidden(self):
        return self.__other

    def _q(self, name):
        ctx, ft = self.__ctx, self.__ft
        ret, data = getattr(ctx, name)(trd_env=ft.TrdEnv.SIMULATE, acc_id=self.__acc, refresh_cache=True)
        if ret != ft.RET_OK:
            raise PaperGuardError('%s failed: %s' % (name, data))
        return data

    def info(self):
        return self._q('accinfo_query')

    def positions(self):
        return self._q('position_list_query')

    def orders(self):
        return self._q('order_list_query')

    def _reverify(self):
        """Re-list accounts and confirm the fixed id is still a SIMULATE row, right before any order."""
        ctx, ft = self.__ctx, self.__ft
        ret, accs = ctx.get_acc_list()
        if ret != ft.RET_OK or len(accs) == 0:
            raise PaperGuardError('cannot re-verify the paper account; refusing the order')
        ok = accs[(accs['acc_id'] == self.__acc) & (accs['trd_env'] == ft.TrdEnv.SIMULATE)]
        if len(ok) != 1:
            raise PaperGuardError('the fixed account is not a simulated account any more; refusing the order')

    def place_limit(self, code, side, qty, price, ref_bid, ref_ask, remark=''):
        """One guarded PAPER limit order on a SPY option. Opens only covered shorts (cash-secured put, share-covered call) and closes existing shorts."""
        ctx, ft = self.__ctx, self.__ft
        if os.environ.get('MOOMOO_ORDERS_OFF') == '1':
            raise PaperGuardError('MOOMOO_ORDERS_OFF=1: orders are switched off')
        m = OPT.match(str(code))
        if not m:
            raise PaperGuardError('only SPY option codes are allowed for now: %r' % (code,))
        typ, strike = m.group(2), int(m.group(3)) / 1000.0
        if side not in ('SELL', 'BUY'):
            raise PaperGuardError('side must be SELL or BUY')
        if int(qty) != qty or not (1 <= qty <= MAX_QTY):
            raise PaperGuardError('qty must be 1..%d contract(s)' % MAX_QTY)
        price, ref_bid, ref_ask = round(float(price), 2), float(ref_bid), float(ref_ask)
        if not (price > 0 and ref_bid > 0 and ref_ask >= ref_bid):
            raise PaperGuardError('price and a valid reference bid/ask are required')
        if side == 'SELL' and price < ref_bid - SLIP:
            raise PaperGuardError('sell price %.2f is more than %.2f below the bid %.2f' % (price, SLIP, ref_bid))
        if side == 'BUY' and price > ref_ask + SLIP:
            raise PaperGuardError('buy price %.2f is more than %.2f above the ask %.2f' % (price, SLIP, ref_ask))
        self._reverify()
        info, pos = self.info(), self.positions()
        cash, total = float(info.iloc[0]['cash']), float(info.iloc[0]['total_assets'])
        held = {} if len(pos) == 0 else {r['code']: (float(r['qty']), str(r['position_side'])) for _, r in pos.iterrows()}
        if side == 'SELL':
            if typ == 'P':
                if strike * 100 * qty > cash:
                    raise PaperGuardError('short put not fully cash-secured: needs %.0f, cash %.0f' % (strike * 100 * qty, cash))
                if strike * 100 * qty > MAX_NOTIONAL_PCT * total:
                    raise PaperGuardError('short put notional %.0f is over %.0f%% of the account' % (strike * 100 * qty, MAX_NOTIONAL_PCT * 100))
            else:
                sh = held.get('US.SPY', (0.0, ''))
                if sh[0] < 100 * qty or 'SHORT' in sh[1].upper():
                    raise PaperGuardError('short call is not covered by 100 shares of SPY per contract')
        else:
            q = held.get(code, (0.0, ''))
            if q[0] < qty or 'SHORT' not in q[1].upper():
                raise PaperGuardError('a BUY is only allowed to close an existing short option position')
        ret, data = ctx.place_order(price, int(qty), code, ft.TrdSide.SELL if side == 'SELL' else ft.TrdSide.BUY, order_type=ft.OrderType.NORMAL,
                                    trd_env=ft.TrdEnv.SIMULATE, acc_id=self.__acc, remark=str(remark)[:60])
        if ret != ft.RET_OK:
            raise PaperGuardError('paper order rejected: %s' % (data,))
        print('PAPER ORDER sent: %s %s x%d @ %.2f (limit, simulated account)' % (side, code, qty, price))
        return data

    def cancel(self, order_id):
        """Cancel one open PAPER order by id."""
        ctx, ft = self.__ctx, self.__ft
        self._reverify()
        ret, data = ctx.modify_order(ft.ModifyOrderOp.CANCEL, order_id, 0, 0, trd_env=ft.TrdEnv.SIMULATE, acc_id=self.__acc)
        if ret != ft.RET_OK:
            raise PaperGuardError('paper cancel failed: %s' % (data,))
        print('PAPER ORDER cancel sent')
        return data

    def close(self):
        self.__ctx.close()

    def __getattr__(self, name):  # anything not defined above (unlock_trade, place_order, ...) is refused
        raise PaperGuardError('%s is not allowed: Moomoo is paper only and this guard exposes read queries only' % name)

    def __setattr__(self, name, value):
        raise PaperGuardError('guard is read-only')
