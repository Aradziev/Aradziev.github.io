#!/usr/bin/env python3
"""Noon second try at the Scripps Pier cam, for days when the 7 AM forecast got no picture.

Run by the "Dive forecast: noon pier cam retry" scheduled task in Claude, from anywhere:
  python3 -I cam_retry.py check <forecast.json>
      NEEDED (this morning has no picture) or NOTHING TO DO
  python3 -I cam_retry.py frame <folder>
      GOT FRAME (saves frame.jpg to look at and cam_small.jpg to publish), OFFLINE or FAILED
  python3 -I cam_retry.py apply <forecast.json> <folder> <low ft> <high ft> "<pilings>" "<water>" [boomer] [wipeout]
      puts the picture and estimate in forecast.json and re-rates TODAY only: La Jolla Shores becomes a blend of the cam range and the
      morning range, cam counting twice; each named beach moves halfway to the cam. Also writes <folder>/log_cam.json for the log entry.
generated_at stays the morning's, so good-day alerts aren't sent twice, and the track record keeps the morning forecast.
build_data.py uses look() from here to tell a cam that's offline from a page that changed.
"""
import base64, datetime as dt, json, os, re, shutil, subprocess, sys, time, urllib.parse, urllib.request
from zoneinfo import ZoneInfo

PAGE = "https://hdontap.com/stream/018408/scripps-pier-underwater-live-webcam/"
PT = ZoneInfo("America/Los_Angeles")

def get(u, timeout=30):
    with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=timeout) as r:
        return r.read()

def look():
    """(state, stream address): 'on', 'offline' (the cam's page says so), 'nolink' (neither) or 'nopage'."""
    try:
        h = get(PAGE).decode("utf-8", "replace")
    except Exception as e:
        return "nopage", str(e)
    m = re.search(r'https://live\.hdontap\.com/hls/[^"]+?\.m3u8[^"]*', h)
    if m:
        return "on", m.group(0).replace("\\u0026", "&").replace("&amp;", "&").rstrip("\\")
    return ("offline" if re.search("currently offline", h, re.I) else "nolink"), None

def pt(iso):
    return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(PT)

def clock(t):
    return t.strftime("%I:%M %p").lstrip("0")

def check(path):
    d, today = json.load(open(path)), dt.datetime.now(PT).date()
    c = d.get("cam") or {}
    if pt(d["generated_at"]).date() != today:
        return "NOTHING TO DO: today's forecast isn't there"
    if c.get("img") or c.get("vis_low_ft") is not None:
        return "NOTHING TO DO: this morning's forecast has its pier cam picture"
    return "NEEDED: this morning's forecast has no pier cam picture"

def frame(folder):
    os.makedirs(folder, exist_ok=True)
    why = ""
    for n in range(2):
        if n:
            time.sleep(20)
        state, u = look()
        if state == "offline":
            why = "OFFLINE: the cam's page says it's currently offline"
            continue
        if state != "on":
            why = "FAILED: " + ("no stream address and no offline notice on the cam's page" if state == "nolink" else f"the cam's page didn't load ({u})")
            continue
        try:
            for _ in range(3):
                last = [s for s in get(u).decode().splitlines() if s and s[0] != "#"][-1]
                u = urllib.parse.urljoin(u, last)
                if ".m3u8" not in u:
                    break
            seg, full, small = (os.path.join(folder, f) for f in ("seg.ts", "frame.jpg", "cam_small.jpg"))
            open(seg, "wb").write(get(u, 40))
            ff = ["ffmpeg", "-loglevel", "error", "-y", "-i"]
            subprocess.run(ff + [seg, "-frames:v", "1", "-vf", "scale=1280:-1", full], check=True)
            subprocess.run(ff + [full, "-vf", "scale=960:-1", "-q:v", "5", small], check=True)
            at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            open(os.path.join(folder, "at.txt"), "w").write(at)
            return f"GOT FRAME at {at}: {full}"
        except Exception as e:
            why = f"FAILED: the stream is listed but no picture came ({e})"
    return why

def rng(s):
    s = str(s).replace("ft", "").replace("–", "-").strip()
    if s.startswith("<"):
        return 0.0, float(s[1:])
    a, *b = s.split("-")
    return float(a), float(b[0]) if b else float(a)

def rate(mid):
    """The forecast's own bands: under 5 ft = 1, 5-10 = 2, 10-15 = 3, 15-25 = 4, 25+ = 5, a half right at an edge."""
    for edge, near, below in ((5, .5, 1), (10, .75, 2), (15, .9, 3), (25, 1.5, 4)):
        if mid < edge - near:
            return below
        if mid <= edge + near:
            return below + .5
    return 5

