# Algo-lines video "SCARY Trap if triggered!" (James sent it 2026-12-04; transcript read, no frames)

Source: video 5bqgd0ICEB4, channel SPY Day Trading (same presenter as the earlier line study), about 16 minutes. Auto-captions read with yt-dlp (installed 2026-12-04 with pip, James's yes); the captions are machine-translated, so some wording is garbled. **No frames were viewed**, so colours and positions are known only from what is said. The recap day is not stated in the transcript. Status: study notes only; nothing is built from them. It adds to `docs/knowledge/algo-levels.md` and the 2026-12-01 notes.

## Cited times (ET, chart time)
10:30, 10:52 (recap); about 7:30 a.m. rebound on the blue line (30-minute chart, morning briefing); a wedge converging on FOMC.

## What the presenter says
- Recap (0:00 to 7:00): a "cup closes" at a line, price pulls back to the 5-day average, and a line is "building liquidity". Called "to the penny". At 10:52, if the last green candle appears, let it roll back to the purple line and watch for a bounce; it bounced. Stop trading once a head and shoulders and then a "nasty wedge" form.
- VWAP: he says he rarely uses it and predicted it would come to the middle of the range; it did (one instance).
- Risk: the pink line limits risk; profit target is the next line.
- Morning briefing (7:00 to 16:38): bears have been building liquidity to keep selling. The blue line is the downside reference; the 5-day, 20-day and 200-day averages converge in a zone (green zone) that price must first reach and hold for any rally. The averages are expected to drift down. Orange is "a more reliable seller". If price does not even reach the green zone he says it is not going up.
- Style: do not gamble one-day SPX options; spreads or hedges; "you don't have to catch every move"; he says he leaves too many lines on the chart on purpose.

## What this gives us, and what it does not
- Confirms again: hand-drawn coloured lines, discretionary wording, no numeric rule. Colour meaning in this video (orange = a bigger seller, green = the 200-day, red wavy = 20-day, yellow = 5-day) is partly a moving-average colour code, not the line-slope colour code in the 2026-12-02 notes. Treat the two as separate until frames confirm.
- Hindsight risk: every example is a hit shown after the fact. No misses, no count, no P&L. Evidence of nothing about expectancy.
- Testable pieces for a later v2 test on dev days only (each needs James's yes first): (1) "pullback to the 5-day or a line after a cup close, then bounce"; (2) the converging 5/20/200-day zone as a first-reach level before a rally; (3) the 7:30 a.m. 30-minute blue-line rebound, which needs premarket data we may not hold.
- Not checked: which colour is which in our replay frames.

## Frame evidence (James sent one chart image 2026-12-04, no date or time given)
Saved as `docs/knowledge/replay-v2/frames-2026-12-04/james-sent-chart-1.png`. A SPY 1-minute chart in the presenter's layout (his "CALENDAR 8:30" widget in the corner). The top-left legend shows three values coloured yellow 735.98, red 734.17 and green 734.66. That matches the moving-average colour code read from the captions (yellow = 5-day, red = 20-day, green = 200-day), read from the image colours, not from a labelled legend. A wavy yellow line runs above price. Many hand-drawn diagonals in teal, blue, orange, pink and grey cross price; the slope-colour code from the 2026-12-02 notes is NOT checked by this frame.
**Dated by James, then confirmed on the live feed (youtube.com/watch?v=4FvZaWmH4Bg, "LIVE SPY Charts with Secret Algorithms", viewed about 10:38 ET on 2026-12-04):** the live chart shows the same candles and lines, so the image is today's, taken a few minutes before 10:38 ET. The live chart's legend is labelled "Daily SMAs 5 20 200" with the values 736.06 (yellow), 734.18 (red) and 734.66 (green), which confirms yellow = 5-day, red = 20-day, green = 200-day from the chart itself. The live stream is a 1-minute SPY chart with a 60-second-delay note in chat; the Discord version has the audio. Live frames saved in the same folder: `live-1038ET.jpg` (full player, the chart clock reads 10:38:19 UTC-5) and `live-1038ET-legend-zoom.png` (the legend). Still unknown: the exact bar time of James's image, so it can be matched to our SPY bars only to within a few minutes.

## Open
- Frames not watched. Re-run with frames if James wants colour meanings checked (ffmpeg and yt-dlp are now installed; the `watch` plugin scripts are still missing).
