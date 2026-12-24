# Dive Forecast (moved)

The page is now https://undertopo.com/diveforecast/ (code in the private `dive-conditions` repo, `undertopo/diveforecast/`).
`index.html` here only forwards there. **Keep this folder:** the forecast data still lives here and both undertopo.com pages read it.

- `data/forecast.json`, `cam/`, `og.png`: rewritten at 7 AM and 7 PM by the "Dive forecast" scheduled task in Claude, which
  runs `tools/build_data.py` and pushes the result. Nothing changes for that task.
- `data/logs.json`: approved dive logs, copied each morning by the "Sync dive logs" workflow.
- Good-day alerts come from the Cloudflare Worker's morning run (see `worker/`), which reads `data/forecast.json`.
- `sw.js` keeps alerts working on phones that turned them on at this address.
- `tools/cam_retry.py`: the noon second try at the Scripps Pier cam, run daily by the "Dive forecast: noon pier cam retry" scheduled
  task in Claude. It does nothing when the 7 AM forecast has its picture. Otherwise, if the cam plays, it adds the picture and re-rates
  today at La Jolla Shores (and Boomer and Wipeout when they get the same swell). `generated_at` stays the morning's, so good-day
  alerts aren't repeated, and the track record keeps the morning ratings.
- `tools/build_data.py` asks the cam's own page why a picture is missing and writes "offline" when the page says so.
