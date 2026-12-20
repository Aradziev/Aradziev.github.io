# Dive Forecast

Phone app for Claude's daily San Diego shore-dive forecast (La Jolla Shores, La Jolla Reefs, Point Loma & OB):
visibility ratings, surge, best time to go, alerts, Scripps Pier cam, buoys and track record.

Live at https://aradziev.github.io/dive/ — Chrome on Android → ⋮ → Install app.

`data/forecast.json` is rewritten every morning by the "Daily dive forecast" scheduled task in Claude,
which runs `tools/build_data.py` and pushes the result. Log dives on the Claude dashboard.

Updating the page: change files and push; bump `CACHE` in `sw.js` when icons or the manifest change.

Also in the app: good-day alerts (Web Push from the Cloudflare Worker's morning cron, see `worker/`),
a daily share image `og.png` (made by `tools/build_data.py`, Manrope font in `tools/fonts`, OFL),
and an owner-only "Last forecast run" panel (open owner sign-in with `?owner` or a long press on "Log a dive").
Tides for the day chart come straight from NOAA in the browser (station 9410230), like Tideline.
