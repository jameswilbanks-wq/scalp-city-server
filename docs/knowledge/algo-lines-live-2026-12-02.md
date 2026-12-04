# Live stream 2026-12-02: how the lines were drawn (James: "right now your job is to learn how to draw the lines")

Source: https://www.youtube.com/watch?v=JaWAMw6rc8c ("LIVE SPY Charts with Secret Algorithms", SPY Day Trading). James: "eventually he closes this live video out and he doesn't save them to review later. once he closes them they are gone." So the frames below are the only copy. Day 2026-12-02 is a new development day (not one of the holdout days 11-05, 11-09, 11-24; nor 11-10, 11-12, 11-16).
Research only. Not committed, nothing about the server or any strategy changed.

## What was saved
- `replay-v2/frames-2026-12-02/spy_HHMMET.png`: 11 frames of the stream (video time = 1468 s + minutes since 9:30 ET; the chart clock confirmed 9:35:51 at 1819 s). ET times: 0934, 0938, 0942, 0946, 0950, 0958, 1004, 1012, 1020, 1032, 1044. The frame at 10:54 was a split-screen ad and was dropped.
- The stream is silent: no spoken commentary and no captions (the banner says the voice commentary is in a members' Discord). There is no transcript button. What he thinks about each line is not recorded anywhere I can reach.
- Not yet saved: the 12-02 minute bars (390 rows after the close, to be copied by hand from Alpaca; IEX highs and lows matched the stream within a few cents: day high 741.24 vs 741.32 on his consolidated chart, 740.46 vs 740.46 at 9:49).

## Order in which the lines appear (read from the frames; anchors are by eye, not measured)
- **9:34:** price 738.74 after the 9:33 low; the first steep blue lines (two, rising) are up.
- **9:38:** the first full set exists: a rising **orange** channel of three evenly spaced parallels (shallow upward slope), a **teal** falling pair, and several steep **blue** lines crossing at the 9:35 swing. All run about 15 to 20 minutes forward. So a whole set appears within about 4 minutes of the first swing, not one line at a time.
- **9:42 to 9:50:** almost nothing new while price stays inside; extra steep thin lines (blue and a pale yellow-green). The chart rescales at 9:50.
- **9:58:** price 740.96 (high 741.32 just after). A lower orange rising line now extends far forward (to about 10:25 or later) from the early low, so the line price later rests on was drawn about 45 minutes before the 10:44 consolidation. Steep blue rising parallels sit around the 9:38 low.
- **10:04 to 10:12:** after the 741.32 high, falling teal parallels are anchored on the high and the pullback highs; steeper falling blue lines appear to the right.
- **10:20:** price falls through the middle orange line; no new orange lines were added during the drop.
- **10:32:** two long, almost flat **mauve** lines appear to the right (one from the 741.32 high area, one from the pullback highs), reaching 11:00 or later.
- **10:44:** price has consolidated at 737.2 to 738.0 on the lowest orange line (it bounced 3 to 4 times, per James). A new pair of nearly flat **magenta/red** lines appears at about 738.4 and 737.4. Horizontal levels below (not drawn today): 5-day SMA about 731, pink 731.54, yellow 730.61, 20-day SMA 735.7 (pink), 200-day SMA 734.17 (green).

## Patterns that look real (hypotheses from 11 frames and 1 day, not rules)
1. **Sets of parallels, not single lines:** 2 to 3 evenly spaced parallels per family.
2. **Colour tracks slope class:** orange = shallow rising channel; teal = shallow falling channel; blue = steep (up or down); pale thin lines = steepest; mauve = nearly flat and long; magenta/red = flat, appeared late.
3. **New sets are anchored on the newest confirmed swing** (the 9:33 to 9:38 low, the 9:57 high), and a new set copies an existing angle (the later orange lines are parallel to the first).
4. **Lines are not removed** and run 15 to 45 minutes forward, much further than my v2 draws them.
5. **The "controlling" family on 12-02 was orange** (James). Price reacted to the orange stack on the way down from 741 and rested on the lowest orange line.
6. **Differences from my v2 engine:** v2 draws single lines plus one parallel, has no slope classes, does not draw the near-flat families, and starts a new angle only from a confirmed pivot.

## James's live call, about 11:05 ET (written down BEFORE the outcome is known)
James: "you can see that lowest orange line and the one above it is controlling everything right now. if it breaks above the orange line or below the lowest orange line it will dump or climb." So at about 11:05 ET the band is between the lowest orange line and the orange line directly above it (price about 737 to 738, from the 10:44 frame). His prediction: a close out of the band on either side is followed by a move in that direction. To be checked once, after the close, against the saved 12-02 bars: the first close $0.40 beyond either edge, then whether price reaches $0.40 further before returning to that edge (the frozen break rule in `algo-levels.md`). One case on one day; it counts as a single observation, not a test. The exact line prices are not recorded here because the video cannot give them; they will be read off the frame at 10:44 and the saved bars, and written next to the result.

### Breakout log (written as it happened; outcome not known when each line was written)
- 11:01 ET: price 738.80 at the top of the band, under the 739.05 reference line and the upper orange / long mauve lines (frame `spy_1101ET.png`). James said it had been pushed back down from the upper line before this.
- 11:02 ET: James: "it is finally breaking above the orange line, now watch how high it goes." The 11:02 1-minute IEX bar: open 738.745, high 739.30, close 739.30 (frame `spy_1102ET.png`). First close above the 739.05 line; the frozen break rule needs a close $0.40 beyond the line value, so the break itself is confirmed only at a close of about 739.45 or more. The follow-through is read from the saved day's bars after the close. Checkpoints set for 11:30 and 12:00 ET to take frames.

- 11:30 ET check (5-minute IEX bars, so approximate; minute bars are needed to apply the frozen rule exactly): after the 11:02 breakout above the 739.05 line, price made 739.64 (11:00 bar), then a high of 740.165 in the 11:10 bar (about $1.1 above 739.05), then gave it all back: 11:15 bar 739.01 to 739.90, 11:20 bar low 737.875 (below the 739.05 line and almost back to the 10:30 to 10:55 range), 11:25 bar 737.99 to 738.995, 11:30 at about 738.5. The morning high 741.32 was not reached. In the 11:03 frame the long mauve line from the 741.32 high reads about 740 at the right edge, close to the 740.165 high, but I could not measure that on a compressed frame. So the break did not run on this day: it went about $1 and fully reversed within 20 minutes. One observation, not a test. The video player is not at the live edge (its chart clock showed 11:03 at 11:30 ET), so later frames come from the DVR, not from real time.

- 11:33 ET live frame (`spy_1133ET.png`; James put the player back on live): price 738.87. The 11:10 peak (about 740.1 on his chart, 740.165 in the IEX bars) sits where the long mauve line from the 741.32 high crosses, and price turned down from it, so the mauve line looks like the resistance (read by eye, one frame). New since 11:03: a new orange rising line from the 10:30 to 10:45 lows running past 740, and a steep blue rising line near the 11:10 high. Price is back near 739.05 under the new orange line.

## Next (research only)
1. After the close: save the 12-02 bars to `raw_2026-12-02.txt` and render my v2 lines on them, next to the saved frames.
2. Count his orange / teal / blue families per swing and measure the spacing between parallels once the bars are saved.
3. The break-follow-through and established-line tests frozen in `algo-levels.md` are on hold until the drawing matches (James: interpreting is a bonus for later).

### 12:00 ET checkpoint (`spy_1200ET.png`, 5-minute IEX bars)
Price 739.4 at 12:00, ranging 738.3 to 739.5 since 11:30. The 11:10 high (740.165) was not exceeded, the 741.32 morning high was not reached, and price has held above the lowest orange line and near the 739.05 level. So after the 11:02 break above 739.05, the move ran about $1.1, gave it back to 737.875 by 11:20, and is now back above 739. Still one observation, not a test. Final read is from the full-day bars after the close.

## Drawing-fidelity check (James 2026-12-02: "are you drawing the critical levels properly. that's all we need to know right now"; "yes")
FROZEN BEFORE v2 IS RUN ON 12-02. Purpose: does my v2 draw the lines he draws? No trading, no scoring of outcomes.
- His lines: read from the saved frames (pixel to price using the right-hand axis labels). Each line = 2 points (time, price). Accuracy about $0.10 to $0.20 on compressed video; treat finer differences as noise.
- Mine: engine_v2.js variant A and variant 0, unchanged, on 12-02 IEX 1-minute bars 9:30 to 10:45 ET, as they would stand at 9:38, 10:04 and 10:44.
- Match: one of his lines is "reproduced" if a v2 line exists whose slope differs by at most 0.01 $/min (about $0.60 per hour) AND whose price at the frame time is within $0.30 of his. Report: share of his lines reproduced; count of v2 lines with no match of his (extras); both per frame and per slope class (orange, teal, blue, mauve).
- Baseline: same check against random-slope and $1-shifted v2 lines (200 draws), so a match rate means more than "dense lines hit something".
- IEX bars differ from his consolidated chart by a few cents; day high 741.24 vs 741.32.
- Day 12-02 is a development day. Holdout days unviewed.

### Pixel-read clarifications (FROZEN 2026-12-02, after "yes do the pixel read", BEFORE any of his lines are extracted or any v2 line is compared)
The check above left these open; they are decided here and not changed after extraction.
- **Frames:** only 09:38, 10:04 and 10:44. The other saved frames are not scored (any later use is descriptive only and will say so).
- **His lines = the drawn channel lines.** Excluded: daily SMAs (legend 730.96 / 735.66 / 734.16 at 10:44), VWAP bands and curves, volume, and the horizontal axis-tagged levels (731.54, 730.61, 739.05 and the like). Classes: orange, teal, blue, mauve, and **magenta/red folded into mauve** (near-flat, long); pale thin lines are classed "pale". Each line gets a confidence flag; segments shorter than about 40 px are flagged low confidence and reported separately.
- **v2 lines compared:** those alive at the frame's bar (9:38 = bar 8, 10:04 = bar 34, 10:44 = bar 74), computed from bars 0..that bar only (variants A and 0, unchanged). Many-to-one is allowed: a v2 line that matches any of his lines counts as matching; "extras" are v2 lines matching none of his. A line of his is "reproduced" if at least one v2 line matches. Matching: slope within 0.01 $/min AND price within $0.30 at the frame minute (his line extended to that minute).
- **Calibration, per frame (the chart rescales):** price from the coloured axis tags (High, Low, last price, SMA tags) by a least-squares line, residual reported; time from the bottom labels. Cross-check against `raw_2026-12-02.txt`. If the price residual exceeds $0.15 it is reported first, because it eats half of the $0.30 tolerance.
- **Extraction:** semi-manual on upscaled crops with pixel snapping to the best colour-matching pixel; two endpoints per line as far apart as visible. Verified by drawing his extracted lines back on the frame, done BEFORE any v2 line is loaded; his list is saved to a file first.
- **Baselines:** random slope (1/4 to 4 times, log-uniform) and +/- $1 shift, 200 draws each, seed 20261201, same code as `run_v2.js`. Off-scale v2 lines (outside the frame's price axis) count as extras and are listed.
- **Not part of this pass:** fitting v3 parameters. That is a separate step needing James's yes.

### First fidelity result (v2 on the 12-02 morning bars `replay-v2/raw_2026-12-02_am.txt`, 82 one-minute IEX bars 9:30 to 10:51; coarse, by eye, not the frozen pixel match yet)
- 9:38 (bar 8): v2 variants A and 0 draw **0 lines**. His chart has a full set (three orange parallels, a teal pair, several blue lines) by 9:38.
- 10:04 (bar 34): v2 draws **2 lines**, one rising channel at slope +0.254 $/min, which sits at 742.9 and 744.5 at 10:04. His rising lines at that time are shallow (orange) and sit inside the day's range.
- 10:44 (bar 74): v2 variant A has 11 lines (variant 0 has 10), but the steep one is at 753 (his chart tops out near 746 on the axis; the line is off-scale, useless) and the near-flat pair at 737.2 / 738.0 plus one at 737.25 / 741.6 are the only ones near his levels. The shallow orange stack that price rested on is not reproduced.
- So v2 does not draw the critical levels the way he does, mainly: it waits too long (first lines after 9:38), it builds channels from the first two pivots, which gives a steep slope that is then extended for 180 minutes, and it has no shallow-slope family.
- The frozen pixel-based match (reproduced share, extras) is not run: it needs his line coordinates read from the frames, and no image library is installed here.

## DRAFT v3 drawing rules (sketch only, 2026-12-02; James: "yes, sketch a draft v3"). NOT FROZEN, NOT BUILT, NOT RUN. Drawing only; no entry, exit, size or risk rule.
Aim: reproduce the lines he draws, judged by the fidelity check above, never by how price reacts.
Built from 14 frames of one day, so every number below is a by-eye starting guess to be fitted, and all of it is a hypothesis.

1. **Start early.** First set drawn at minute 8 (9:38), not after two confirmed pivots. Anchors at this stage are the opening swings (swing = local extreme over +/-1 or 2 bars; later swings use k=3 as in v2). On 12-02: high 739.19 at 9:33 (bar 3), low 737.03 at 9:36 (bar 6).
2. **Sets, not single lines.** Each set = a base line through two anchors plus parallels at equal spacing, the spacing being the channel width (distance from the base line to the opposite extreme between the anchors). 3 lines per set (base, +1 width, +2 widths when price has room; the second and third only if price has not closed through them by more than $0.10).
3. **Slope classes** (the colour he uses; $/min on SPY, to be fitted): shallow, |m| about 0.02 to 0.05 (orange rising / teal falling); medium, about 0.05 to 0.12; steep, above about 0.12 (blue); near-flat, |m| at most 0.01 (mauve, long). A base line whose slope is steeper than the steep class is drawn but flagged as likely off-scale and not extended beyond the day's range plus $2 (stops the 753 line).
4. **New anchors each time a swing is confirmed**, and a new set copies the slopes of existing sets of the same class through the new swing (his later orange lines were parallel to the first). Variant "A" of v2 already does the nearest-angle part.
5. **Lines stay.** No expiry inside the session (v2 used 180 minutes); forward extension to the end of the visible chart.
6. **No hindsight.** Everything computed from bars up to the current minute; no-lookahead test like `test/mtz_nolookahead.test.js` (separate file for v3).

### How it would be tested (to freeze before running)
- Fitting day: 12-02 morning, against his frames (needs the pixel read; install of Pillow and numpy is awaiting James's yes).
- Check day: 11-20, from the saved frames of the dev-day demo video (4p8jkWyNJTM). Parameters fitted on 12-02 are then NOT changed on 11-20.
- Measures: share of his lines reproduced and extras per frame (tolerance frozen above: slope 0.01 $/min, price $0.30), against the random-slope and $1-shift baselines.
- Holdout days (11-05, 11-09, 11-24; 11-10, 11-12, 11-16) stay unviewed.

### Unknowns
- His slope-to-colour mapping is a guess from one day.
- Whether the spacing between his parallels equals channel width (looks roughly even, not measured).
- His anchor rule (which swings he picks) is not recorded; the stream is silent.
- Whether his first set uses the exact opening extremes or rounded levels.

## Final read of the 11:02 breakout (after the close; one observation, not a test)
Bars: all 390 one-minute IEX bars saved in `replay-v2/raw_2026-12-02.txt` (rows 0-81 from the morning file, rows 82-389 fetched after the close; 390 rows, every row has high >= open/close and low <= open/close). Day high 741.24, low 736.775, close 738.845 (IEX; his chart's consolidated high read 741.32).
Frozen rule from `algo-levels.md`: break = first close $0.40 beyond the line; follow-through = price reaches $0.40 further (high) before any close back at the line, within 30 minutes. The exact value of his orange line is not recorded, so I used my logged 739.05 reference as a FLAT line and ran two shifted values to show how much the answer depends on it:

| Line value | Break close | Reached line + 0.80 | First close back at the line | Result |
|---|---|---|---|---|
| 739.05 (logged reference) | 11:09, 739.47 | 11:10 | 11:21 | follow-through |
| 739.25 (+0.20) | 11:10, 739.87 | 11:11 | 11:18 | follow-through |
| 739.45 (+0.40) | 11:10, 739.87 | never (max 740.165) | 11:17 | no follow-through |

- What price did: broke above at 11:09-11:10, high 740.165 at 11:11 (about $1.1 above 739.05), a close back under 739.05 by 11:21, low 737.875 at 11:23, then a rise to 741.15 at 12:56 (below the 741.24/741.32 morning high) and a close at 738.845.
- Plain reading: by the frozen rule the call counts as follow-through only if the line sat at about 739.05 to 739.25; for a line $0.40 higher it counts as no follow-through. The result flips within a $0.40 uncertainty in where his line was, which is about the accuracy I can read off compressed video. So this one case does not support or contradict his call. The part of his call about a break below the lowest orange line was not scored (no price recorded for that line).
- The 11:02 close of 739.30 was not itself a break under the $0.40 rule (needs 739.45 or more); the first qualifying close was 11:09.
- Not a test: one line, one day, one direction, my own reading of his line value.

### Pixel-read results (2026-12-02, rules frozen above; one run of `replay-v2/score_pixel.js`; his lines from `replay-v2/px/his_lines_HHMM.json`; both variants shown)
**Plain reading: our v2 draws far fewer lines than he does, and the few it draws almost never coincide with his, except a handful of near-flat ones at 10:44, at about the chance level.**
- **Calibration:** price from 6 coloured axis tags per frame, least squares: residual rms 1.6 cents (09:38), 0.5 cents (10:04), 1.0 cent (10:44), worst single tag 3.1 cents. Far inside the $0.15 flag. Time axis from the bottom labels; the candle-extreme cross-check against the bars was NOT done, so the time position is good to about 1 minute by label reading only.
- **His lines (semi-automatic Hough on pixels with colour classing, then curated; eyeballed on overlays of the candidate lines, candidates drawn before the curation drops):** 7 at 09:38, 20 at 10:04, 35 at 10:44 after dropping the pre-market band, last-price line and SMA/axis levels. 1 low-confidence segment (under 40 px). Colour class is from the pixel hue; "mauve" includes the grey-white and magenta lines, so the classes are approximate.
- **v2 lines alive (computed from bars up to the frame only):** 0 at 09:38 (v2 needs about 3 to 8 bars after a turn before it can draw anything), 2 at 10:04, 10 (variant 0) and 11 (variant A) at 10:44.
- **Reproduced (slope within 0.01 $/min and price within $0.30):** 09:38 0 of 7; 10:04 0 of 20; 10:44 **3 of 35 (9%)** in both variants, all three the near-flat "mauve" ones; none of his 10 teal, 7 orange or 8 blue lines at 10:44 has a v2 match.
- **Baselines at 10:44 (200 draws, seed 20261201):** random slope: mean 10% (5th to 95th 6-17%) variant 0, 11% (6-17%) variant A; price shifted +/- $1: mean 5% (0-9%). So 9% is about the same as the random-slope baseline and slightly above the shifted baseline: no evidence v2 reproduces his lines beyond chance. At 09:38 and 10:04 the baselines are 0% too, so those two frames cannot tell anything.
- **v2 extras:** 7 of 10 (variant 0) and 8 of 11 (variant A) at 10:44; 2 of 2 at 10:04. Off-scale v2 lines at 10:44: 2 (at 753.05 and 754.64, above the 748 top of the axis), counted as extras.
- **What it means (our reading):** (1) he draws many more lines than v2 does, and his family of teal and orange parallels at slopes about -0.05 and +0.033 $/min is not produced by v2 at all. (2) v2's near-flat lines are the only overlap. (3) v2 has no way to draw lines in the first 10 to 20 minutes, while he has a full set at 09:38. None of this says which of them is right about the market; it says v2 is not drawing what he draws.
- **Limits:** one development day, three frames, lines read from compressed video by a heuristic and not checked pixel by pixel; the frame time to bar mapping assumes the 09:38/10:04/10:44 labels. The frozen $0.30 and 0.01 tolerances are tight for steep lines. No v3 parameters were fitted. Nothing trades and nothing in the app uses this. Not pushed.

## v3 FROZEN 2026-12-02 (James: "if you think v3 is getting closer to learning how to draw the lines then yes, def upgrade to v3"), BEFORE it is built or run. Drawing only; no entry, exit, size or risk rule; nothing in the app uses it.
Why try it: his slopes are not scattered. From the two FIT frames only (09:38 and 10:04): orange +0.033 to +0.037, teal -0.052 to -0.056, blue +0.22 to +0.26, steep -0.41 to -0.42 and +0.46, flat ~0, the same values at 09:38 and 10:04 although the chart zoom differs. Hypothesis: he uses a few fixed $/min slopes through chosen swing points, instead of slopes taken from price pivots (what v2 does).
- **Slope classes (fixed, learned from 09:38 and 10:04 only; the 10:44 frame was not used):** +0.035, -0.054, +0.24, -0.41, +0.45, 0 ($/min). Not symmetrised: falling blue (-0.22 at 10:44) is deliberately absent, since the fit frames do not show it.
- **Anchors:** every swing point (bar j is the highest high or lowest low of bars j-2..j+2, so it is confirmed at bar j+2 and nothing later is used), from bar 2 on. One line per class through each anchor, through the swing's own price (high for a swing high, low for a swing low). No expiry. A line is not drawn if its value at the current bar is outside the day's range so far +/- $2.
- **Test:** the frozen fidelity check (slope 0.01 $/min, price $0.30, many-to-one, his curated lines from `px/his_lines_HHMM.json`). Held-out frame: 10:44. In-sample (labelled as such): 09:38, 10:04. Reported per frame and per colour class, with v3 line count and extras.
- **Controls (same anchors, same line count, 200 draws, seed 20261201):** (R) random slope per line, |slope| log-uniform 0.02 to 0.5 with random sign; (S) true slope classes but each anchor price shifted uniformly +/- $1. If v3 does not beat both controls on 10:44, the fixed-slope idea is not supported.
- **No-lookahead check:** lines at bar T from an engine fed only bars 0..T must equal the full-run lines born by T.
- **Not allowed after seeing 10:44:** changing classes, anchor rule, or tolerance. A second version would be logged as a new variant, with the first kept.
- Same-day limit: 10:44 is held out from the fit but is the same day and the same host, so it is not an independent day. A real check needs another day's frames (none are saved except 12-02; the 11-20 frames were not kept).

### v3 results (2026-12-02; one run of `replay-v2/score_v3.js`, rules frozen above, nothing changed after seeing 10:44; no-lookahead check passed)
**Plain reading: the fixed-slope idea is supported; the anchor choice is not.**
| Frame | his lines | v3 lines | reproduced | v2 reproduced (earlier) | control R random slope | control S anchors shifted +/-$1 |
|---|---|---|---|---|---|---|
| 09:38 (fit) | 7 | 11 | 3 (43%) | 0 | 19% (0-43) | 22% (0-43) |
| 10:04 (fit) | 20 | 33 | 11 (55%) | 0 | 23% (10-35) | 38% (25-50) |
| **10:44 (held out)** | 35 | 77 | **19 (54%)** | 3 (9%) | **29% (20-37)** | **54% (46-60)** |
- By colour at 10:44: orange 7 of 7, teal 7 of 10, mauve (mostly flat) 5 of 10, **blue 0 of 8**. v3 extras 36 of 77.
- **Supported:** on the held-out frame v3 (54%) is well above v2 (9%) and above the random-slope control (29%, 5th-95th 20-37%). Using a few fixed slopes learned on 09:38 and 10:04 reproduces his orange and teal parallels, which v2 never did.
- **Not supported:** the shifted-anchor control also gets 54%, so where the lines are anchored adds nothing we can detect. With 77 lines spread over about $12, the fixed slopes alone already land within $0.30 of many of his lines. v3 is a slope model, not yet an anchor model, and its extras (36) show it draws about twice as many lines as he does.
- **Failures:** blue 0 of 8. His blue slopes at 10:44 are +0.22 to +0.25 and -0.22 to -0.23; the frozen classes (+0.24, -0.41, +0.45) miss the falling blue ones by design and the rising ones by price. Not fixed (frozen rule).
- **Limits:** the held-out frame is the same day and the same host, so it is not an independent day; no other day's frames are saved. 3 frames, heuristic line read. The slopes may be percent-of-price or day-specific; one day cannot say. Nothing trades and nothing in the app uses v3. Not pushed.
- **Possible v3.1 (needs your yes; logged as a new variant, v3 stays):** add -0.23 to the classes; anchor rule by fitting which swings he picks (the shifted control shows we cannot yet tell). Both would be fitted on 09:38 and 10:04 and tested on 10:44 plus any new frames.
