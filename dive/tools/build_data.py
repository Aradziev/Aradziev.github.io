#!/usr/bin/env python3
"""Build dive/data/forecast.json for the Dive Forecast phone app.

Run by the daily dive forecast task after it writes its dashboard files:
  python3 -I build_data.py <scratchpad> <observations_dir> <out forecast.json>

<scratchpad> holds outlook.json, summary.json, alerts.json, buoys.json,
cam.json, sources.json, forecast_log.json, cam_log.json (any may be missing).
<observations_dir> holds the dashboard's "observations" documents (one JSON
file each, as ArtifactData list out_dir writes them); it may be missing.
"""
import json, sys, os, glob, datetime as dt

pad, obs_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]

def load(name, default):
    p = os.path.join(pad, name)
    try:
        return json.load(open(p))
    except Exception:
        return default

summary = load("summary.json", [{}])
summary = summary[0] if isinstance(summary, list) and summary else (summary or {})
cam = load("cam.json", [{}])
cam = cam[0] if isinstance(cam, list) and cam else (cam or {})
flog = load("forecast_log.json", [])
clog = load("cam_log.json", [])

# The user's logged dives: numbers only (their free-text notes stay on the dashboard).
obs = []
for p in sorted(glob.glob(os.path.join(obs_dir, "**", "*.json"), recursive=True)):
    try:
        d = json.load(open(p))
    except Exception:
        continue
    d = d.get("data", d)
    if not isinstance(d, dict) or "date" not in d or "spot_id" not in d:
        continue
    obs.append({k: d.get(k) for k in ("date", "spot_id", "vis_low_ft", "vis_high_ft", "score")})

# Same-day (lead 0) forecast for each logged dive, newest run for that date.
lead0 = {}
for r in flog:
    if r.get("lead_days") == 0:
        lead0[(r["date"], r["spot_id"])] = r
track = []
for o in sorted(obs, key=lambda o: (o["date"], o["spot_id"]), reverse=True):
    f = lead0.get((o["date"], o["spot_id"]), {})
    track.append(dict(o, spot=f.get("spot"), fc_vis_ft=f.get("vis_ft"), fc_low_ft=f.get("vis_low_ft"),
                      fc_high_ft=f.get("vis_high_ft"), fc_score=f.get("score")))

# Pier cam history without the images (keeps the file small); the latest frame is kept below.
cam_hist = [{k: c.get(k) for k in ("date", "at", "vis_low_ft", "vis_high_ft")} for c in clog][-60:]

data = {
    "generated_at": summary.get("generated_at") or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "summary": summary,
    "outlook": load("outlook.json", []),
    "alerts": load("alerts.json", []),
    "buoys": load("buoys.json", []),
    "cam": cam,
    "cam_history": cam_hist,
    "sources": load("sources.json", []),
    "track": track,
}
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
json.dump(data, open(out, "w"), separators=(",", ":"))
print(f"wrote {out}: {len(data['outlook'])} outlook rows, {len(track)} logged dives, "
      f"cam image {'yes' if cam.get('image') else 'no'}, {os.path.getsize(out)//1024} KB")
