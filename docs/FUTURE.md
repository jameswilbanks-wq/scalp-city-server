# FUTURE.md: ideas James wants built later (nothing here is approved to build yet)

Each item needs James's go before work starts, then the usual path: frozen spec, study, paper test (docs/STUDY_PROCESS.md).

## Day-type book selector (James 2026-12-11)
James: "at some point i would like you to build us a system where based on the type of day you would choose the type of book that does well. it would all be automated behind the scenes. such as today the ORB books did very well. or we know csk does well in days like this also but not on up days."

What it would do: classify each session early (for example trend down, trend up, range/chop, gap-and-fade) and turn each book on or off, or weight it, for the type of day it does well in. Runs automatically, paper first.

Known starting points:
- ORB books earn on trend days (2026-12-10: SPY down about 1.7%, ORB15-2 +$982, ORB15 +$181) and lose on chop. bt70: ORB15 averages +$8.15 per trade over 2024-2026.
- CSK (call spreads) does well on down and flat days, not on up days (James).
- AUTO loses on average (bt56/bt68); a day filter is one of the entry ideas (docs/auto-entry-ideas-2026-12-10.md, idea 5).

The hard part, stated now: the day type must be known AT THE TIME the book decides, from data available then (for example the first 30-60 minutes: opening range width, gap, early trend, VIX), not from the close. A classifier that uses the whole day looks perfect in a backtest and fails live.

James 2026-12-11 on the method: "we would have to go by historical trends. when the day starts off like x 80% of the time it does y...things like that." So the selector is a lookup built from history: for each kind of morning (the "x"), how often the day went each way and how each book did (the "y"), e.g. "mornings like this end as trend days 80% of the time, and ORB15 averaged $Z on them". Each rule must show how many past days it rests on and must hold on years it was not built from.

James 2026-12-11: "not only turn a book off but maybe just lower the risk or raise the risk based on the days outlook." So the output is a size per book per day (for example 0, half, normal, double contracts), not only on/off. Raising risk is a sizing change: it needs its own test (a bigger size on a wrong forecast loses more, so worst days and drawdown must be shown at each size) and James's yes, and it must stay inside whatever $ limits are set for live (RISK_POLICY.md).

Likely steps: (1) label past days by type from information available at 10:00 or 10:30; (2) per book, average result by early label, dev and holdout separately, with costs; (3) freeze a selector rule; (4) shadow-log its on/off choices beside the live books; (5) only then let it switch books, with James's yes.
