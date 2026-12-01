# Holding a manual trade overnight (RULES APPROVED by James 2026-11-30; BUILT 2026-12-01)

James: "yes, let's look into holding over night.", then "2. yes, rules look correct. approved." and on 2026-12-01 "1. yes build and push".
**Built (code `hold_overnight.js`, wired in `server.js`; tests `test/overnight_hold.test.js`, 14 cases).** Against the "Needed before live" list below:
- Carry: at the first tick of each ET day (and after any restart) held trades are copied from earlier `rec:` rows into today's `mank.open` (dedupe by contract + first-buy time; today's row saved before the old row gets `carriedTo`; retried every 30 s on a database error). An option that expired while the server was down is journaled at 0 and flagged `unmanaged`.
- Held trades are never touched outside 9:30 to the close; a carried trade also waits for a quote updated today; automatic stops and the trail arm wait until 9:35 ET and the opening quote does not change the high; manual sell works from 9:31 once a quote from today exists.
- Sell time: held and expiring later = no time sale; on expiry day 15:59 or one minute before the calendar close (early close). Not held = unchanged.
- Switch: James's page only, two taps, only for an option that expires after today, off on every new trade; `POST /api/hold`.
- Unknowns: not yet run through a real overnight; the calendar close is read from Alpaca; a quote with no `updated_at` counts as "not from today" for a carried trade.

## What the code does today
- Every manual book (James, son, gf) sells all open trades at 15:59 ET, whatever the expiry (`flatMin: MAN.flat`).
- Turning that sale off alone is unsafe: `newRec` has no `mank` list and `loadDay` replaces the day record, so an open manual trade would be dropped with no sale, stop or result row.

## Approved rules
1. James's book only. Guest books, AUTO and strategy books unchanged.
2. A "Hold overnight" switch on each trade, off by default. Only for options expiring after today. Off = sold at 15:59 ET as now.
3. On expiry day the trade is sold at 15:59 ET. Never held to expiry.
4. Weekends and holidays allowed only because a later expiry covers them; the switch label states how many days until the next session.
5. No automatic or manual sale while the option market is closed.
6. After the open, stops wait until 9:35 ET (opening quotes can be wide). Manual sell works from 9:30. Not tested; this leaves 5 minutes with no automatic stop.
7. Trailing stop and its high carry over unchanged.
8. Result is recorded on the day the trade closes. Held contracts count toward the 9-open limit and the SPY/QQQ combined limit.
9. Page shows "held from <date>" and the expiry.
10. Earnings: no automatic check is proposed. James decides per trade.

## Risks
- No protection while the market is closed; price can open far past the 30% loss stop.
- Time value is lost overnight.

## Needed before live
- Carry open held trades into the next day from the saved earlier day row (restart, weekend and holiday safe; never copied twice).
- The tick also runs in pre/after-market sessions: block every manual-book sale outside 9:30 to the close (a manual Sell skips the stale-quote check), and automatic stops before 9:35.
- Use the calendar closing time (early closes) and set each trade's sell time from its expiry.
- Tests with a fake clock: restart overnight, Friday-to-Monday hold, expiry-day sale.
