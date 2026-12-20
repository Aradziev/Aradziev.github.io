# Daily dive forecast: rule changes that go with the `dive-overhaul` branch

These edit the "Daily dive forecast" scheduled task's prompt. They are applied only when the branch
is merged, so the live forecast keeps its current rules until then.

## 1. Calibration for the low bias (item 1)

Replace the T4 sentence "but do NOT change the rating rules or visibility method yourself; the user decides."
with "but do NOT change the rating rules or visibility method yourself beyond the CALIBRATION section; the user decides.",
and add this section after HOW TO RATE:

> CALIBRATION (approved by the user Dec 19 2026). Logged dives show the method running low on clean, settled days at the rock reefs:
> Wipeout 30 ft vs a 10-15 ft forecast (Dec 14), Windansea 15-20 ft vs 7-12 ft (Nov 30). After working out vis_ft with the method above,
> when ALL of these hold for a beach and day: at least 2 days since the last swell peak, no real rain in the last 72 hours, the swell
> that beach is exposed to under about 3 ft, and no water-temperature drop of 2°F or more, then raise the range by about 5 ft
> (one band) at the rock-bottom beaches (Wipeout, Windansea, Boomer, Sunset Cliffs, Leucadia, Carlsbad, Solana) and by about 2-3 ft
> at the sandy beaches (La Jolla Shores, Ocean Beach). Then rate from the raised range. Say "calibrated +5 ft" in that row's notes.
> Keep checking it against new logs in T4 and say in the Track record alert if the bias flips.

## 2. Use the pier cam in the ratings (item 2)

Replace Step C's "Report the cam estimate separately: do not use it to rate any beach (for now, while calibrating, not even La Jolla Shores)."
and the "(required, but it must NOT change any rating)" in its heading with:

> Step C (required). When the frame is clear (not dark), use it for TODAY only: set La Jolla Shores' vis_ft to a blend of the cam range
> and your method's range, weighting the cam 2 to 1 (the cam sits at this beach). For Boomer and Wipeout, move today's range toward the
> cam by up to half the difference when they share the same swell exposure that day. Use the cam as settling evidence only for later
> days. Set "used_in_scores": true in cam.json when you used it, false when the frame was dark or the stream failed.

## 3. Ranking tie-break (item 3)

In RANKING, replace "Break ties by: lower surge, then the smaller expected shorebreak/safer entry, then spear-legal" with:

> Break ties by: the higher visibility range midpoint, then lower surge, then the smaller expected shorebreak/safer entry, then spear-legal

(The app already orders each day's top 3 this way.)

## 4. Phone app note

In PHONE APP ON GITHUB, G4: build_data.py now also writes dive/og.png (the share image) and stages it with the cam frames,
so `git add dive/data/forecast.json` plus the commit picks it up. No prompt change needed; noted here so it isn't a surprise.
