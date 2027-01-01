# aradziev-api (Cloudflare Worker)

One small backend for the site's apps. Free Cloudflare plan covers it.

| Route | Who | What |
|---|---|---|
| `GET /health` | anyone | `{"ok":true}` |
| `POST /dive/logs` | anyone (from aradziev.github.io or undertopo.com) | Log a dive. Others' logs wait for review; with your owner code they're approved at once. 5 per hour per visitor. |
| `GET /dive/logs` | anyone | Approved logs, for the daily forecast to read, without names or notes. |
| `GET /dive/logs/pending` | owner | Review queue. |
| `POST /dive/logs/<id>/approve` · `/reject` | owner | Review. |
| `POST /push/review/subscribe` `{subscription}` | owner | Phone alert when someone's log waits for review (at most one per 15 minutes). `/push/review/unsubscribe` stops it. |
| `GET /push/key` | anyone | Public key the Workout App subscribes with. |
| `POST /push/timer` `{subscription, seconds}` | app | Rest alert fires on the second, screen off or not. |
| `POST /push/cancel` `{subscription}` | app | Cancel it. |
| `POST /sync/push` `{id, app, data}` | app | Store an app's backup. The phone encrypts it with its sync key first, so only ciphertext is stored. |
| `POST /sync/pull` `{id, app}` | app | Read the backup back (only a phone with the key can decrypt it). |
| `POST /todo/pull` `{list, since}` · `POST /todo/push` `{list, rows}` · `POST /todo/ics` `{list, url}` | app | Private daily to-do list. Each task is encrypted on the device with a key from your private code; the server stores only ciphertext. `/todo/ics` fetches your Restaurant365 calendar link so the app can add shifts. `/todo/sched/set·del·status`: daily 4 AM Pacific check that adds new or changed shifts, encrypted to the app's public key so the worker can write them but not read your list. |
| `GET /cam/checks` | anyone | Scripps Pier underwater cam uptime log, newest first (`at` ms, `status` up/down/unknown). The worker checks at :55 each daylight hour (`src/cam.js`); the page is `/scrippscam/`. |
| `GET /tiles/<path>` | anyone | Depth-map tiles from R2 (off until R2 is turned on). |

Owner = header `Authorization: Bearer <OWNER_CODE>`. Ten wrong codes in a row lock that visitor out for a minute (429), even with the right code; more wrong codes make it 5, 15 and then 60 minutes.

Storage: D1 database `aradziev-db` (logs, push subscriptions, the Worker's own push keys, encrypted app backups),
one Durable Object per phone for rest timers, R2 bucket `aradziev-tiles` later.

## Deploying

GitHub Actions does it (`.github/workflows/deploy-worker.yml`): it creates the database the
first time, applies `migrations/`, deploys, and sets the owner code. Repo secrets needed:

- `CLOUDFLARE_API_TOKEN` — Cloudflare → My Profile → API Tokens → Create Token →
  "Edit Cloudflare Workers" template, then add **Account · D1 · Edit**.
- `CLOUDFLARE_ACCOUNT_ID` — shown on the Cloudflare dashboard (Workers & Pages, right side).
- `OWNER_CODE` — any long private code you pick (no spaces). A new one works only after the next deploy: push any change in `worker/`, or run the workflow by hand.

The account also needs a workers.dev subdomain (Workers & Pages page, first visit).

Run it: GitHub → Actions → Deploy Cloudflare Worker → Run workflow. After that it
redeploys itself whenever `worker/` changes on main.

## Local testing

```
cd worker && npm install
echo OWNER_CODE=test > .dev.vars
npx wrangler d1 migrations apply aradziev-db --local
npx wrangler dev
```
