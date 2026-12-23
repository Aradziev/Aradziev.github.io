# Dive Forecast (moved)

The page is now https://undertopo.com/diveforecast/ (code in the private `dive-conditions` repo, `undertopo/diveforecast/`).
`index.html` here only forwards there. **Keep this folder:** the forecast data still lives here and both undertopo.com pages read it.

- `data/forecast.json`, `cam/`, `og.png`: rewritten at 7 AM and 7 PM by the "Dive forecast" scheduled task in Claude, which
  runs `tools/build_data.py` and pushes the result. Nothing changes for that task.
- `data/logs.json`: approved dive logs, copied each morning by the "Sync dive logs" workflow.
- Good-day alerts come from the Cloudflare Worker's morning run (see `worker/`), which reads `data/forecast.json`.
- `sw.js` keeps alerts working on phones that turned them on at this address.
