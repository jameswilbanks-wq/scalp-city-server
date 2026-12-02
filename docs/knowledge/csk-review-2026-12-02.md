# CSK review, 2026-12-02 (read-only; no rule changed)

James, 2026-12-02: "can you look at csk and see if there are any improvements we can make", then "do whatever you think would improve our success rate". A blanket "do whatever" is not an explicit yes to a specific rule change (CLAUDE.md), so only logging was built. Rule candidates below wait for a yes and a frozen test.

## Live simulated book, 2026-11-12 to 2026-12-02 (13 days, 33 trades, natural fills, no fees)
- Total +$195, average +$5.9 a trade. 20 expired worthless (+$850, all wins), 5 stops at 3x credit (-$585, average -$117, all losses), 8 manual closes (-$70).
- By day: +$572 through 11-23, -$377 since. 11-25 alone -$503 (four spreads, all stopped or closed, all short calls on a rally day). RISK_POLICY assumed a worst day of about -$120 to -$150 for one slot; with two slots and two symbols it was -$503.
- By symbol: SPY +$212 (17 trades), QQQ -$17 (16). The backtests (bt6/bt7/bt9) had QQQ clearly ahead; live has not shown it. Small sample.
- By slot: 11:00 +$210 (23 trades), 12:30 -$15 (10 trades); slot 2 is one bad day (11-25 -$202) against +$187 on the other 8.
- Credit size: SPY credits were $0.13 to $0.19 on 12-01 and 12-02 against $0.50 or more earlier. Credit under $0.30: 10 trades, average +$7.4; $0.30 and up: 23 trades, average +$5.3. No evidence yet that small credits do worse.

## Shadow fields already recorded
- Underlying-touch stop (`pnlUstop`), 14 trades where it triggered: shadow -$538 against actual -$357, 0 shadow wins; it would have cut 7 trades that went on to win. Not better than the 3x credit stop.
- Close at 15:30 (`pnl330`), 21 trades: shadow +$360 against actual +$716. Holding to expiry beat closing at 15:30 (the real-order mirror closes near-the-money spreads at 15:40, approved D2).

## Candidates (none approved, none built)
1. The 3x credit stop has little room on a $2-wide spread. With credit about $0.50 the stop mid is about $1.50 to $1.65, so it saves at most about $35 to $50 against the worst case. On 11-25 the QQQ stop filled at 2.27 on a $2.00-wide spread and lost $164 against a worst case of $137. On 12-02 the QQQ slot-2 spread had a $0.16 credit, so the stop triggered on a few cents of spread movement and lost $41; held to expiry it would have made about +$16 (QQQ closed 666.3, under the 670 short strike). Test idea: stop with an absolute dollar floor (for example max(3x credit, credit + a fixed amount)) against the current 3x, frozen first, dev and holdout separate.
2. Slot 2 doubles the worst day because it adds more short calls on the same direction. Test idea: skip slot 2 if a slot-1 spread is already near or above its short strike at 12:30. On the existing data this would have saved $202 on 11-25 and cost $84 on 11-24; too few cases to judge.
3. Credit floor: not supported by the data above; keep watching.

## Built (logging only)
`cskHoldFill` in server.js records `pnlHold` and `holdU` on every CSK trade that did not expire (3x stop or manual close), after the close, using the same settle formula as the expiry branch. Nothing reads them. In a few weeks `pnlHold` against `pnl` on stopped and manually closed trades shows directly whether the stop helped. No entry, exit, sizing, risk or real-order code changed.