def apply(path, folder, lo, hi, pilings, water, spots):
    d, now = json.load(open(path)), dt.datetime.now(PT)
    today = now.date().isoformat()
    lo, hi = float(lo), float(hi)
    if not check(path).startswith("NEEDED"):
        raise SystemExit("nothing changed. " + check(path))
    if not 0 <= lo <= hi <= 40 or hi < 1:
        raise SystemExit("nothing changed: that visibility range can't be right")
    if set(spots) - {"boomer", "wipeout"}:
        raise SystemExit("nothing changed: only boomer and wipeout can follow the cam besides the Shores")
    at = open(os.path.join(folder, "at.txt")).read().strip()
    small = os.path.join(folder, "cam_small.jpg")
    rows = [r for r in d["outlook"] if r["date"] == today]
    num = lambda x: int(x) if float(x).is_integer() else x
    done = []
    for r in rows:
        w = 2 / 3 if r["spot_id"] == "shores" else 1 / 2 if r["spot_id"] in spots else 0
        if not w:
            continue
        a, b = rng(r["vis_ft"])
        a2, b2 = round(a + (lo - a) * w), round(b + (hi - b) * w)
        was = (r["vis_ft"], r["score"])
        r["vis_ft"], r["score"] = (f"<{b2}" if a2 == 0 else f"{a2}-{b2}"), num(rate((a2 + b2) / 2))
        if r.get("notes"):
            r["notes"] += f" Updated at {clock(pt(at))} from the pier cam (was {was[0]} ft)."
        done.append(f"{r['short']} {was[0]} ft, {was[1]} -> {r['vis_ft']} ft, {r['score']}")
    if not done:
        raise SystemExit("nothing changed: no La Jolla row for today")
    # today's top 3 again, by the forecast's own order: rating, middle of the range, less surge, then this morning's order
    surge = {"Low": 0, "Medium": 1, "High": 2}
    old = {r["spot_id"]: r.get("rank") or 99 for r in rows}
    rows.sort(key=lambda r: (-r["score"], -sum(rng(r["vis_ft"])), surge.get(r.get("surge"), 1), old[r["spot_id"]]))
    for i, r in enumerate(rows):
        r["rank"] = i + 1 if i < 3 else None
        if i < 3 and not r.get("notes"):
            r["notes"] = f"Surge: {r.get('surge')}. Moved up at {clock(pt(at))} after the pier cam showed {num(lo)}-{num(hi)} ft at Scripps Pier."
    first = next(i for i, r in enumerate(d["outlook"]) if r["date"] == today)
    d["outlook"] = [r for r in d["outlook"][:first]] + rows + [r for r in d["outlook"][first:] if r["date"] != today]
    # the week's best dive, only if today overtakes it or was it
    s, top = d.get("summary") or {}, rows[0]
    if top["score"] > (s.get("best_score") or 0) or s.get("best_day") == top["day"]:
        b = min((r for r in d["outlook"] if r.get("rank") == 1), key=lambda r: (-r["score"], r["date"]))
        s.update(best_day=b["day"], best_spot=b["spot"], best_score=b["score"], headline=f"Best dive day: {b['day']} at {b['spot']}, {b['score']}/5")
    img = f"cam/{today}.jpg"
    os.makedirs(os.path.join(os.path.dirname(path), "..", "cam"), exist_ok=True)
    shutil.copyfile(small, os.path.join(os.path.dirname(path), "..", img))
    first_try = (d.get("cam") or {}).get("at")
    seen = {"at": at, "vis_low_ft": num(lo), "vis_high_ft": num(hi)}
    d["cam"] = dict(seen, pilings=pilings, water=water, used_in_scores=True, img=img)
    d["cam_history"] = [c for c in d.get("cam_history", []) if c.get("date") != today] + [dict(date=today, **seen, img=img)]
    names = [r["spot"] for r in sorted(rows, key=lambda r: r["spot_id"] != "shores") if r["spot_id"] == "shores" or r["spot_id"] in spots]
    text = (f"The Scripps Pier cam had no picture at {clock(pt(first_try)) if first_try else '7 AM'}. At {clock(pt(at))} it showed about "
            f"{num(lo)}-{num(hi)} ft, so today's rating{'s' if len(names) > 1 else ''} for {' and '.join([', '.join(names[:-1]), names[-1]] if len(names) > 1 else names)} "
            f"{'were' if len(names) > 1 else 'was'} updated.")
    alerts = without_cam(d.get("alerts", []))
    d["alerts"] = alerts + [{"id": "cam-noon", "kind": "Cam check", "text": text}]
    json.dump(d, open(path, "w"), separators=(",", ":"))
    image = "data:image/jpeg;base64," + base64.b64encode(open(small, "rb").read()).decode()
    json.dump({"cam": dict(date=today, **seen, image=image)}, open(os.path.join(folder, "log_cam.json"), "w"))
    return "UPDATED\n" + "\n".join(done) + f"\ntop 3 today: {' · '.join(f'''{r['short']} {r['score']}''' for r in rows[:3])}\n{text}"

def without_cam(alerts):
    """The alerts without their sentences on a missing pier cam picture (an alert about nothing else goes)."""
    out = []
    for a in alerts:
        t = str(a.get("text", ""))
        if re.search(r"\bcam\b|hdontap", t, re.I) and a.get("kind") in ("Cam check", "Stale data", "Live access"):
            t = " ".join(s for s in re.split(r"(?<=[.!?])\s+", t) if not re.search(r"\bcam\b|hdontap|stream|snapshot|frame", s, re.I))
            if not t:
                continue
            a = dict(a, text=t)
        out.append(a)
    return out

if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["check"] and len(a) == 2:
        print(check(a[1]))
    elif a[:1] == ["frame"] and len(a) == 2:
        print(frame(a[1]))
    elif a[:1] == ["apply"] and len(a) >= 7:
        print(apply(os.path.abspath(a[1]), a[2], a[3], a[4], a[5], a[6], [x.lower() for x in a[7:]]))
    else:
        sys.exit(__doc__)
