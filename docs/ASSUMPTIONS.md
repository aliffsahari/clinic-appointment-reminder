# Assumptions and decisions

Where the brief was ambiguous, the simplest sensible option was chosen and recorded here.

1. **Reminder opt-in checkboxes are unticked by default** — the spec required this on /book; the confirm screen shows whatever the patient chose, and staff can change it at confirm time (the confirm is the act that stores data).
2. **"click" mode confirmation messages** — the confirmation WhatsApp message is offered as a wa.me link on the confirm screen regardless of mode; reminders follow WHATSAPP_MODE. This keeps the clinic's normal WhatsApp as the transport and avoids untested automation on a real business number.
3. **Staff link inside the patient's WhatsApp message** — the booking message includes a staff reference link so staff can tap it and the confirm form autofills. The link's `#data`/token payload never reaches the server (fragment) and the page requires staff login; privacy principle intact. Revised from the earlier decision to omit it once real clinic use showed staff needed the prefill.
4. **Overlap window is 30 minutes** — no service durations were known; a flat 30-minute guard warns on double-booking without pretending to be a scheduler.
5. **Malay-first UI** — BM is the default language everywhere; the login page has an English link; full i18n toggle is roadmap, not P0.
6. **Reply matching** — simulated replies match a patient's phone to their **next future CONFIRMED/RESCHEDULE_REQUESTED appointment**. Real inbound matching needs the Cloud API webhook (P2).
7. **Consent on walk-ins** — the confirm form pre-ticks the consent checkbox for manual entry (staff hear verbal consent at the desk); staff untick if not given. The timestamp is stored.
8. **Session length 8 hours** — one working day; balances speed at the front desk with security.
9. **No prices anywhere** — the services list has placeholders; the brief forbade inventing prices and the clinic must fill config/services.json.
10. **better-sqlite3 prebuild** — Windows install uses prebuilt binaries; if a future deploy image lacks them, node-gyp build requires VS Build Tools, or switch to Postgres via DATABASE_URL.
11. **Cloud API (P2) included but quarantined** — implemented and unit-tested with mocked HTTP only, clearly marked untested against the live API, per the brief's honesty requirement.
12. **Patient email is optional and separate from WhatsApp consent** — booking form marks it "pilihan"; the WhatsApp consent checkbox covers WhatsApp contact, and providing an email implies consent for email reminders to that address. Opt-out (BERHENTI/STOP) stops WhatsApp reminders; email recipients can reply STOP to the clinic account.
13. **Email via Brevo HTTP API preferred over SMTP** — Render's free tier network-blocks ALL outbound SMTP (verified: connection timeouts on 25/465/587). Brevo's HTTPS API works from any host. SMTP remains available for local/VPS/paid hosts. Gmail sending requires the From address verified as a Brevo sender.
14. **Scheduler default 15 minutes (SCHEDULER_MINUTES)** — a 5-min cron would keep Neon's free Postgres permanently awake; reminders are due-time based and idempotent, so cadence only delays a reminder within one interval.
15. **Demo auto-reseeds only when empty** — ephemeral host + empty DB + DEMO_MODE=true triggers seeding on boot; explicit --reset empties tables first. Pilot (DEMO_MODE=false) never seeds.
16. **pg Date/boolean normalisation at the DB boundary** — the pg driver returns timestamptz as Date objects; the Postgres adapter converts rows to ISO strings/0-1 so all consumers see one shape on both adapters.
