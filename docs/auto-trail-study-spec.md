# bt57: tighter trailing exits for AUTO (spec FROZEN 2026-12-08 before any option history was read)

James, verbatim, 2026-12-08: "if you notice several of the auto trades today have given back a good % of gains, even up to 1/2 gains. this is a problem", then "yes, add that to tonights". Read-only: no rule, order, limit or sizing change.

## Where the idea came from
The same four trails were tried on the quote paths of 5 AUTO trades on 2026-12-08: current rules $68; keep 50% from +15% $83; keep 70% from +15% $132; keep 75% from +25% $105; keep 80% from +10% $92. In-sample; those 5 trades are not in this test.

## Test
Entries, contracts, control exits, prices, costs, periods and statistics: exactly bt56's AUTO book (`profit-target-study-spec.md`). Each variant keeps the control exits and adds one trail: once an option bar close has been up `arm` on the premium paid, sell at the first closed 1-minute bar that is at or below paid + `keep` x (best close - paid).

| Variant | arm | keep |
|---|---|---|
| 1 | 15% | 50% |
| 2 | 15% | 70% |
| 3 | 25% | 75% |
| 4 | 10% | 80% |

## Pass rule
As bt56: average per trade above zero AND above control in all four symbol x period cells at $0.01 per leg, 100+ trades in each; under 100 INCONCLUSIVE; otherwise NOT SUPPORTED. A pass only makes a candidate for forward paper. Also stated: the difference from control with its interval, since a trail can lose less and still lose.

## Limits
1-minute closes, so the live 5-second checks would act sooner. Trade prints, not bid/ask.
