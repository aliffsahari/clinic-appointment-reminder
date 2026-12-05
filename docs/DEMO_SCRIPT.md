# 2-minute demo script

Total 120 seconds. Record at 1080p, browser zoom 125%, phone screenshots mirrored.
Demo instance URL: `https://clinic-appointment-reminder-acfb.onrender.com`
(seeded fake data, dryrun mode — nothing real is sent; say so in the narration, it's a feature).

Login (demo): password is shown on the login page (`demo-klinik-2026`).

## Shot list

### 0:00–0:10 — The problem (10s)
- Show a paper appointment card photo (or the old booking flow: patient messages the clinic on WhatsApp, staff reply "ok see you tomorrow", nothing recorded).
- Voiceover: "Klinik ini guna kad kertas dan tiada sistem peringatan. Pesakit lupa." (This clinic uses paper cards and has no reminder system. Patients forget.)

### 0:10–0:35 — Patient books via WhatsApp (25s)
- Open `https://clinic-appointment-reminder-acfb.onrender.com/book` on a phone (or browser dev-tools mobile view).
- Point out: only Pagi/Petang/Malam windows, no medical-detail note field, reminders UNTICKED by default, required consent checkbox.
- Fill: name "Pesakit Contoh 7", phone `011-2345 6789`, service "Vaksinasi", tomorrow's date, "Pagi", tick both reminders + consent.
- Press submit → WhatsApp opens with the fully prefilled message.
- Emphasise: "Maklumat TIDAK disimpan di server — hanya mesej WhatsApp." (Details are NOT stored server-side — only a WhatsApp message.)

### 0:35–1:00 — Staff confirms in seconds (25s)
- Desktop: log in at `/staff/login` (password on page in demo mode).
- Open the staff confirm link: either tap the reference link from WhatsApp Web or open `/staff/confirm` — **the form prefills automatically from the booking** (name, phone, service, date, reminder choices).
- Only action: set the exact time → **Sahkan**.
- Show the "Disahkan ✓" screen with the confirmation WhatsApp link — one tap opens the ready-written confirmation to the patient.
- Voiceover: "Kurang 15 saat." (Under 15 seconds.)

### 1:00–1:15 — Dashboard (15s)
- Open `/staff`: show the **month calendar** (appointment pill on the right day), then Today/Esok tabs, statuses (CONFIRMED pill), masked phone numbers.

### 1:15–1:40 — Reminders fire (25s)
- In the demo strip: press **"+2 jam"** then **"+24 jam"** (simulated time advance — the honest demo-mode feature).
- Show the dashboard section **"Peringatan perlu dihantar"**: day-before and day-of reminders appear with **Buka WhatsApp** buttons.
- Open **Peti mesej keluar**: exact message texts logged, plus any email rows.
- Voiceover: "Peringatan dihantar sehari sebelum dan hari temujanji — hanya kepada pesakit yang setuju. Tiada hantar berganda." (Reminders go the day before and on the day — only to consenting patients. Never sent twice.)

### 1:40–1:50 — Patient self-service (10s)
- Show the confirmation message's two links: **UBAH** and **BATAL** — tap UBAH (on desktop) → the patient change page opens with the appointment details, pick a new date/time → submit.
- Back on staff: **Tukar temujanji** page shows "Pesakit minta tukar ke …" with **Sahkan masa baharu** — press it, status flips back to CONFIRMED at the new time.

### 1:50–2:00 — Real use + close (10s)
- Photo/screenshot from PROOF.md: the clinic's dashboard with real appointments / reminder received on a real phone.
- Voiceover: "Dibina untuk Klinik Anda 24 Jam Beranang — dan sedang digunakan." (Built for Klinik Anda 24 Jam Beranang — and in use.)

## Exact click path

1. `/book` → fill form → submit → WhatsApp opens → (show) 
2. `/staff/login` → demo password → `/staff/confirm` → prefill from booking → set time → Sahkan
3. `/staff` → calendar + tabs
4. Demo strip → "+2 jam" / "+24 jam" → "Peringatan perlu dihantar" section
5. "Peti mesej keluar" → dryrun rows
6. UBAH link from confirmation → patient change page → submit → staff "Tukar temujanji" → Sahkan masa baharu

## Before recording: demo reset

The demo instance auto-reseeds fake data on every deploy. To reset between takes, either:
- Render dashboard → clinic-appointment-reminder-acfb → Manual Deploy → "Clear build cache & deploy", or
- locally against the demo DB: `node scripts/seed.js --reset --force`

## What NOT to show

- Real patient data (demo contains only "Pesakit Contoh N" on +60 12-000 00xx numbers)
- The pilot instance URL or the pilot staff password
- Any real WhatsApp/email send (demo is dryrun — say so out loud, it's a privacy feature)

## What to say about email

Email reminders are real and automatic (sent via Brevo when configured). **On the pilot** they go to real patients; **on the demo** they also send for real, but with a transparent cap (20/hour, shown live on the dashboard: "Emel demo: X/20 sejam digunakan") so quota abuse can't happen. Mention it once — it demonstrates thoughtful engineering, not a limitation.
