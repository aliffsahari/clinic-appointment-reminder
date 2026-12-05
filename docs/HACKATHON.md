# Hackathon submission checklist

ILMUcode "Jom Bina" — submissions due **8 Dec 2026, 12:00 noon (MYT)**. Target: done by night of **7 Dec**.

| # | Item | Status | Where |
|---|---|---|---|
| 1 | Live link to working product | ✅ BUILT — paste in submission form: **https://clinic-appointment-reminder-acfb.onrender.com** | Render (demo instance, dryrun + fake data, auto-reseeds) |
| 2 | GitHub repo with commits between 1–7 Dec 2026 | ✅ DONE — verify `git log --format='%h %ad %s'` before submitting | github.com/aliffsahari/clinic-appointment-reminder |
| 3 | 2-minute demo video | ⬜ TO DO — follow docs/DEMO_SCRIPT.md, record, upload (YouTube unlisted/Drive), paste link: ______ | — |
| 4 | One line who it's for + proof they used it | ⬜ TO DO — README top line done; evidence in docs/PROOF.md must be filled by 7 Dec | README + docs/PROOF.md |

## The one-liner (for the submission form)

**Who it's for:** front-desk staff at Klinik Anda 24 Jam Beranang, a 24-hour clinic in Beranang, Selangor.

**What it does:** patients book through a WhatsApp-linked form; staff confirm in under 15 seconds; the system stores confirmed appointments and sends day-before and day-of reminders over WhatsApp (staff taps) and email (automatic) — only to patients who opted in.

## Final pre-submission run (7 Dec)

- [ ] `npm test` — all passing (52 tests)
- [ ] `git log` dates all within 1–7 Dec 2026
- [ ] Live demo URL loads; full click path works on it (health → book → login → confirm → fast-forward → outbox)
- [ ] Demo shows only fake data (Pesakit Contoh N)
- [ ] README screenshots added (booking page, confirm, dashboard calendar, outbox)
- [ ] PROOF.md evidence filled (real, not fabricated — screenshot of dashboard + reminder received on a real phone/inbox)
- [ ] Video recorded and linked in the submission form
- [ ] No risky changes after the video is recorded

## Instance status (as of 5 Dec 2026)

| Instance | URL | Purpose | Mode |
|---|---|---|---|
| Demo | https://clinic-appointment-reminder-acfb.onrender.com | Judges; fake data; dryrun; auto-reseeds | dryrun |
| Pilot | *(private — not published)* | Real clinic use by brother | click + Brevo email + Neon Postgres persistence |
