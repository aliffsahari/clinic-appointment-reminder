# Clinic Appointment Reminder

**Who it's for:** front-desk staff at Klinik Anda 24 Jam Beranang (a 24-hour clinic in Beranang, Selangor), so they can store confirmed appointments in seconds and send WhatsApp reminders to patients who opted in.

## The problem

The clinic hands out paper appointment cards. Their existing clinic system is rarely used (staff find it slow) and only notifies patients by email, so patients without email get nothing. Patients book via a simple website form that opens WhatsApp with a prefilled message; staff reply to confirm the time. Nothing records the confirmed appointment, so no reminders can be sent.

## The solution

A fast staff tool with three parts:

1. **Public booking page** (`/book`) — patients fill the form; it opens WhatsApp with a prefilled request. **Nothing is stored server-side.** Patient data is saved only after staff press CONFIRM.
2. **Staff confirm screen** (`/staff/confirm`) — prefilled from the booking request, few taps, sensible defaults. Target: confirm an appointment in under 15 seconds. Also handles walk-ins and follow-ups.
3. **Reminder engine** — day-before and day-of WhatsApp reminders, only to patients who opted in, with idempotent sending (no doubles).

## Architecture

```mermaid
flowchart LR
    P[Patient phone] -->|wa.me prefilled msg| W[WhatsApp]
    P -->|/book form, client-side only| B[Booking page]
    B -->|staff link #data=...| S[Staff confirm screen]
    S -->|CONFIRM saves| DB[(SQLite / Postgres)]
    W -->|patient request text| ST[Staff reads in WhatsApp]
    ST --> S
    C[node-cron every 5 min] -->|due reminders| DB
    C --> SEND[Sender: dryrun / click / cloudapi]
    SEND --> OUT[Outbox log]
    SEND -.->|cloudapi only, P2| API[Meta WhatsApp Cloud API]
    SEND -->|click mode| STAFFUI[Staff taps wa.me link]
```

## Features

- Public booking page (Bahasa Malaysia default, no server-side storage)
- Staff login (session cookie, hashed password check, rate-limited, CSRF-protected)
- Confirm appointment screen (prefilled from booking, walk-in support, overlap warning)
- Dashboard: Today / Tomorrow / Upcoming / Past tabs, statuses (CONFIRMED, RESCHEDULE_REQUESTED, CANCELLED, ARRIVED, DONE, NO_SHOW), search, CSV export
- Reminder engine: node-cron every 5 minutes; day-before at 09:00 MYT (configurable), day-of N hours before (default 3, configurable — the clinic is open 24 hours)
- Message templates in Malay and English (`config/messages.json`), previewable
- Reply handling: 1 confirm, 2 reschedule, 3 cancel, UBAH, BATAL, BERHENTI/STOP opt-out; simulated incoming-message form in demo mode
- Demo mode: fake seed data, dryrun sending, fast-forward control, scheduled data reset
- Message outbox page logging every attempt
- Privacy: consent stored with timestamp, immediate opt-out, masked phone numbers, no diagnosis/symptom/IC fields anywhere in the data model

## 5-minute setup

```bash
git clone https://github.com/aliffsahari/clinic-appointment-reminder.git
cd clinic-appointment-reminder
npm install
cp .env.example .env          # then edit: SESSION_SECRET, STAFF_PASSWORD, CLINIC_PHONE
node scripts/seed.js          # optional demo data
npm start                     # http://localhost:3000
```

Test: `npm test` (45 tests: unit + integration).

## Data persistence

Locally the app stores data in **SQLite** (`data/clinic.db`) — zero config. On
hosts with ephemeral filesystems (e.g. Render's free tier, where every deploy
wipes the disk), set **`DATABASE_URL`** to a Postgres connection string and the
app switches to Postgres automatically — same interface, no code changes.
Tables are created on startup if they don't exist, and the demo instance
re-seeds its fake data on boot when the database is empty. **Never commit the
connection string** — it lives in environment variables only.

## Configuration

