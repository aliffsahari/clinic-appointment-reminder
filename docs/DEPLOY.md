# Deployment

Two deployments from one repo. They differ **only in environment variables**.

> Host choice: see "Verified host options" below. The pilot (real clinic) and demo (judges) can use the same host.

## Verified host options (free tier, checked Dec 2026)

You must verify current terms at signup — free tiers change. What was verified empirically during this build:

| Host | HTTPS | Persistent storage | Free tier notes |
|---|---|---|---|
| **Render** | yes | **no** (ephemeral: every deploy/restart wipes the disk — verified; use Postgres via `DATABASE_URL`) | Free web services **spin down** after 15 min idle (~50s cold start) and **block all outbound SMTP** (verified — use the Brevo HTTP email API instead). |
| **Neon** (Postgres) | n/a | yes (free Postgres, 0.5GB) | Free tier autosuspends between queries; fine for this app's volume. |
| **Railway** | yes | yes (volumes; small free trial credit, then paid) | Trial credit may run out during judging. |
| **Fly.io** | yes | yes (volumes, free allowance varies) | Requires a credit card on file even for free allowances. |
| **VPS (e.g. DigitalOcean, Vultr)** | via Caddy/nginx | yes (SQLite file directly) | ~USD 4–6/month; most reliable for the pilot. |

**Recommended:** demo on Render free tier (spin-down is fine — judges see the cold start once) with Neon Postgres for its data (or none at all: the demo re-seeds fake data on every boot, so ephemeral is actually the desired "resets on a schedule" behaviour). **Pilot on Render free + Neon Postgres** so real appointments survive redeploys; SMTP email won't work on Render free, so the pilot uses the Brevo API (`BREVO_API_KEY`). For a 24-hour clinic that must never sleep, upgrade to paid ($7/mo) or move to a VPS later.

## What you must do yourself (I cannot create accounts)

1. Create the host account (Render) — do NOT reuse important passwords.
2. Create **two** services from the same repo: `demo` and `pilot`.
3. Set env vars per service (list below) in the host dashboard.
4. For the pilot, set a strong `STAFF_PASSWORD` (generate one; store it in your password manager).
5. For persistent data: create a **Neon** (or any Postgres) database, copy its connection string, and set it as `DATABASE_URL`. **Never commit the connection string** — env vars only.

## Environment variables

### Demo instance

```
APP_URL=https://<your-demo-url>
SESSION_SECRET=<long random string, unique to demo>
STAFF_PASSWORD=<demo-only password, never reused>
DEMO_MODE=true
DEMO_STAFF_HINT=true
WHATSAPP_MODE=dryrun
CLINIC_NAME="Klinik Anda 24 Jam Beranang"
CLINIC_PHONE=601200000000          # placeholder, unused in dryrun
CLINIC_ADDRESS="Beranang, Selangor"
```

No `DATABASE_URL` needed: the demo auto-seeds fake data on boot when the
database is empty, so data loss on redeploys is the intended "demo resets"
behaviour.

### Pilot instance

```
APP_URL=https://<your-pilot-url>
SESSION_SECRET=<long random string, unique to pilot>
STAFF_PASSWORD=<strong password, stored in your password manager>
DEMO_MODE=false
DEMO_STAFF_HINT=false
WHATSAPP_MODE=click
DATABASE_URL=<Postgres connection string from Neon — secret, env only>
BREVO_API_KEY=<Brevo transactional API key — email over HTTPS, SMTP is blocked on Render free>
CLINIC_NAME="Klinik Anda 24 Jam Beranang"
CLINIC_PHONE=<real clinic WhatsApp number, digits only>
CLINIC_ADDRESS=<real address>
REMINDER_DAY_BEFORE_TIME=09:00
REMINDER_DAY_OF_HOURS_BEFORE=3
```

`DATABASE_URL` is what makes pilot data survive redeploys: tables are created
automatically on startup if missing, and no seed data is ever inserted
(`DEMO_MODE=false`). SQLite remains the default when `DATABASE_URL` is unset
(local development).

## Deploy steps (Render example)

1. Push the repo to GitHub (see README/GitHub section).
2. Render dashboard → New → Web Service → connect the repo.
3. Name: `clinic-reminder-demo`. Runtime: Node. Build: `npm install`. Start: `npm start`.
4. Add all demo env vars above.
5. Deploy, then open `https://<url>/health` — expect `{"ok":true,...}`.
6. Repeat for the pilot with pilot env vars. For pilot persistence:
   a. Create a free Postgres (e.g. Neon) → copy the connection string
   b. Set it as `DATABASE_URL` on the pilot service (secret; never commit)
   c. Do NOT seed the pilot — it starts empty by design.

## Post-deploy verification checklist

- [ ] `GET /health` returns ok
- [ ] `/book` loads, form builds a wa.me link on submit (no data stored)
- [ ] Staff login works with the instance's password
- [ ] Confirm an appointment → appears on dashboard
- [ ] Demo: fast-forward button fires reminders into the outbox
- [ ] Demo: simulated reply "2" flips status to RESCHEDULE_REQUESTED

## Where the cron runs

The scheduler runs **inside the web process** (`node-cron`) at a configurable
cadence: `SCHEDULER_MINUTES` (default **15**). The 15-minute default lets
Neon's free-tier Postgres suspend between passes (a 5-minute cron would keep
it permanently awake). Reminders remain correct at any cadence because they
are due-time based and idempotent — a slower cadence only delays a reminder
by up to one interval. On hosts that spin down idle web instances (Render
free tier), passes also only run while the instance is awake; for a 24-hour
clinic that must never miss a window, use a paid/persistent instance.

## Cold-start resilience (Render free + Neon free)

Verified behaviours built into the app:

- The server **binds its port before touching the database**, so Render's
  gateway always has a healthy target — no 502 while Neon wakes.
- `/health` answers **without querying the database** (fast liveness probe).
- Every Postgres query goes through a **retry helper** (exponential backoff,
  ~12s total) covering connection errors, timeouts, and idle-client
  terminations. Exhausted retries return a friendly **503 "please retry"**
  page instead of a crash.
- A **background warm-up query** runs at startup, non-blocking.
- One remaining caveat: the very first request after a long idle period can
  take several seconds (Render instance boot + Neon wake). That's slow, not
  broken.

## DATABASE_URL SSL mode (silencing the pg warning)

Node's `pg` prints a warning for `sslmode=require` because it currently maps
to `verify-full` (the *stronger* setting). Either is fine; to make the
connection string explicit, append `sslmode=verify-full` (keeps current
behaviour) or `uselibpqcompat=true&sslmode=require` (libpq compatibility).
Both silence the warning. Never commit the connection string.
