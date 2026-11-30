# Holding a manual trade overnight (RULES APPROVED by James 2026-11-30; NOT built yet)

James: "yes, let's look into holding over night.", then "2. yes, rules look correct. approved." Separate build and deploy. Until then every manual trade is still sold at 15:59 ET.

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
