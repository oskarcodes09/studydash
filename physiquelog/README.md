# Physique Log: installable app with iPhone ↔ Mac sync

This is your original Physique Log with:
- **Install on iPhone/Mac** (home-screen app, full screen, works offline at the gym)
- **Sync between devices** through a hidden app folder in your own Google Drive: all records **plus original photos**
- **Phone layout fixes**: sticky scrollable menu, inputs that don't zoom, a two-column form that fits the screen
- **Unique record IDs**, so a set logged on your iPhone and one logged on your Mac never overwrite each other

Your existing features (dashboard, daily tracking, meals, training, progression, photos, reports, Excel export, ZIP backup, backup folder) are unchanged.

## Layout (v4 redesign)
Four tabs at the bottom: **Today · Training · Progress · Profile**, plus a **+** button (top right) that logs anything from any screen.
- **Today**: one-tap logging for weight, workout, steps, cardio, check-in and photos; rings for steps today and training sessions and cardio this week; bodyweight trend, this week, last session, latest photos. "More insights" expands for detail.
- **Training**: *Log* (repeat a previous session with weights pre-filled, kg/reps/RIR per set, previous set shown on every row), *Progression*, *Exercises*.
- **No nutrition tracking** (calories are tracked in MyFitnessPal). Nutrition records from earlier versions are kept in storage, backups and the Excel export, but are not shown.
- **Progress**: *Overview* charts (tap or drag to read exact values), *Weeks* (pick any two weeks to compare), *Months*, *Photos* (side-by-side, slider, flip).
- **Profile**: targets, Google Drive sync, backup & restore, Excel/CSV export, all records, demo data. The full daily form is under *Daily check-in*.

Targets are stored per device (they are not part of sync or backups). All data, sync, photo storage and calculations are unchanged from v3; old links like `#dashboard` or `#database` still open the right screen.

## 1. Put it online (GitHub, same account as StudyDash)
1. github.com → **+ → New repository** → name `physiquelog` → **Public** → Create.
2. **uploading an existing file** → drag in *everything inside* this folder (`index.html`, `config.js`, `sw.js`, `manifest.webmanifest`, `icons` folder, `README.md`) → **Commit changes**.
3. **Settings → Pages → Branch: main, / (root) → Save**. After 1–2 min the app is at `https://YOURNAME.github.io/physiquelog/`.

`config.js` already works if you paste the **same Client ID as StudyDash**.

## 2. Google Cloud (one small addition)
Credentials → your OAuth client → **Authorized redirect URIs → Add URI**: `https://YOURNAME.github.io/physiquelog/` → Save.
The JavaScript origin (`https://YOURNAME.github.io`) is already there from StudyDash. The Drive API is already enabled.

## 3. Move your data over (do this first, on the Mac)
1. Open your **old** Physique Log (the file in Chrome) → Historical Database → *Data management & backup* → **Download full backup (.zip, includes original photos)**.
2. Open the **new** address → same tab → **Restore from backup file…** → pick that ZIP.
3. Check that your data is there. Keep the old file and backup until you're happy.

## 4. Turn on sync
New app → Historical Database → *Data management & backup* → **Connect Google Drive**. (Or tap the ☁︎ status in the menu.)

## 5. Install
- **iPhone:** open the address in **Safari** → Share → **Add to Home Screen**. Open it → connect Google Drive → your data and photos download.
  If sign-in doesn't return to the app: Sign-in method → **Redirect**, then connect again.
- **Mac:** Safari → File → **Add to Dock**, or Chrome → install icon in the address bar.

## How sync behaves
- Runs after every change (~1.5 s), when the app opens or comes back to the foreground, and every 30 s while open.
- Each record keeps its newest edit. Deletions sync too, so nothing comes back after you delete it.
- Photos upload once each, at full original quality, and download on the other device.
- Offline: everything saves on the device and syncs when you're back online.
- Google sessions last about an hour. After that a **Reconnect** banner appears (one tap); your data is safe meanwhile.
- The old *backup folder* option still works on Mac Chrome/Edge as an extra copy. ZIP backups still work everywhere.

## Updating later
Edit files → bump `VERSION` in `sw.js` (e.g. `physiquelog-v2`) → upload → the next app launch picks it up.