| Variable | Required | Meaning |
|---|---|---|
| `PORT` | no (3000) | Listen port |
| `APP_URL` | yes in prod | Public base URL, used in links |
| `SESSION_SECRET` | **yes** | Long random string; cookie signing |
| `STAFF_PASSWORD` | **yes (pilot)** | Staff login password |
| `CLINIC_NAME` | no | Displayed in messages |
| `CLINIC_PHONE` | **yes** | Clinic WhatsApp number, digits only, e.g. `60121234567` |
| `CLINIC_ADDRESS` | no | Used in reminders |
| `REMINDER_DAY_BEFORE_TIME` | no (09:00) | MYT clock time for day-before reminder |
| `REMINDER_DAY_OF_HOURS_BEFORE` | no (3) | Hours before appointment for day-of reminder |
| `WHATSAPP_MODE` | no (dryrun) | `dryrun` / `click` / `cloudapi` |
| `DEMO_MODE` | no (false) | Enables demo strip, fast-forward, relaxed reset |
| `DEMO_STAFF_HINT` | no (false) | Shows demo password on login page (demo instance only) |
| `DATABASE_URL` | no | Postgres connection string — persistent storage on ephemeral hosts |
| `BREVO_API_KEY` | no | Email via Brevo HTTP API (works where SMTP is blocked, e.g. Render free) |
| `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM` | no | SMTP email (local/VPS/paid hosts; port 465) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `META_APP_SECRET` | cloudapi only | Meta Cloud API credentials |

## WhatsApp modes — what is and is not tested (honesty section)

- **dryrun** — the exact message is written to the outbox and logs. **Fully tested**, used by the demo instance and the test suite. No real WhatsApp messages are ever sent in this mode.
- **click** (planned default for the real clinic) — reminders appear in a staff list; each has a wa.me button that opens WhatsApp with the text prefilled and marks it sent when pressed. This uses the clinic's existing WhatsApp; no API, no template approval. The wa.me link building is unit-tested; the end-to-end human flow will be verified in the pilot.
- **cloudapi** (stretch) — Meta WhatsApp Cloud API sender and webhook signature verification, unit-tested **with mocked HTTP only**. It has **never been run against the live Meta API** and no Meta templates have been submitted for approval. Do not rely on it without your own testing.

## Privacy notes (Malaysian PDPA context)

- Collect the minimum: name, phone, service, preferred time. The data model has **no** fields for diagnosis, symptoms, IC, or address.
- Consent is stored with a timestamp; opt-out (BERHENTI/STOP) is honoured immediately.
- Phone numbers are masked in all staff lists and logs.
- Messages contain only: name, clinic name, service, date, time, address — never medical details.

### Before using with real patients

1. **PDPA obligations**: you are the data controller. Provide a privacy notice to patients, keep consent records (built in), and honour access/correction requests.
2. **Hosting location**: choose where patient data is stored ( Malaysia or a jurisdiction you have assessed). Document your choice.
3. **Access control**: use a strong unique `STAFF_PASSWORD`; only front-desk staff should have it.
4. **Backups**: schedule database backups (the SQLite file, or your Postgres provider's tooling).
5. **Retention**: decide how long to keep patient rows (e.g. 90 days) and delete older ones periodically.
6. **Paper fallback**: keep giving paper cards during the pilot; this tool supplements, not replaces, the clinic's records.

## Limitations

- Reply handling is simulated in demo mode; real inbound WhatsApp requires the Cloud API webhook (P2) or staff reading replies in the normal WhatsApp app.
- The Cloud API adapter has never touched the live API (see honesty section above).
- Single staff password, no per-user accounts yet.
- No automated database backups built in.
- Appointment slots are a simple 30-minute overlap check, not a full scheduling engine.

## Roadmap

- P2: Cloud API webhook for real inbound replies + AI reply-drafting helper (ILMU model) — only if core stays stable
- Per-staff accounts and audit trail
- Multiple services with durations
- Bahasa Malaysia/English toggle on the booking page (server renders BM today)

## How this was built with ILMUcode

Built during the ILMUcode "Jom Bina" hackathon (1–8 Dec 2026) with ILMUcode, an AI coding agent, working from a written spec. The agent scaffolded the Express + SQLite app, implemented the timezone-safe reminder engine, wrote the 35-test suite (node:test), and iterated when tests caught real mismatches (a missing outbox API route, session-cookie handling in integration tests). All decisions about scope, product behaviour, and privacy rules were specified by the repo owner; the agent proposed the simplest option where the spec was ambiguous (documented in docs/ASSUMPTIONS.md). Every commit in this repo was made between 1 and 7 Dec 2026.

## License

MIT — see LICENSE.
