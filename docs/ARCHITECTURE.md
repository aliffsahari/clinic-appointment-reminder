# Architecture

## Overview

One Node.js process serves everything: public booking page, staff UI, JSON API, and the cron-driven reminder engine. Data lives in SQLite locally, or Postgres on hosts without a persistent disk — both behind the same small interface (`src/db.js`).

## Why this stack

- **Node 20 + Express**: single dependency tree, trivial to deploy on any host with Node, no build step for the front end (plain HTML/CSS/JS).
- **SQLite (better-sqlite3) locally**: zero-config, single file, WAL mode; perfectly adequate for a clinic's appointment volume (tens of rows/day).
- **Postgres via `DATABASE_URL`** (optional): many free hosting tiers have ephemeral disks; a managed Postgres keeps data across restarts. The `pg` adapter implements the identical interface, so switching is one env var.
- **node-cron**: in-process scheduler, every 5 minutes. Good enough for minute-level reminders; no external queue needed at this scale.
- **No front-end framework**: the UI is 5 small pages; vanilla JS keeps the attack surface and bundle size near zero and works fine on staff phones.

## Module map

| Module | Responsibility |
|---|---|
| `src/server.js` | Express app: routes, auth, CSRF, helmet, rate limiting |
| `src/db.js` | Storage interface; SQLite + Postgres adapters; schema |
| `src/phone.js` | Malaysian phone normalisation to E.164 + masking |
| `src/timeutil.js` | MYT (UTC+8) conversion; day-before/day-of due calculations |
| `src/templates.js` | Message template rendering (whitelist) + reply parsing |
| `src/reminders.js` | Pure due-reminder computation + idempotent runPass + cron wiring |
| `src/whatsapp.js` | Sender interface: dryrun / click / cloudapi |
| `config/*.json` | Services list and message templates (BM/EN) — placeholders for the clinic to fill |

## Core invariants

1. **Nothing saved before CONFIRM.** `/book` is fully client-side; the staff confirm link travels in the URL fragment (`#data=…`) which browsers never send to servers. Only `/api/confirm` (staff-authenticated) writes patient rows.
2. **Idempotent reminders.** `day_before_sent_at` / `day_of_sent_at` flags are set in the same pass that sends; re-checks happen immediately before marking. Edits to date/time clear the flags; cancellation stops sending.
3. **Overdue safety.** A reminder is only sent if the appointment start is still in the future at send time (survives downtime without late spam).
4. **Privacy by schema.** No columns exist for diagnosis, symptoms, IC, or address; templates accept a whitelist of placeholders so medical data cannot leak into messages even by accident.

## Timezone strategy

All timestamps are stored as UTC ISO-8601. All *display and scheduling* arithmetic happens in Asia/Kuala_Lumpur via `src/timeutil.js` (fixed UTC+8, no DST in Malaysia). Day boundaries ("previous day at 09:00 MYT") are computed by converting the appointment's MYT calendar date, subtracting one day on the MYT calendar, then converting back — correct across month and year edges (unit-tested).

## Deployment shapes

- **Demo instance**: `DEMO_MODE=true`, `WHATSAPP_MODE=dryrun`, seeded fake data, fast-forward button for judges, scheduled reset.
- **Pilot instance**: empty DB, `WHATSAPP_MODE=click`, strong `STAFF_PASSWORD`, private URL.
- Both run the same image/code; they differ only in env vars. See docs/DEPLOY.md.
