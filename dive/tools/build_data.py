#!/usr/bin/env python3
"""Build dive/data/forecast.json for the Dive Forecast phone app.

Run by the daily dive forecast task after it writes its dashboard files:
  python3 -I build_data.py <scratchpad> <observations_dir> <out forecast.json>

<scratchpad> holds outlook.json, summary.json, alerts.json, buoys.json,
cam.json, sources.json, forecast_log.json, cam_log.json (any may be missing).
It also saves each pier cam frame as dive/cam/<date>.jpg (staged with git add).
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

# Dives logged in the app (Cloudflare backend), copied to data/logs.json each morning
# by the "Sync dive logs" GitHub workflow. Only the owner's own logs go in the track record;
# other divers' approved logs stay in logs.json for the forecast task to weigh.
seen = {(o["date"], o["spot_id"]) for o in obs}
try:
    for l in json.load(open(os.path.join(os.path.dirname(os.path.abspath(out)), "logs.json"))).get("logs", []):
        if l.get("source") == "owner" and (l.get("date"), l.get("spot_id")) not in seen:
            seen.add((l["date"], l["spot_id"]))
            obs.append({k: l.get(k) for k in ("date", "spot_id", "vis_low_ft", "vis_high_ft", "score")})
except Exception:
    pass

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

# Pier cam history: every saved frame becomes its own picture, dive/cam/<date>.jpg, next to
# the data folder (written once, never changed), and forecast.json lists them without the image data.
import base64, re, subprocess
dive_dir = os.path.dirname(os.path.dirname(os.path.abspath(out)))
cam_dir = os.path.join(dive_dir, "cam")
os.makedirs(cam_dir, exist_ok=True)
frames = {c.get("date"): c for c in clog if c.get("date")}
if cam.get("image") and cam.get("at"):
    today = summary.get("generated_at", "")[:10]
    run_day = (clog[-1].get("date") if clog else None) or today
    frames.setdefault(run_day, {"date": run_day, "at": cam.get("at"), "vis_low_ft": cam.get("vis_low_ft"),
                                "vis_high_ft": cam.get("vis_high_ft"), "image": cam.get("image")})
new_files, cam_hist = [], []
for day in sorted(frames):
    c = frames[day]
    row = {k: c.get(k) for k in ("date", "at", "vis_low_ft", "vis_high_ft")}
    img = c.get("image")
    path = os.path.join(cam_dir, f"{day}.jpg")
    if isinstance(img, str) and re.match(r"^data:image/jpe?g;base64,", img) and re.match(r"^\d{4}-\d{2}-\d{2}$", day):
        if not os.path.exists(path):
            open(path, "wb").write(base64.b64decode(img.split(",", 1)[1]))
            new_files.append(path)
    if os.path.exists(path):
        row["img"] = f"cam/{day}.jpg"
    cam_hist.append(row)
# Point today's cam card at its saved picture instead of repeating the image data.
if cam.get("image") and cam_hist and cam_hist[-1].get("img") and cam_hist[-1].get("at") == cam.get("at"):
    cam = {k: v for k, v in cam.items() if k != "image"}
    cam["img"] = cam_hist[-1]["img"]
# No picture this time: say why. The cam's own page tells an offline cam ("Currently Offline", no stream address) from a changed
# page, which the forecast can't tell by itself. The evening run keeps what the morning run found.
alerts = load("alerts.json", [])
if cam.get("at") and cam.get("vis_low_ft") is None and not cam.get("image") and not cam.get("img"):
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from cam_retry import look, without_cam, pt, clock
        try:
            before = json.load(open(out)).get("cam") or {}
        except Exception:
            before = {}
        off = before.get("status") == "offline" if before.get("at") == cam["at"] else look()[0] == "offline"
        if off:
            text = f"The Scripps Pier cam was offline at {clock(pt(cam['at']))}, so today's ratings were made without it."
            cam = dict(cam, status="offline", pilings="No picture: the cam was offline.")
            alerts = without_cam(alerts) + [{"id": "cam-offline", "kind": "Cam check", "text": text}]
            print("pier cam: OFFLINE, its own page says so. In the notification and reply give the reason as just \"cam offline\"; "
                  "the page hasn't changed and the script isn't broken.")
    except Exception as e:
        print("pier cam: could not check why there's no picture:", e)
if new_files:
    # Stage the new frames so the task's commit of forecast.json includes them.
    try:
        subprocess.run(["git", "-C", dive_dir, "add", "--", *new_files], check=True)
    except Exception as e:
        print("could not git-add the new cam frames:", e)
print(f"pier cam: {len(new_files)} new frame(s) saved and staged in dive/cam (commit them with forecast.json)")

# Forecast trend: for each upcoming day, the overall coast rating in this run (the average of every
# beach we check, to one decimal) vs what the previous run and a run about 3 days earlier forecast
# for that same day. The day's top beach is kept too, for context.
def overall(rows):
    by_spot = {r.get("spot_id") or r.get("spot"): r for r in rows}  # one score per beach (a rerun replaces it)
    sc = [float(r["score"]) for r in by_spot.values() if isinstance(r.get("score"), (int, float))]
    return round(sum(sc) / len(sc), 1) if sc else None

def trend_block():
    outlook_rows = load("outlook.json", [])
    runs = sorted({r.get("run_date") for r in flog if r.get("run_date")})
    if len(runs) < 2:
        return None
    latest = runs[-1]
    prev = runs[-2]
    ld = dt.date.fromisoformat(latest)
    older = next((r for r in reversed(runs[:-1]) if (ld - dt.date.fromisoformat(r)).days >= 3), None)
    def avg(run, date):
        return overall([r for r in flog if r.get("run_date") == run and r.get("date") == date]) if run else None
    def best(run, date):
        rows = [r for r in flog if r.get("run_date") == run and r.get("date") == date and isinstance(r.get("score"), (int, float))]
        if not rows:
            return None, None
        b = next((r for r in rows if r.get("rank") == 1), None) or max(rows, key=lambda r: r["score"])
        return b["score"], b.get("spot")
    days = []
    for date in sorted({r["date"] for r in flog if r.get("run_date") == latest and r.get("date", "") >= latest}):
        now = avg(latest, date)
        top, spot = best(latest, date)
        if now is None:
            continue
        p = avg(prev, date)
        o = avg(older, date)
        day = next((r.get("day") for r in flog if r.get("run_date") == latest and r.get("date") == date), date)
        short = next((r.get("short") for r in outlook_rows if r.get("date") == date and r.get("spot") == spot), None)
        days.append({"date": date, "day": day, "now": now, "top": top, "spot": spot, "short": short, "prev": p, "older": o})
    return {"basis": "overall", "latest_run": latest, "prev_run": prev, "older_run": older, "days": days}

# What this run had to work with, for the owner's "Last forecast run" panel in the app.
EXPECTED = ["outlook.json", "summary.json", "alerts.json", "buoys.json", "cam.json", "sources.json", "forecast_log.json", "cam_log.json"]
run = {"missing": [f for f in EXPECTED if not os.path.exists(os.path.join(pad, f))], "cam_new": len(new_files), "logged": len(obs)}

# Share image (dive/og.png): what a link to the app shows in texts and chats. Today's best dive on the shell photo.
def share_image():
    from PIL import Image, ImageDraw, ImageFont, ImageEnhance
    here = os.path.dirname(os.path.abspath(__file__))
    F = lambda w, n: ImageFont.truetype(os.path.join(here, "fonts", f"manrope-latin-{w}-normal.woff"), n)
    outlook = load("outlook.json", [])
    b = next((r for r in outlook if r.get("day") == summary.get("best_day") and r.get("spot") == summary.get("best_spot")), None)
    if not b:
        return False
    SCALE = {1: "#c9383c", 1.5: "#c2521a", 2: "#e8913a", 2.5: "#a19700", 3: "#15804c", 3.5: "#007b8a", 4: "#1473c0", 4.5: "#4767d6", 5: "#6b4fd8"}
    WORD = ["Terrible", "Bad", "Fair", "Good", "Epic"]
    sc = max(1, min(5, round(float(b.get("score") or 1) * 2) / 2))
    fg = (26, 18, 6) if sc in (2, 2.5) else (255, 255, 255)
    W, H = 1200, 630
    bg = Image.open(os.path.join(here, "..", "img", "abalone-top.webp")).convert("RGB")
    bw, bh = bg.size
    bg = bg.resize((W, int(bh * W / bw))).crop((0, 120, W, 120 + H))
    img = ImageEnhance.Brightness(bg).enhance(0.45)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((60, 60, 520, 570), 40, fill=SCALE[sc])
    num = str(int(sc)) if sc == int(sc) else f"{sc:.1f}"
    d.text((290, 250), num, font=F(800, 260 if len(num) == 1 else 190), fill=fg, anchor="mm")
    d.text((290, 445), WORD[int(sc) - 1] + ("+" if sc % 1 else ""), font=F(800, 64), fill=fg, anchor="mm")
    d.text((290, 510), "out of 5", font=F(600, 32), fill=fg, anchor="mm")
    x = 580
    d.text((x, 90), "BEST DIVE THIS WEEK", font=F(800, 28), fill=(238, 243, 248))
    d.text((x, 140), str(b.get("day", "")), font=F(800, 62), fill=(255, 255, 255))
    spot = str(b.get("spot", ""))
    size = 54
    while F(800, size).getlength(spot) > W - x - 50 and size > 30:
        size -= 2
    d.text((x, 220), spot, font=F(800, size), fill=(255, 255, 255))
    lines = [f"{b.get('vis_ft', '')} ft visibility", f"{b.get('surge', '')} surge"]
    if b.get("best_time"):
        lines.append("Best " + str(b["best_time"]))
    for i, t in enumerate(lines):
        d.text((x, 330 + i * 58), t, font=F(600, 42), fill=(220, 230, 240))
    d.text((x, 530), "San Diego Dive Forecast", font=F(800, 30), fill=(245, 160, 74))
    path = os.path.join(dive_dir, "og.png")
    img.save(path, "PNG")
    subprocess.run(["git", "-C", dive_dir, "add", "--", path], check=False)
    return True
try:
    run["share_image"] = share_image()
except Exception as e:
    run["share_image"] = False
    run["share_error"] = str(e)[:120]
print("share image:", "updated" if run.get("share_image") else "not made " + run.get("share_error", ""))

data = {
    "generated_at": summary.get("generated_at") or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "summary": summary,
    "outlook": load("outlook.json", []),
    "alerts": alerts,
    "buoys": load("buoys.json", []),
    "cam": cam,
    "cam_history": cam_hist,
    "sources": load("sources.json", []),
    "track": track,
    "trend": trend_block(),
    "run": run,
}
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
json.dump(data, open(out, "w"), separators=(",", ":"))
print(f"wrote {out}: {len(data['outlook'])} outlook rows, {len(track)} logged dives, "
      f"cam image {'yes' if cam.get('image') else 'no'}, {os.path.getsize(out)//1024} KB")
