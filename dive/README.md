# Dive Forecast (moved)

The page is https://undertopo.com/diveforecast/. Its data, scripts and instructions moved to the private `dive-conditions` repo
(`undertopo/forecast/`) on December 23, 2026, and are served from undertopo.com/feed/.
`index.html` here only forwards there.

- `data/forecast.json`, `cam/`, `og.png`: a backup copy, pushed here after every forecast until the owner turns it off. This repo is
  public: only the public feed may be copied here.
- `data/logs.json`: approved dive logs, copied each morning by the "Sync dive logs" workflow. Only the old scripts used it.
- `tools/`: the old scripts, kept while the backup copy runs.
- Good-day alerts (Cloudflare Worker, see `worker/`) read undertopo.com/feed/, and this copy if that one can't be read.
- `sw.js` keeps alerts working on phones that turned them on at this address.
