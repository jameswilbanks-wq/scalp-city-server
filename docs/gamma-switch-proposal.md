# Gamma switch: live-reacting paper book (BUILT 2026-12-08; James: "yes, build the gamma switch")

James: "making decisions whether to buy, hold, sell based on what is happening in the moment ... using the tools we already have".

Uses the gamma flip level (strip) and the live Moomoo book (walls, stacks, side in control). SPY and QQQ, 1 contract, same-day option, one open per symbol, at most 10 entries a day, 9:45-15:00 ET, midpoint offer then going price.

| | Price below the flip (moves tend to run) | Price above the flip (moves tend to stall) |
|---|---|---|
| Buy | with a wall break that holds 5 s (v2 signal) | the bounce off 3 stacked walls (v3 signal) |
| Never | fade a wall | chase a break |

Hold and sell, checked on every feed update: sell when the book's control turns to the other side; stop at -20% of the premium; once up 10%, never give back below +5%; flat 15:55. The percentages are starting guesses, not tested values.

Pause rule, fixed now: pause at -$500 total, or if the average is below zero after 100 trades. Change nothing else before then.

Evidence and limits: Baltussen, Da, Lammers, Martens, "Hedging demand and market intraday momentum" (J. Financial Economics, 2021) ties intraday momentum to option dealers' short gamma, in futures, near the close. It does not test this rule. The flip level here is our own estimate. Needs OpenD and the book panel running. The simple last-half-hour momentum version already failed here (bt47 F5).

## As built (src/gamma_switch.js; journal key gswk; running total and pause in kv gswitch)
- Side: net gamma at the current price. Negative = follow breaks, positive = stack bounces. If the flip level and net gamma disagree, or there is no same-day reading, no trade.
- Signals are the v2/v3 ones (5 s confirmed break; 3+ stacked walls), book control at least 55% on our side, never into a stack of walls.
- Entry: midpoint for 10 s, then the ask. Same-day option about $1 in the money, premium up to $400, bid-ask at most 2 cents. Exits sell at the bid at once.
- "Control turns" = the book stays against the trade for 5 s. Stop -20%. Once up 10%, floor +5%. Flat 15:55. Entries 9:45-15:00, at most 10 a day, one per symbol.
- Follows the Auto switch. Needs OpenD and tools/book_panel.py running.
