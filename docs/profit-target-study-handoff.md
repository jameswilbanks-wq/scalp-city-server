# Handoff to the build session: fixed-target exit backtest (2026-12-08)

James asked (2026-12-08) whether to sell at a set dollar amount instead of waiting for signals, and said to push to Claude Code if needed. Read first: docs/profit-target-analysis-2026-12-08.md.

Task: a READ-ONLY study. No change to any live rule, order, limit or sizing. Push only after the close (push to main auto-deploys).

- Check first for existing work that overlaps (bt27 ORB exits, bt54, autosh3 forward shadow) and reuse the harness.
- Entries: ORB15 (bt27 entries) and, if its signals can be rebuilt from history without look-ahead, AUTO. If not, say so.
- Real option bars, buy at ask / sell at bid (or the harness haircut), per contract.
- Pre-register before running, no tuning after: targets $10, $20, $30, $50, $100 and 10%, 25%, 50%; each (a) added to current exits and (b) replacing signal exits, keeping the -50% premium stop and flat time. Control = current exits.
- Dev / holdout split as in bt27; report average, interval, profit factor, drop-best-5, worst day, and a $0.03 per leg stress.
- Also report days reaching +$400 and the capital that would take.
- Pass = positive average in every symbol x period cell AND better than control; otherwise NOT SUPPORTED. A pass is only a candidate for forward paper.
