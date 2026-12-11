# AUTO entry study (bt72): spec FROZEN 2026-12-11

James, 2026-12-11: "aut entries need to be examined". This is the draft for ideas 1, 2, 3 and 6 in docs/auto-entry-ideas-2026-12-10.md. FROZEN 2026-12-11 on James's verbatim "3. freeze it" (answer to the prep list). Nobody has read data for it. Never edited after a result is seen (a correction is a dated note beside it, or a new study). Read-only, no live change.

Data: the bt56 harness (real option bars, same costs $0.01 per leg, 4,625 AUTO trades, 2024-03 to 2026-11, dev and confirmation periods kept apart). Control = AUTO as it trades now.
Variants (all counted, failures included; each must also beat random entries at the same times, as bt39 required):
- E1 trade only with the ORB15 break of the day (same direction, after it).
- E2 entry hour of day, window chosen on development only, checked on confirmation.
- E3 skip stretched signals (5 signals agreeing; the `ext` flag).
- E6 first signal per symbol per day only; stop a symbol after its first loss.
- E9 diagnostic: the opposite direction on the same signals.
Pass mark (fixed now): average per trade above the control in BOTH periods with the interval of the difference above zero, positive after dropping its 5 best trades, and not worse than the control at $0.03 per leg. Report average per trading day over all days. A pass is "unproven" at most: forward paper shadow first, never live without James's yes.
Forward check: the live AUTO books (9 trades on 12-11, none winning) are logged beside it and never pooled with the backtest.
