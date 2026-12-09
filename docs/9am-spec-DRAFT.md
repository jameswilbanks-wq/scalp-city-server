# 9AM book (BUILT 2026-12-09 per James's answers below; read the 'As built' block first, the older text below it is the draft and where it disagrees the block wins)

## As built (James: 'candle 09:30-10:30', 'both directions', 'not in the correlation cap', 'build both book and study')
Candle = 09:30-10:30 ET (needs 55+ one-minute bars, range 0.15%-0.80% of price). Sweep window 10:30-12:00. Entry window ends 12:00, zone retest within 15 bars. Time exit 13:00. Both directions. NOT counted in the SPY+QQQ cap. Code src/am9.js (same analyze() runs in the study), tests test/am9.test.js, study studies/study_am9.js, bt58.


James, verbatim: "build this strategy out for us to create a new book called 9am. make sure and build out the steps and the entry, stop lose, and take profit". Two reels by the same creator (@massimotsr, ICT style): instagram.com/reel/Dgu_RE9OK_z and instagram.com/reel/DgsZuQ9vA2r.

PAPER ONLY, simulated fills, no broker order. Nothing here is built. Nothing here is tested. A draft until James says yes to the numbers below.

## What the reels say, and what they do not
The creator's full step-by-step guide is sent by DM only ("comment 9AM"), so it was NOT available. Everything below is rebuilt from the frames of the reel (no sound heard), then turned into rules we can code. Where the reel is silent, the number is OUR proposal and is marked (P). The claims in the reel (a clean win on a chart) are one hand-picked example, not evidence.

From the frames, in order:
1. Find the "9am" candle: one candle, drawn with its high and low as two lines (reel 1 shows an up-close candle; reel 2 shows the mirror).
2. Wait for price to take out one of those two levels ("level and swept"): the level is poked through, then price comes back.
3. After the sweep, a fair value gap (three-candle gap, the orange box) or a swing point forms. A candle then closes back beneath the swing (for a high sweep): "this black candle closed beneath this".
4. Enter on the pullback into that gap, stop beyond the sweep, target the other side of the 9am candle. Execution is on the 1-minute chart ("1m" is written on reel 2).

## Questions that change the rules (James to answer)
1. What is "9am"? Reel does not say. Proposal (P): the 09:00-09:59 ET one-hour candle. Pre-market bars are thin on our feed (IEX), so the candle's high and low come from whatever 1-minute bars exist from 09:00, regular hours from 09:30. Alternative: the 09:30-09:59 half-hour only (less thin, nearly ORB). The study (below) tests both.
2. Both directions, or only the reel's shape (up-close candle, high swept, short)? Proposal (P): both, symmetric.
3. Does it count toward the shared SPY+QQQ correlation cap ($1,200 now)? Proposal (P): yes, like ORB and AUTO. Adding it to the cap sum is a risk-limit change, so it needs a yes.

## Book rules (P unless noted)
Name `9am`, journal key `am9k` (rec:DATE), SPY and QQQ, one trade per symbol per day. Switch: Render env `AM9=0` turns it off; default on after approval.

### Step 1, mark the range
At 10:00 ET the candle is complete. H = its high, L = its low, using 1-minute bars from 09:00. Range R = H - L. Skip the symbol for the day if R is under 0.15% of price (nothing to target) or over 0.80% (stop too far).

### Step 2, sweep
10:00-11:30 ET only. A sweep of the high: a 1-minute bar trades above H by at least 1c (SPY) / 1c (QQQ) and its close is back at or under H within 5 one-minute bars. A sweep of the low is the mirror. Only the first sweep of the day counts. Sweep extreme S = the highest high (lowest low) reached before the close back inside. If price closes beyond H (L) by more than 5 bars without coming back, there is no trade (it was a breakout, not a sweep).

### Step 3, confirm and set the entry zone
After the sweep, wait for displacement: a 1-minute candle closing below the swing low made during the sweep (above the swing high for a low sweep). The FVG made by that move (high of candle 1 to low of candle 3 for a down move) is the entry zone Z. If there is no gap, Z is the 50% level of the displacement candle. No displacement within 15 bars after the sweep means no trade.

### Entry
When the underlying trades back into Z (touches its near edge) within 15 bars of the displacement, buy the option: put after a high sweep, call after a low sweep. Contract and fill follow AUTO v3: same-day, about $1 in the money, bid-ask at most $0.02, premium at most $400, 1 contract, limit at the middle rounded down, filled only if the ask comes down to it within 10 s, else cancelled and recorded as missed. Needs the live underlying price: the Moomoo book feed price (SPY/QQQ) when fresh, else the Alpaca quote.

### Stop loss
Underlying: S plus 2c (SPY) / 2c (QQQ), beyond the sweep. Option: sold at the bid when the underlying reaches that level. Also a hard premium stop: sold at the bid if the option bid is 35% under the fill (so a distant structure stop cannot cost more than a bounded amount: 35% of a $400 premium is $140, close to CDR's $140 stop). Skip the trade if the structure stop is farther than 0.30% of price (loss would be too large for the premium).

### Take profit
Underlying: the other side of the 9am range (L after a high sweep, H after a low sweep). Option: sold at the bid when the underlying reaches it. Minimum reward to risk 1.5 measured on the underlying (entry to target over entry to stop), else no trade. No partial exits (1 contract).

### Time and day limits
Sold at the bid at 12:00 ET if still open (the reel's setup is a morning move). One entry per symbol per day, at most 2 a day for the book, no entry after 11:30. Stops for the day at -$150 closed (P).

### Saved on every trade (so we can judge it)
Candle H, L, R, S, zone Z, entry/stop/target underlying levels, fill, exit reason (target, stop, premium stop, time), option bid path through the existing path log, and the unfilled and skipped signals with their reason.

## How we judge it
Report forward paper separately from any backtest; dollars per trading day over ALL days (days with no signal count zero), with and without an assumed $0.05 a contract fee a side, against ORB15 and AUTO v1 on the same days. Simulated limit fills are optimistic. Include every variant tried. No threshold is moved after the first trade without a dated note here.

## Study first or book first (James to choose)
- Study (read-only, `docs/STUDY_PROCESS.md`): replay this spec on SPY and QQQ 1-minute history with a dev and a holdout period, variants for the candle (09:00-09:59 vs 09:30-09:59), entry (gap vs swing), stop (S+2c vs S+5c) and target (full range vs 70%). Needs the cached 1-minute history; whether pre-market 09:00-09:29 exists in it is UNKNOWN until I check.
- Book: paper book with simulated fills, live from the next morning after a push. Evidence only accumulates forward, about 1 signal a day at best.
- Proposal: both. The study decides whether the numbers above survive history; the book starts the forward record. Neither changes any other book.

## Not decided here
Whether the DM guide differs from this reading. If James wants it matched exactly, the guide has to come from him (commenting 9AM on the reel is his own account's action, not mine).
