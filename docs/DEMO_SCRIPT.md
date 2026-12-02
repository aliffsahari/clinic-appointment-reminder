# 2-minute demo script

Total 120 seconds. Record at 1080p, browser zoom 125%, phone screenshots mirrored.
Demo instance URL: `<DEMO_URL>` (seeded fake data, dryrun mode).

## Shot list

### 0:00–0:10 — The problem (10s)
- Show the clinic's current flow: a photo of a paper appointment card (or a WhatsApp chat with a booking request).
- Voiceover: "Klinik ini guna kad kertas. Tiada peringatan. Pesakit lupa." ("This clinic uses paper cards. No reminders. Patients forget.")

### 0:10–0:35 — Patient books (25s)
- Open `<DEMO_URL>/book`.
- Fill: name "Pesakit Contoh 7", phone `011-2345 6789`, service "Vaksinasi", tomorrow's date, window "Pagi".
- Tick "Peringatan sehari sebelum" and consent. Press submit.
- WhatsApp opens with the prefilled message (show it, press send on the demo phone).

### 0:35–1:00 — Staff confirms (25s)
- Switch to desktop. Open the WhatsApp Web message; copy the staff link shown at the bottom of the request (or open `/staff/confirm` and paste the request details).
- The confirm form is prefilled. Set time to 10:15. Press **Sahkan**.
- Point out: appointment saved, confirmation message ready in one click. Voiceover: "Kurang 15 saat." ("Under 15 seconds.")

### 1:00–1:15 — Dashboard (15s)
- Open `/staff`. Today/Esok tabs, statuses, reminder state per row, search box.

### 1:15–1:40 — Reminder fires (25s)
- Press **Fast-forward 24 jam** in the demo strip.
- Open **Peti mesej keluar**: show the exact day-before and day-of messages that "fired" (dryrun: logged, not sent).
- Emphasise: only patients who ticked reminders and consented get them; sending is idempotent.

### 1:40–1:50 — Patient reply (10s)
- Open **Balasan pesakit**. Send simulated reply "2" from +6011-2345 6789.
- Refresh dashboard: status flips to RESCHEDULE_REQUESTED.

### 1:50–2:00 — Real use + close (10s)
- Photo/screenshot of the clinic owner using it (from PROOF.md evidence).
- Voiceover: "Dibina untuk Klinik Anda 24 Jam Beranang. Sedang digunakan." ("Built for Klinik Anda 24 Jam Beranang. In use.")

## Exact click path

1. `<DEMO_URL>/book` → fill form → Submit
2. WhatsApp send (phone)
3. Desktop: `/staff/login` → demo password (shown on page) → `/staff/confirm` → prefill/paste → set time → Sahkan
4. `/staff` → tabs/search
5. Demo strip → "Fast-forward 24 jam" → "Peti mesej keluar"
6. "Balasan pesakit" → phone `+601123456789` → text `2` → Proses
7. `/staff` → verify status

## Demo reset command

Run on the demo instance host (or locally against the demo DB) before recording and between judge sessions:

```bash
node scripts/seed.js --reset     # requires DEMO_MODE=true (or add --force)
npm start                        # restart if data was reset while running
```

Or via the running instance: Dashboard → Fast-forward does not reset; full reset is the seed command above. On Render, the optional Cron Job runs `node scripts/seed.js --reset --force` every 6 hours.

## What NOT to show

- Real patient data (demo contains only "Pesakit Contoh N" on +60 12-000 00xx numbers)
- The pilot instance URL or password
- Any real WhatsApp send (demo is dryrun; say so out loud — it is a feature)
