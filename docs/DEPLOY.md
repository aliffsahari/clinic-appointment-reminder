# Deployment

Two deployments from one repo. They differ **only in environment variables**.

> Host choice: see "Verified host options" below. The pilot (real clinic) and demo (judges) can use the same host.

## Verified host options (free tier, checked Dec 2026)

You must verify current terms at signup — free tiers change. What was verified from documentation:

| Host | HTTPS | Persistent disk | Free tier notes |
|---|---|---|---|
| **Render** | yes | yes (SQLite file survives on all web services; "persistent disk" add-on is paid, but the default instance disk persists while the service exists — verify) | Free web services **spin down** after 15 min idle and cold-start slowly; acceptable for the demo, NOT for a 24-hour clinic pilot. Cron-style schedulers on free tier only run while awake. |
| **Railway** | yes | yes (volumes; small free trial credit, then paid) | Trial credit may run out during judging. |
| **Fly.io** | yes | yes (volumes, free allowance varies) | Requires a credit card on file even for free allowances. |
| **VPS (e.g. DigitalOcean, Vultr)** | via Caddy/nginx | yes | ~USD 4–6/month; most reliable for the pilot. |

**Recommended:** demo on Render free tier (spin-down is fine — judges see the cold start once), pilot on a small VPS or Fly volume so the 24-hour clinic is never down.

## What you must do yourself (I cannot create accounts)

1. Create the host account (Render/Railway/Fly) — do NOT reuse important passwords.
2. Create **two** services from the same repo: `demo` and `pilot`.
3. Set env vars per service (list below) in the host dashboard.
4. For the pilot, set a strong `STAFF_PASSWORD` (generate one; store it in your password manager).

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

### Pilot instance

```
APP_URL=https://<your-pilot-url>
SESSION_SECRET=<long random string, unique to pilot>
STAFF_PASSWORD=<strong password, stored in your password manager>
DEMO_MODE=false
DEMO_STAFF_HINT=false
WHATSAPP_MODE=click
CLINIC_NAME="Klinik Anda 24 Jam Beranang"
CLINIC_PHONE=<real clinic WhatsApp number, digits only>
CLINIC_ADDRESS=<real address>
REMINDER_DAY_BEFORE_TIME=09:00
REMINDER_DAY_OF_HOURS_BEFORE=3
```

No `DATABASE_URL` needed if the host disk persists (Render/Fly/VPS). If you pick an ephemeral-disk host, add a free Postgres and set `DATABASE_URL` — the app switches adapters automatically.

## Deploy steps (Render example)

1. Push the repo to GitHub (see README/GitHub section).
2. Render dashboard → New → Web Service → connect the repo.
3. Name: `clinic-reminder-demo`. Runtime: Node. Build: `npm install`. Start: `npm start`.
4. Add all demo env vars above.
5. (Optional scheduled reset) Add a Cron Job service on the free tier running `node scripts/seed.js --reset --force` every 6 hours.
6. Deploy, then open `https://<url>/health` — expect `{"ok":true,...}`.
7. Repeat for the pilot with pilot env vars; on the pilot also run `npm start` with an empty database (do NOT run the seed script).

## Post-deploy verification checklist

- [ ] `GET /health` returns ok
- [ ] `/book` loads, form builds a wa.me link on submit (no data stored)
- [ ] Staff login works with the instance's password
- [ ] Confirm an appointment → appears on dashboard
- [ ] Demo: fast-forward button fires reminders into the outbox
- [ ] Demo: simulated reply "2" flips status to RESCHEDULE_REQUESTED

## Where the cron runs

The scheduler runs **inside the web process** (`node-cron`). On hosts that spin down idle instances (Render free tier), reminders fire only while the instance is awake. For the pilot this matters: use a VPS or a paid/persistent instance so the 24-hour clinic's reminders always fire.
