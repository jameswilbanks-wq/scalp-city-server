# SPY Day Trading video "BIG moves will come from here" (youtube.com/watch?v=uPPdUh48h5s): what to learn

Added 2026-12-02 at James's request ("his latest video. see if there's anything to learn here", then "yes do both"). Research note. Nothing here is built, and nothing in the app uses it.

## Source and limits
- Full auto-caption transcript read through Chrome (the watch plugin scripts, yt-dlp and ffmpeg are not installed on this PC). Chart frames NOT viewed, so line positions are not known from this video. About 17 minutes. Posted the evening of 2026-12-02; part 1 reviews the 12-02 SPY session, part 2 replays that morning's pre-market brief (his "Thursday 9:15 ET live stream" is 12-03).
- Captions garble "algorithm" ("ugom", "orgum"). Times below are from the captions and assumed ET; he reads some clock times aloud (10:44, 11:12, 12:59).

## What he says (his claims, not tested by us)
- Colour vocabulary, same families as `algo-levels.md`: teal break starts buying; pink and magenta "building liquidity"; orange is a break/target line and "if orange buys it is bad for day trading (grinds up), good for holding runners"; green = buying continuation; blue = taper.
- 12-02 times he names: magenta and pink identified at **10:44** (matches our 10:44 frame: a new flat magenta/red pair at about 738.4 and 737.4); warned about a magenta building liquidity at **11:12**; another magenta and warning at about **12:59 to 1:00 pm**; a "dual algorithm" setup giving the **final 10 minutes** trade of the day. Says the break of the orange caused the main selling.
- Process points: no setup means no trade; wait for the confirming break before entering (teal break, then pink building up); do not force trades in tight inside-candle indecision; before shorting wait for the 20-day moving average retest; expects the session range to hold ("the market wants to keep you in the range"); keeps a record of identified lines.
- His own trade: one small short, "about $1,000", shared in his Discord. No stop, target, size or entry rule is stated. The "three entry points" are arrows on a chart that was not read.

## Cautions
- Marketing and community pitch around the content ("penny perfect", paid Discord). The range claim and the "market makers" claims are assertions with no data.
- Still missing, as in `algo-levels.md`: which turns he connects, how long a line is valid, how far past a line counts as a break.
- Nothing here is a trading rule. Using any of it for entries, exits, stops or AUTO needs James's explicit yes.

## Check: do our v2 lines show anything at the times he names? (rule FROZEN 2026-12-02, BEFORE the run)
Purpose: does our replay engine, with no changes, draw lines at the times he says he identified lines? Descriptive. Not a trade result, no fees or spread.
- Data: `replay-v2/raw_2026-12-02.txt`, 390 IEX 1-minute bars, index = minutes since 9:30 ET. Development day. Holdout days (11-05, 11-09, 11-24) and the unviewed days (11-10, 11-12, 11-16) stay untouched.
- Engine: `engine_v2.js` variants 0 and A, unchanged (rules frozen 2026-12-01). Lines are fed one minute at a time; nothing after T is used for the line list at T.
- Times T: 10:44 (bar 74), 11:12 (bar 102), 12:59 (bar 209), 15:50 (bar 380; his "final 10 minutes").
- For each T and variant, report:
  1. Near-flat lines alive at T (|slope| <= 0.01 $/min, the class where the magenta/mauve lines sit in our frames): their prices at T, and how many were born in the 10 minutes up to T and in the 10 minutes after T.
  2. All lines born within +/-10 minutes of T (count, slopes).
  3. At 10:44 only: whether any near-flat engine line is within $0.30 of the frame's magenta pair (738.4 and 737.4).
  4. Context: close at T, and the high, low and close 30 minutes later (15:50: to 16:00). Direction only, no P&L.
- Baseline: for every minute 10:00 to 15:50 (bars 30 to 380), the share of minutes that have at least one engine line born within +/-10 minutes, and at least one near-flat line alive. The four times are compared to that share, so we can see whether his times are special or whether the engine draws something at most minutes.
- Report: all variants, failures included. Four times on one day cannot support or reject his method; they only show whether our lines coincide with his stated times.

## Results (one run, 2026-12-02, `node docs/knowledge/replay-v2/check_video_times.js`; rule not changed after freezing; both variants shown)
**Plain reading: the timing check is uninformative. The engine draws a line at nearly every minute, so a line near his times proves nothing.**
- Baseline, minutes 10:00 to 15:50 (351): a line born within +/-10 minutes of the minute: **93% (variant 0), 96% (variant A)**; a near-flat line alive: 89% in both. At his four times: 4 of 4 have a line born within +/-10 minutes and 4 of 4 have a near-flat line alive. That is what chance gives here.
- **10:44 (the one time we can compare to a frame):** both variants have 4 near-flat lines born at 10:37-10:38, so before his 10:44 identification and without hindsight: 737.22 and 738.01 (slope +0.005) and 737.25 and 741.60 (slope +0.0075). His frame's magenta pair read about 738.4 and 737.4. Against the frozen $0.30 tolerance: 737.4 is matched (nearest line $0.14 away), 738.4 is not (nearest $0.39 away). The frame reading itself is only good to about $0.10-0.20. So a partial, loose match of the lower line only, from one frame on one day. Variant A also drew a steep line (slope -0.074) in that window that he does not show.
- **11:12:** near-flat lines alive 4 (variant 0) and 5 (A, one new at 11:03 at 738.44). **12:59:** 4 and 6 alive (A added 738.35 at 11:26); no near-flat line was born near either time. **15:50:** 22 (variant 0) and 24 (A) near-flat lines alive, so the near-flat class means nothing late in the day.
- Price context (direction only, IEX bars, no P&L): after 10:44 price rose from 737.88 to a high of 740.16 within 30 minutes (his "buying started"); after 11:12 it fell from 739.77 to a low of 737.88 and closed 738.63; after 12:59 it stayed in a narrow 740.10-740.85 range (his range point); the last 9 minutes from 15:50 went from 739.99 to 738.85. His video does not say which way the final-10-minutes trade went, so no direction claim can be checked. None of this is evidence for or against his method.
- What it does tell us: (1) his own captions agree with our 10:44 frame, so the time stamps in the earlier frame notes are consistent with him; (2) our engine's near-flat class cannot be used to mark "liquidity building" moments, because it is alive almost all the time and has no colour; (3) a useful comparison needs his line coordinates from frames, which still needs the pixel read (Pillow is installed; frames in `replay-v2/frames-2026-12-02/`).
- Limits: one development day, four named times from captions, three "lines" from one frame read by eye. Nothing trades on this.
