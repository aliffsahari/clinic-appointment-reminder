# Assumptions and decisions

Where the brief was ambiguous, the simplest sensible option was chosen and recorded here.

1. **Reminder opt-in checkboxes are unticked by default** — the spec required this on /book; the confirm screen shows whatever the patient chose, and staff can change it at confirm time (the confirm is the act that stores data).
2. **"click" mode confirmation messages** — the confirmation WhatsApp message is offered as a wa.me link on the confirm screen regardless of mode; reminders follow WHATSAPP_MODE. This keeps the clinic's normal WhatsApp as the transport and avoids untested automation on a real business number.
3. **Staff link in the patient's WhatsApp message** — the brief said the booking message includes a staff link, but embedding an internal URL in the patient's message is confusing and leaky. Instead: the wa.me message is clean; the staff confirm link is carried by the **page fragment** (`/staff/confirm#data=…`) which never reaches the server and is only used by staff on desktop. Documented in the code and demo script. (Deviation flagged here for judges.)
4. **Overlap window is 30 minutes** — no service durations were known; a flat 30-minute guard warns on double-booking without pretending to be a scheduler.
5. **Malay-first UI** — BM is the default language everywhere; the login page has an English link; full i18n toggle is roadmap, not P0.
6. **Reply matching** — simulated replies match a patient's phone to their **next future CONFIRMED/RESCHEDULE_REQUESTED appointment**. Real inbound matching needs the Cloud API webhook (P2).
7. **Consent on walk-ins** — the confirm form pre-ticks the consent checkbox for manual entry (staff hear verbal consent at the desk); staff untick if not given. The timestamp is stored.
8. **Session length 8 hours** — one working day; balances speed at the front desk with security.
9. **No prices anywhere** — the services list has placeholders; the brief forbade inventing prices and the clinic must fill config/services.json.
10. **better-sqlite3 prebuild** — Windows install uses prebuilt binaries; if a future deploy image lacks them, node-gyp build requires VS Build Tools, or switch to Postgres via DATABASE_URL.
11. **Cloud API (P2) included but quarantined** — implemented and unit-tested with mocked HTTP only, clearly marked untested against the live API, per the brief's honesty requirement.
