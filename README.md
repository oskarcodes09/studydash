# Orbit — Tasks + Gym in one app

Orbit is one personal app with two sections:

- **Tasks** (`/`): calendar, tasks, habits & goals, inbox, analytics.
- **Gym** (`/physiquelog/`, shown inside Orbit as the Gym section): workouts, bodyweight trend, sleep/Garmin score, cardio, photos.

Structure: **Welcome / sign-in → Home dashboard → Tasks or Gym**, with a shared Profile.
Bottom navigation: Home · Tasks · Gym · Profile. Each section has its own tabs right under the header.

How the two parts work together
- One Google sign-in (browser token flow, public Client ID, no secret). The Gym section uses the shell's token
  (`window.OrbitShell`), so there is no second login. Physique Log still works on its own at `/physiquelog/`.
- Data is unchanged and stays separate: Tasks in `localStorage` + `studydash-data.json`, Gym in IndexedDB +
  `physiquelog-data.json`, both in the same private Drive app folder. Nothing is migrated or rewritten.
- The Gym section writes a small same-origin summary (`pl:summary`) that the Home dashboard reads.

# StudyDash

A personal study dashboard PWA: Google Calendar study blocks become tasks, plus your exams, subjects, tracked study time and analytics. It installs on iPhone and Mac and syncs between them.

## How it works (architecture)

| Concern | Solution |
|---|---|
| App | Static single-page PWA (`index.html` + `app.js` + `core.js` + `styles.css`). No build step. |
| Storage | **Local-first.** Everything is saved on the device, so it works offline and opens instantly. |
| Device sync | A hidden `appDataFolder` file in **your own Google Drive** (`drive.appdata` scope: the app can only see its own file, never your other Drive files). Each item merges with "newest edit wins", plus deletion markers. If two devices sync at the same moment, the next sync repairs it. |
| Google sign-in | Google Identity Services browser token flow. It uses only a **public Client ID**. There is **no client secret anywhere**, so there is nothing to leak in the frontend. |
| Calendar | Read-only (`calendar.readonly`). Write access (`calendar.events`) is requested only if you turn on "Mark done in Google Calendar", and it is used only when you tap that button on a specific event. |
| Duplicates | Each calendar block is keyed by `calendarId + Google event ID`, so re-syncing can't create copies. Recurring events are expanded into instances, and each instance has its own ID. |
| Edits/deletions | Edited events update in place. Deleted or cancelled events are marked *removed*, never hard-deleted: completed ones stay in your history (labelled "removed from calendar"), incomplete ones are hidden. Completion status, notes and subject overrides are stored separately from the event (`eventMeta`). |
| Planned vs actual | **Planned** = study blocks in your calendar. **Actual** = only sessions you log or time. When you tick a past calendar block, the app asks whether you studied the planned time, a different amount, or don't want to log time. Each actual session is stored once, so nothing is counted twice. |

### Study block detection
An event counts as a study block if any of these is true (checked in order):
1. You marked it manually ("Mark as study" / "Not a study session" always wins).
2. Its calendar is set to "Treat every event in this calendar as study". The most reliable option is a dedicated "Study" calendar in Google Calendar.
3. Its title or description contains a keyword as a whole word. Defaults: `study, studie, studeren, leren, lernen, revision, huiswerk, homework, #study`. You can edit them in Settings.
4. Its title matches one of your subject names or aliases. For example, the subject "Mathematics" with aliases "Wiskunde, Math" matches an event called "Wiskunde".

All-day events are never auto-detected. Subjects are assigned by matching name or alias, and you can override this per event.

---

## 1. Google Cloud setup (one time, ~10 min)

1. Open <https://console.cloud.google.com/> → **New project** (e.g. "StudyDash").
2. **APIs & Services → Library**: enable **Google Calendar API** and **Google Drive API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience):
   - User type **External**, app name "StudyDash", your email as support and developer contact.
   - **Audience → Test users → add your own Google account.** Keep the app in *Testing* mode. That's fine for personal use.
   - **Data access → Add scopes**: `.../auth/calendar.readonly`, `.../auth/drive.appdata` and, optionally, `.../auth/calendar.events`.
