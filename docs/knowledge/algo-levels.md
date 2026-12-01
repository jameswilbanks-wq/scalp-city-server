# "Algo lines" (SPY Day Trading channel): what we know

Added 2026-12-01 at James's request ("can you learn this system of drawing the algo levels"). Research note. Nothing here is built or tested, and nothing in the app uses it.

## Sources
- Lesson video youtube.com/watch?v=Rw_7awAO0Hs ("Ultimate Price Action Guide for Day Trading", published 2023-02-04, about 35 min). Full auto-caption transcript read 2026-12-01 after James sent it; chart frames spot-checked. It is a bar replay of one SPY day the host chose.
- Live stream "LIVE SPY Charts with Secret Algorithms" (watch?v=jMCaSixqnaA): chart frames about 10:45-10:50 ET on 2026-12-01. No captions; rewinding was off.
- Transcript of watch?v=l2T5MZOcH1Q (published 2026-09-24).
- Other lesson videos linked from the stream (qvi56d_Ti7s, Z2nxrRgbaOU, r81GkwhnI3Q): not reliably checked. An earlier "no captions" check also missed captions on the video above.

## How the lines are drawn
- **Flat levels:** prepared before the open (the host refers to a members' pre-market brief). No rule for choosing them was given. His chart legend also shows daily 5/20/200 simple moving averages.
- **Channels:** slanted parallel lines drawn by hand through price turns and extended forward. Rising = "buying channel", falling = "selling channel". Some are added as a move develops; the afternoon channel in the lesson is charted looking back over the move.
- James (2026-12-01): lines are drawn in real time as price reaches a point and turns; that shows where to draw them and where the triggers are.

## How the host uses them (his method, not tested by us)
- A line alone is not a trade. He waits for rejection at it (strong opposite candle, wick, engulfing candle, volume), or a large candle breaking out of the channel, or a return to the broken line.
- Broken support that holds as resistance on a return is extra confirmation.
- No trade in tight sideways chop or when reward is small next to the stop distance. He does not chase after a large candle.
- Takes part of the gain at the next level or channel line and moves the stop to break-even; treats a break out of the channel against the trade as an exit.
- Also reads head-and-shoulders and flag patterns. Says single 1-minute candles are noisy and to judge against the levels.
- The lesson talks of buyers, sellers and structure. The "algorithm" wording is from the live stream and the 2026 video.

## Still missing
Which turns to connect, how long a line stays valid, and how far past a line counts as a break (size of a "large" candle). A coded version needs our own rules for these and is an imitation, not the host's system.

## Replay sample (2026-12-01, James: "yes let's see how you do")
- Private page: https://claude.ai/artifact/CoKnxCezABV6T1T2q83oTt. Source in `replay-sample/` (`node docs/knowledge/replay-sample/check.js`). SPY 1-min IEX bars, 9:30-11:04 ET, one run, one rule set (in `engine.js`), fixed before the first run and not changed.
- No-hindsight check passed on all 95 minutes: fed only bars up to each minute, lines and events matched the full run.
- Result: 3 channels, all small-scale; no large-scale channel. First line 10:07 ET. Unbroken lines averaged 1.6 (max 4). Far sparser than the host's live chart (about 20). At 11:04 the remaining lines were not near price.
- Compared by eye with the host's 10:50 ET frame: no line matches closely. His long, gentle rising (orange) and falling (teal) channels are missing; the engine's first rising channel points the same general way as his thick orange one but is steeper. The 9:58/10:07 falling channel resembles his steep falling set. The 10:29/10:41 rising channel does not clearly match any line.
- Likely reasons: only two consecutive turns are joined, the large scale never produced a channel, and no earlier-day or pre-market bars were loaded.
- Flaw: the two sides of a channel are judged separately, so one side stays active after the other breaks. Candidate fix, not applied. Any rule change is a new version, to be judged on days other than 2026-12-01.
- 6 line events. Examples both ways: rejection 10:13 near 736.19 came before a fall to 733.47; the 10:49 downward break near 738.04 was followed by a rise to 739.55 by 10:56. Not scored: no outcome rule or comparison lines were set, and one morning cannot show an edge.
- Daily 5/20/200 averages including the current price came out 726.98 / 736.53 / 733.87 at 11:04, close to the host's chart (726.96 / 736.44 / 733.88, read about 15 min earlier).

## Restudy of the live stream (2026-12-01, James: "restudy the live video today")
Measured from screenshots with `replay-sample/find_lines.js` (color-family line finder, given no angles; its per-picture scales and paths were set for these screenshots). Dollars per minute, times ET.
- **New lines reuse existing angles.** Within today's chart each color is a small family of angles, repeated to about 0.001: blue +0.356, -0.113, -0.110; teal -0.039 (one -0.043, steep -0.597); gray/green -0.276, +0.098, +0.102, -0.597; orange +0.033, +0.035, +0.039, +0.044; magenta +0.009. Same values in the 10:50 and 11:15 frames, which have different zoom. Not "one angle per color".
- **Seen being added:** a gray (-0.276) and a blue (-0.113) falling line, absent at 11:18:11, present about 11:19:10. Both meet price at the 11:15-11:16 candles, a lower high before a drop (11:16 high 738.86: blue 738.86, gray 739.00; IEX bars, pixel precision about 0.1). So placed about 2-3 minutes after the turn. One event.
- **September 24 differs:** on the video's 1-minute chart (axis labels 15 min apart, evenly spaced) the angles found were teal -0.017, blue +0.128/+0.133, magenta +0.005/+0.006. Its steep lines were not detected. So today's values must not be hard-coded; where an angle comes from is still unknown.
- The channel's public streams page listed only today's stream. Rewind was off.

## Four more videos (2026-12-01, James sent the links; auto-captions read, chart frames NOT yet viewed)
Same channel: 4p8jkWyNJTM "Profiting In a Crash - Live Demo" (2026-11-21, 30:45; an excerpt of a members' live stream, narrated while he draws), 0LvNNZ4IFdI "Emergency Warning for Thanksgiving Week!" (11-25), PfPl8HHKONo "More selling is coming" (11-06), xsSbYibsOtY "Obvious trap is obvious" (11-10). The last three are recaps after the fact.
What he says (his claims, not tested):
- **Draws only once a side shows itself.** "A very strong buyer ... barely lasted two candles. So we'll see"; skips early candles as too early; waits, then charts. No count of candles or turns is given.
- **Adjusts lines after drawing them:** re-charts one, fine-tunes another, and says of one move that he should have charted it earlier. So a finished chart is not what was on screen at the time. Any test must use the first version of each line.
- **Colors are named sellers or buyers** reused through the day; two opposing ones make a "wedge", and the middle of a wedge is a no-trade area.
- **30-minute chart beside the 1-minute.** He calls it essential; on it he "scatter plots" points a line should reach. Lines carry to later days ("the orange could still be in effect tomorrow"). This fits our finding that angles repeat, and suggests angles may start on the 30-minute chart. Not verified.
- **Trade use:** protects the position soon after entry, trims, no trade without 30-minute support, stops trading chop. "Zombie" = zone of mutual interest, where the bulls' and bears' wanted shapes overlap. Also daily 5/20-day averages and Bollinger bands as targets.
- Still no stated rule for which two points set a line's angle.
**Day split, fixed 2026-12-01 before viewing any chart frame of these four videos** (their captions had been read). Session dates are inferred from publish dates and wording; confirm each against IEX bars before use.
- Development (may be used to write v2 rules): 2026-12-01, and 2026-11-20 (4p8jkWyNJTM, drawn while narrated).
- Holdout (do not view their charts until v2 rules are frozen): 11-05 (PfPl8HHKONo), 11-09 (xsSbYibsOtY), 11-24 (0LvNNZ4IFdI).
- Times he says a line was identified (captions, assumed ET): 11-05 orange 9:51; 11-09 orange 10:07, teal/pink 11:02, pink break about 14:30; 11-24 magenta 10:14, teal 11:02, yellow 12:01.
- Live-stream capture of 12-01 finished (14 frames, 16:25-16:50Z, session scratchpad, not yet measured).
## New lines measured on 12-01 (live capture, development day)
13 same-zoom screenshots, 11:25-11:49 ET, about 2 min apart (a 14th has a different zoom). Angles from `diffnew.js` (lines present only in the later picture; no expected angles given), timing and touches from `track.js` (session scratchpad `lines/`; IEX 1-min bars; "touch" = a local high or low near the line; screen reading is good to about $0.10).

| Line ($/min) | First on screen between (ET) | Turns it touches (distance) | Same angle already on chart |
|---|---|---|---|
| orange +0.0352 | 11:33:12-11:35:07 | lows 11:21 (0.13), 11:25 (0.08), 11:31 (0.21) | yes, +0.033..+0.044 |
| blue -0.1128 | 11:33:12-11:35:07 | high 11:28 (0.10) | yes, -0.113 |
| pink -0.0050 | 11:35:07-11:37:03 | highs 11:09 (0.00), 11:28 (0.10), 11:35 (0.13) | yes, pink lines near -0.004..-0.005 (those read by eye) |
| gray -0.2757 | 11:39:17-11:40:55 | high 11:35 (0.00) | yes, -0.276 |

- Two older lines were extended (blue -0.116, orange +0.033). A fifth new line, gray/green rising about +0.098, appeared between 11:44:47 and 11:50:35 (different zoom: angle read by eye, touches not measured).
- By eye no line was removed. Pixels did disappear (1,260; 442 are price/average rows); the rest are not individually accounted for.
- So: each new line was a copy of an angle already in use, placed on a recent turn, 1 to 14 minutes after it. Two of the four rest on one turn only.

## Color and weight (James, 2026-12-01)
James: "i believe your big clue is correct. i've seen him enough to know this and the coloring has meaning as far as heavier or more significant lines/levels". This is James's observation from watching him; not yet measured. Which colors rank heavier is not yet recorded.
- Seen in the 12-01 frames: line thickness varies too. The long lower orange and magenta lines are drawn thick; other lines of the same colors are thin.
- So every logged line gets color AND thickness. Scoring results are also broken out by each (added before any holdout chart was viewed). Expect small counts per group.

## Full-morning replay of the 12-01 stream (best source so far)
- The stream ended and became an ordinary public replay (3:08:31, player not live, normal seek bar). Video time 0 is about 08:54:31 ET; it ends about 12:03 ET. 76 frames, one per 2 chart minutes, 09:32:30-12:02:30 ET (`lines/rep_HHMM.png`, session scratchpad). Chart clocks matched file names on those opened (about 12 of 76); the rest are not yet reviewed.
- Correction: the 38 `live2_*.png` frames taken before this are pre-market playback (chart clock about 08:54-09:30 ET) and show no new lines. They were first reported as 12:05-12:43 ET live frames from file save times, without being opened.

Read by eye from the opened frames (times ET, angles not yet measured):
- **09:38:** a falling teal pair, one rising orange line and one steep falling gray line already drawn, 8 minutes after the open. By 09:46 the orange had been moved down at about the same angle, and a gentle falling and a steep rising blue line were added.
- **09:54:** parallel copies: teal 4, orange 3, rising blue 3, falling blue 2. More angles are born later (e.g. a second gray slope after the 09:58 high; magenta not on screen at 10:48, there by 11:25).
- **Weight is sometimes added later.** The lowest orange (through the 09:35 low) was thin at 10:00:32 and thick at 10:02:32. A second orange, a copy through the 10:15 low, is absent at 10:18:31 and already thick at 10:22:32. Magenta lines are thick in later frames; when they became so is not yet read.
- For v2: seeding must work from the first few minutes (v1's first line came at 10:07), possibly using pre-market bars.
- **Scoring addition (before any holdout chart):** a line counts as heavy only from the time it is first seen thick; earlier tests count as thin.

## 11-20 frames (development day; date confirmed from the chart axis)
Five video frames; angles read by eye from two of them (about +/-15%).
- By 09:43 ET, 13 minutes after the open, parallel sets were already drawn. At 10:10 the same families had more copies: teal about -0.048, orange +0.073, magenta +0.030, falling blue about -0.29.
- These differ from 12-01's teal and orange, and from Sept 24. **Angles are set per day, from early turns.**
- His 30-minute chart carries long parallel sets across several days. Read by eye, its colored families do not match the 1-minute ones by color. A few slopes are close across different colors, which proves nothing, and the 30-minute view hides pre-market hours, so conversion is uncertain. Origin on the 30-minute chart is not shown.

## v2 rules (draft, not coded, may change on the two development days only)
1. First line of an angle on a day: through two same-kind turns (v1), with its parallel through the opposite side.
2. Keep that day's list of angles.
3. When a new turn is confirmed, copy a listed angle through it (falling through highs, rising through lows). **Open:** he adds one or two per turn, not every angle. Candidates to compare: all matching angles; the one that also passes nearest a second turn; the most recent steep and most recent gentle.
4. A line's first version is never moved or removed after the fact.

## Scoring rule (fixed 2026-12-01 before viewing holdout charts)
- Count only the first test after a line exists: a bar whose high (line above price) or low (line below) comes within $0.10 of it.
- Held: a later 1-min close is $0.40 or more from the line on the side price came from. Broke: a close $0.40 or more on the other side. Whichever comes first within 30 minutes (the touch bar counts); otherwise neither.
- Baseline A (does the angle matter): 200 random lines through the same turn, drawn at the same time, same up/down direction, steepness random between 1/4 and 4 times the real one (log-uniform).
- Baseline B (does the placement matter): 200 copies of the same angle shifted by a random amount up to $1 either way.
- Report held, broke, neither and counts per day, all days, beside both baselines. Holdout days are run once, after v2 is frozen. What result counts as good enough is James's call.
- This scores whether price reacts at a line. It is not a trade result: no options, spread or fees.

## For a later chart swap (not approved, not built)
The server would need the whole session of 1-minute bars (and maybe pre-market) with the same no-hindsight behavior; the card's chart now covers 30 minutes. James 2026-12-01: replace the bubble chart once the rules are good.

## Cautions
- Any use of the break/rejection/profit rules for entries, exits, stops or AUTO is a trading-logic change and needs James's explicit yes.
- The turns used to draw a line cannot count as proof of it. Only a later touch, after the line was drawn, is a test.
- With about 20 lines on the live chart, price is often near one of them.
- A price chart does not show who bought or sold, or whether an algorithm did.
- The lesson is one chosen day from 2023, so it is not evidence of how often the method works. The 2026 live chart uses more colors and slopes than the lesson.
- One live observation: an orange line already on the 10:45 ET frame was reached about 10:47 and price pulled back about $1. The day's high ($738.61) was at nearly the same price, so the two cannot be separated.
- Drawing channels needs hours of 1-minute bars; our order-flow chart shows the last 30 minutes.