4. **Credentials → Create credentials → OAuth client ID → Web application**:
   - **Authorized JavaScript origins**: your site origin, e.g. `https://yourname.github.io` (no path, no trailing slash).
   - **Authorized redirect URIs**: the full app URL, e.g. `https://yourname.github.io/studydash/` (only needed for "Redirect" sign-in mode).
   - For local testing, also add `http://localhost:8000` to both lists.
5. Copy the **Client ID** (`…apps.googleusercontent.com`) into `config.js`:
   ```js
   window.STUDYDASH_CONFIG = { googleClientId: '1234-abc.apps.googleusercontent.com' };
   ```
   The Client ID is public by design. Do **not** create or paste a client secret: the app doesn't use one.

When you first sign in, Google shows "Google hasn't verified this app". That's expected for a personal app in Testing mode: tap **Continue**.

## 2. Deploy over HTTPS (free)

PWAs and Google sign-in require HTTPS. Pick one option:

**GitHub Pages**
1. Create a repo (e.g. `studydash`) and upload all files in this folder (keep the `icons/` folder).
2. Repo **Settings → Pages → Deploy from branch → main / root**.
3. Your app is at `https://<username>.github.io/studydash/`. Use `https://<username>.github.io` as the JavaScript origin in step 1.4.

**Netlify (drag & drop)**
1. Go to <https://app.netlify.com/drop> and drag this folder in.
2. You get `https://<random>.netlify.app` (renameable). Add it as the origin and redirect URI.

**Updating later:** edit the files, bump `VERSION` in `sw.js` (e.g. `studydash-v2`) and redeploy. The app loads updates network-first, so the next launch picks them up.

**Local test:** `python3 -m http.server 8000` in this folder, then open <http://localhost:8000>.

## 3. Install on iPhone
1. Open the HTTPS URL in **Safari** (iOS only supports installing PWAs from Safari).
2. Tap **Share → Add to Home Screen → Add**.
3. Open StudyDash from the home screen. It runs full-screen with its own icon.
4. Tap **Connect Google** and approve.
   - If the sign-in popup doesn't come back to the app, go to **Settings (gear) → Sign-in method → Redirect**, save, and connect again.

## 4. Install on Mac
- **Safari (macOS Sonoma or later):** open the URL → **File → Add to Dock**.
- **Chrome/Edge:** open the URL → install icon in the address bar (or ⋮ → Cast, save and share → Install page as app).
- Connect Google with the **same account** as on your iPhone. Data merges automatically.

## 5. Daily use
- Plan study blocks in Google Calendar as usual. They appear under Calendar, Tasks and Dashboard.
- Tick a block when you're done and confirm how much you actually studied. Or use the **timer** / **Log session**.
- Set a **weekly target** in Settings. Add **subjects** with aliases that match how you name your events.
- **Sync** runs when the app opens or comes back to the foreground, after every change (after ~1.5 s), every 30 s while open (other devices' changes), and every 10 min for the calendar. "Sync calendar now" forces it.

## Limits worth knowing
- **Google access tokens last ~1 hour**, and a no-server app can't silently refresh them on iOS. When a token expires, the app keeps working offline and shows **Reconnect**. One tap usually completes without re-entering your password. Removing that tap would need a small backend holding a refresh token (with a client secret on the server). See "Possible upgrade" below.
- The calendar window synced is **120 days back to 180 days ahead**.
- iOS keeps home-screen app storage separately from Safari tabs. The Drive copy is your durable backup; you can also use **Settings → Export backup (JSON)** and **Export sessions (CSV)**.
- "Mark done in Google Calendar" prefixes the event title with `✓ `. The event is still detected because its keywords and subject name stay in the title.

## Possible upgrade: no hourly reconnect
Add a serverless function (Netlify/Cloudflare) that uses the authorization-code flow and keeps the client secret and refresh token server-side, with the refresh token in an encrypted httpOnly cookie. Then add an `/api/token` endpoint that the app calls instead of the popup. The rest of the app doesn't change.

## Files
```
index.html            app shell
styles.css            design
core.js               pure logic: merge, calendar reconcile, detection, stats (unit-tested)
app.js                UI, Google auth, Calendar import, Drive sync
config.js             your public OAuth Client ID
sw.js                 service worker (offline)
manifest.webmanifest  PWA manifest
icons/                app icons
tests/core.test.js    run: node --test tests/core.test.js
```
