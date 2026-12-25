/* Orbit (formerly StudyDash) — UI, Google auth, Calendar import and Drive sync. */
(function () {
  'use strict';
  const C = window.Core;
  const CFG = window.STUDYDASH_CONFIG || {};
  const STORE_KEY = 'studydash:v1';
  const DIRTY_KEY = 'studydash:dirty';
  const TOKEN_KEY = 'studydash:token';
  const SYNCMETA_KEY = 'studydash:syncmeta';
  const H = 3600000;
  const SCOPE_BASE = ['https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/drive.appdata'];
  const SCOPE_WRITE = 'https://www.googleapis.com/auth/calendar.events';
  const DATA_FILE = 'studydash-data.json';
  const CAL_PAST_DAYS = 120, CAL_FUTURE_DAYS = 180;

  /* ================= State ================= */
  let state = load();
  const ui = {
    view: 'calm', space: 'calm', calMode: 'week', calDate: Date.now(), showAllEvents: false,
    taskWeek: C.startOfWeek(Date.now(), state.settings.weekStartsOn), taskFilter: 'all',
    statWeek: C.startOfWeek(Date.now(), state.settings.weekStartsOn), donutRange: 'week',
    syncing: false, syncError: '', lastSync: 0, showPastExams: false, hOpen: {}, inboxFilter: 'open'
  };

  function load() {
    try { return C.normalize(JSON.parse(localStorage.getItem(STORE_KEY))); } catch (e) { return C.emptyState(); }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { toast('Storage full — export a backup'); }
  }
  function markDirty() { localStorage.setItem(DIRTY_KEY, '1'); schedulePush(); }
  /** Apply a mutation, persist, re-render, queue sync. */
  function commit(fn, opts) {
    fn(state);
    save();
    markDirty();
    if (!opts || opts.render !== false) render();
  }
  const T = () => Date.now();
  function putRec(coll, rec) { rec.updatedAt = T(); state[coll][rec.id || rec.key] = rec; }
  function meta(key) { return Object.assign({}, state.eventMeta[key] || {}); }
  function setMeta(key, patch) { state.eventMeta[key] = Object.assign(meta(key), patch, { updatedAt: T() }); }
  function setSettings(patch) { state.settings = Object.assign({}, state.settings, patch, { updatedAt: T() }); }

  /* ================= Helpers ================= */
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const fmtTime = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const fmtDate = (t, o) => new Date(t).toLocaleDateString(undefined, o || { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtH = ms => { const h = ms / H; return (h >= 10 ? h.toFixed(0) : h.toFixed(1)).replace(/\.0$/, '') + 'h'; };
  const fmtDur = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
  const toLocalInput = t => { if (!t) return ''; const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const toDateInput = t => { if (!t) return ''; const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const fromLocalInput = s => s ? new Date(s).getTime() : 0;
  const fromDateInput = s => s ? new Date(s + 'T00:00:00').getTime() : 0;
  const ws = t => C.startOfWeek(t, state.settings.weekStartsOn);
  const subj = id => (id && state.subjects[id] && !state.subjects[id].deleted) ? state.subjects[id] : null;
  const subjColor = id => (subj(id) || {}).color || '#6b7096';
  const subjName = id => (subj(id) || {}).name || 'Unassigned';
  const subjects = () => C.liveSubjects(state).sort((a, b) => a.name.localeCompare(b.name));
  const ICON = {
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    cal: '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M4 19.5V5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2Zm0 0A2 2 0 0 0 6 22h13v-4"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    exam: '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 3H8zM5 6h14v15H5z"/><path d="m9 13 2 2 4-4"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12-7.5z"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    sync: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.9-3M4 13a8 8 0 0 0 14.9 3M4 4v4h4M20 20v-4h-4"/></svg>'
  };
  function empty(icon, title, text) { return `<div class="empty">${ICON[icon] || ''}<b>${esc(title)}</b>${esc(text || '')}</div>`; }
  let toastTimer;
  function toast(msg, undo) {
    const el = $('#toast'); el.textContent = '';
    const sp = document.createElement('span'); sp.textContent = msg; el.appendChild(sp);
    if (undo) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo'; b.onclick = () => { el.classList.remove('show'); undo(); toast('Undone'); }; el.appendChild(b); }
    el.classList.add('show'); el.classList.toggle('has-undo', !!undo);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 6000 : 2600);
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ================= Google auth (browser token flow; no client secret) ================= */
  const Auth = {
    token: null, exp: 0, scopes: '',
    init() {
      try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY)); if (t && t.exp > T() + 60000) Object.assign(this, t); } catch (e) {}
      this.consumeRedirect();
    },
    configured() { return !!CFG.googleClientId; },
    valid() { return !!this.token && this.exp > T() + 60000; },
    everConnected() { return localStorage.getItem('studydash:connected') === '1'; },
    has(scope) { return (' ' + this.scopes + ' ').includes(' ' + scope + ' '); },
    store(token, expiresIn, scopes) {
      this.token = token; this.exp = T() + (Number(expiresIn) || 3600) * 1000; this.scopes = scopes || this.scopes;
      localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: this.token, exp: this.exp, scopes: this.scopes }));
      localStorage.setItem('studydash:connected', '1');
    },
    clear() { this.token = null; this.exp = 0; localStorage.removeItem(TOKEN_KEY); },
    scopeList(extra) {
      const s = SCOPE_BASE.slice();
      if (extra || (state.settings.writeBack && this.has(SCOPE_WRITE))) s.push(SCOPE_WRITE);
      return s.join(' ');
    },
    /** Must be called from a user gesture (tap). */
    request(extraWrite) {
      if (!this.configured()) { openSetupHelp(); return Promise.reject(new Error('not configured')); }
      if (state.settings.authMode === 'redirect') { this.redirect(extraWrite); return new Promise(() => {}); }
      return new Promise((resolve, reject) => {
        if (!window.google || !google.accounts || !google.accounts.oauth2) {
          toast('Google sign-in still loading — try again'); return reject(new Error('gsi not loaded'));
        }
        const client = google.accounts.oauth2.initTokenClient({
          client_id: CFG.googleClientId,
          scope: this.scopeList(extraWrite),
          include_granted_scopes: true,
          callback: r => {
            if (r.error) return reject(new Error(r.error));
            this.store(r.access_token, r.expires_in, r.scope);
            resolve();
          },
          error_callback: e => reject(new Error((e && e.type) || 'popup_failed'))
        });
        client.requestAccessToken({ prompt: this.everConnected() && !extraWrite ? '' : 'consent' });
      });
    },
    redirect(extraWrite) {
      const st = Math.random().toString(36).slice(2);
      sessionStorage.setItem('studydash:oauthstate', st);
      localStorage.setItem('studydash:oauthstate', st);
      const p = new URLSearchParams({
        client_id: CFG.googleClientId, redirect_uri: location.origin + location.pathname,
        response_type: 'token', scope: this.scopeList(extraWrite), include_granted_scopes: 'true', state: st,
        prompt: this.everConnected() && !extraWrite ? 'select_account' : 'consent'
      });
      location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
    },
    consumeRedirect() {
      if (!location.hash.includes('access_token=')) return;
      const p = new URLSearchParams(location.hash.slice(1));
      const expect = sessionStorage.getItem('studydash:oauthstate') || localStorage.getItem('studydash:oauthstate');
      history.replaceState(null, '', location.pathname + location.search);
      if (!expect || p.get('state') !== expect) { console.warn('OAuth state mismatch'); return; }
      localStorage.removeItem('studydash:oauthstate'); sessionStorage.removeItem('studydash:oauthstate');
      this.store(p.get('access_token'), p.get('expires_in'), p.get('scope'));
      this.justRedirected = true;
    },
    revoke() {
      const t = this.token;
      this.clear(); localStorage.removeItem('studydash:connected');
      if (t && window.google && google.accounts) google.accounts.oauth2.revoke(t, () => {});
    }
  };

  async function gfetch(url, opts) {
    if (!Auth.valid()) throw Object.assign(new Error('auth'), { auth: true });
    opts = opts || {};
    const res = await fetch(url, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + Auth.token }, opts.headers || {}) }));
    if (res.status === 401) { Auth.clear(); throw Object.assign(new Error('auth'), { auth: true }); }
    if (!res.ok) {
      let msg = res.status + '';
      try { const j = await res.json(); msg = (j.error && (j.error.message || j.error.status)) || msg; } catch (e) {}
      throw Object.assign(new Error(msg), { status: res.status });
    }
    return res.status === 204 ? null : res.json();
  }

  /* ================= Google Calendar import ================= */
  async function syncCalendars() {
    const list = await gfetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=250');
    const cals = Object.assign({}, state.settings.calendars);
    let changed = false;
    for (const c of list.items || []) {
      const prev = cals[c.id];
      const name = c.summaryOverride || c.summary || c.id;
      if (!prev) { cals[c.id] = { name, color: c.backgroundColor || '#818cf8', sync: !!c.primary, category: 'auto', primary: !!c.primary }; changed = true; }
      else if (prev.name !== name || prev.color !== c.backgroundColor) { cals[c.id] = Object.assign({}, prev, { name, color: c.backgroundColor || prev.color }); changed = true; }
    }
    if (changed) setSettings({ calendars: cals });

    const now = T();
    const winStart = C.addDays(C.startOfDay(now), -CAL_PAST_DAYS);
    const winEnd = C.addDays(C.startOfDay(now), CAL_FUTURE_DAYS);
    const totals = { added: 0, updated: 0, removed: 0 };
    for (const [id, c] of Object.entries(state.settings.calendars)) {
      if (!c.sync) continue;
      const items = [];
      let pageToken = '';
      do {
        const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '2500', timeMin: new Date(winStart).toISOString(), timeMax: new Date(winEnd).toISOString() });
        if (pageToken) q.set('pageToken', pageToken);
        const r = await gfetch('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(id) + '/events?' + q);
        items.push(...(r.items || []));
        pageToken = r.nextPageToken || '';
      } while (pageToken);
      const res = C.reconcileCalendar(state, id, items, winStart, winEnd, T());
      totals.added += res.added; totals.updated += res.updated; totals.removed += res.removed;
    }
    C.autoCreateSubjects(state, T());
    state.meta.lastCalendarSync = T();
    return totals;
  }

  /* ================= Drive appDataFolder sync (device ↔ device) ================= */
  const sm = (() => { try { return JSON.parse(localStorage.getItem(SYNCMETA_KEY)) || {}; } catch (e) { return {}; } })();
  const saveSm = () => localStorage.setItem(SYNCMETA_KEY, JSON.stringify(sm));

  async function driveFind() {
    if (sm.fileId) return sm.fileId;
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name='${DATA_FILE}'`, fields: 'files(id,modifiedTime,version)', pageSize: '10' });
    const r = await gfetch('https://www.googleapis.com/drive/v3/files?' + q);
    if (r.files && r.files.length) { sm.fileId = r.files[0].id; saveSm(); return sm.fileId; }
    return null;
  }
  async function driveCreate(body) {
    const boundary = 'sd' + Math.random().toString(36).slice(2);
    const payload = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: DATA_FILE, parents: ['appDataFolder'], mimeType: 'application/json' }) +
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
    const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: payload
    });
    sm.fileId = r.id; sm.version = r.version; saveSm();
  }
  async function driveSync(force) {
    const fileId = await driveFind();
    if (!fileId) { await driveCreate(JSON.stringify(state)); localStorage.removeItem(DIRTY_KEY); return 'created'; }
    let info;
    try { info = await gfetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=version`); }
    catch (e) { if (e.status === 404) { sm.fileId = null; saveSm(); return driveSync(force); } throw e; }
    let pulled = false;
    if (force || info.version !== sm.version) {
      const remote = await gfetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
      const before = JSON.stringify(state);
      state = C.mergeState(state, remote);
      save();
      pulled = JSON.stringify(state) !== before;
      sm.version = info.version; saveSm();
      // If the merged result has anything the remote lacks, push it back.
      if (JSON.stringify(C.mergeState(remote, state)) !== JSON.stringify(C.normalize(remote))) localStorage.setItem(DIRTY_KEY, '1');
    }
    if (localStorage.getItem(DIRTY_KEY)) {
      localStorage.removeItem(DIRTY_KEY);
      try {
        const r = await gfetch(`https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media&fields=version`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state)
        });
        sm.version = r.version; saveSm();
      } catch (e) { localStorage.setItem(DIRTY_KEY, '1'); throw e; }
    }
    return pulled ? 'pulled' : 'ok';
  }

  /* ================= Sync orchestration ================= */
  let pushTimer = null, syncPromise = null;
  function schedulePush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => runSync({ calendar: false }), 1500);
  }
  function runSync(opts) {
    opts = opts || {};
    if (!Auth.valid() || !navigator.onLine) { renderStatus(); return Promise.resolve(); }
    if (syncPromise) return syncPromise.then(() => runSync(opts));
    ui.syncing = true; renderStatus();
    syncPromise = (async () => {
      try {
        const doCal = opts.calendar === true || (opts.calendar !== false && T() - (state.meta.lastCalendarSync || 0) > 10 * 60000);
        await driveSync(opts.force);         // pull other devices' changes first
        if (doCal) {
          const before = JSON.stringify(state.calEvents) + JSON.stringify(state.settings);
          const r = await syncCalendars();
          save();
          if (JSON.stringify(state.calEvents) + JSON.stringify(state.settings) !== before) localStorage.setItem(DIRTY_KEY, '1');
          if (opts.manual) toast(`Calendar synced · ${r.added} new, ${r.updated} updated, ${r.removed} removed`);
          await driveSync(false);
        }
        ui.syncError = ''; ui.lastSync = T();
      } catch (e) {
        ui.syncError = e.auth ? 'auth' : (e.message || 'error');
        if (!e.auth) console.error(e);
        if (opts.manual && !e.auth) toast('Sync failed: ' + e.message);
      } finally {
        ui.syncing = false; syncPromise = null;
        render();
      }
    })();
    return syncPromise;
  }
  async function connectGoogle(extraWrite) {
    try {
      await Auth.request(extraWrite);
      toast('Connected to Google');
      await runSync({ calendar: true, force: true, manual: true });
      const gw = gymWin(); if (gw) gw.PLShell.sync();
    } catch (e) {
      if (e.message !== 'not configured' && e.message !== 'gsi not loaded') {
        toast(e.message === 'popup_failed_to_open' || e.message === 'popup_failed'
          ? 'Popup blocked — switch sign-in method to "Redirect" in Settings' : 'Sign-in cancelled');
      }
    }
  }

  /* ================= Timer ================= */
  function timerLabel() { const t = state.timer; if (!t) return ''; if (t.taskRef && t.taskRef.startsWith('task:')) { const k = state.tasks[t.taskRef.slice(5)]; return k ? k.title : 'Task'; } return subjName(t.subjectId); }
  function startTimer(subjectId, taskRef) {
    commit(s => { s.timer = { subjectId: subjectId || null, taskRef: taskRef || null, startedAt: T(), kind: taskRef && taskRef.startsWith('task:') ? 'task' : 'study' }; s.timerUpdatedAt = T(); });
    toast('Timer started');
  }
  function stopTimer(saveIt) {
    const t = state.timer; if (!t) return;
    commit(s => {
      if (saveIt && T() - t.startedAt >= 60000) {
        const id = C.uid();
        const kind = t.taskRef && t.taskRef.startsWith('task:') ? 'task' : 'study';
        putRec('sessions', { id, subjectId: t.subjectId, start: t.startedAt, end: T(), notes: '', taskRef: t.taskRef || null, source: 'timer', kind,
          category: kind === 'task' ? C.taskCategory(state, state.tasks[t.taskRef.slice(5)]) : 'study' });
      }
      s.timer = null; s.timerUpdatedAt = T();
    });
    toast(saveIt ? 'Session saved' : 'Timer discarded');
  }
  function timerText() { if (!state.timer) return ''; const ms = T() - state.timer.startedAt; const s = Math.floor(ms / 1000); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); }
  setInterval(() => {
    document.querySelectorAll('[data-since]').forEach(e => { e.textContent = fmtElapsed(T() - +e.dataset.since, !!e.dataset.secs); });
    const pill = $('#timerPill');
    if (state.timer) {
      pill.textContent = timerText() + ' · ' + timerLabel();
      pill.classList.toggle('hidden', ui.view === 'home');
      const big = $('#timerBig'); if (big) big.textContent = timerText();
      document.querySelectorAll('.js-timer').forEach(e => { e.textContent = timerText(); });
      document.querySelectorAll('.js-timer-ref').forEach(e => { const d0 = C.startOfDay(T()); e.textContent = hmS(refMs(e.dataset.ref, d0, C.addDays(d0, 1))); });
    } else pill.classList.add('hidden');
  }, 1000);

  /* ================= Rendering ================= */
  const TITLES = { calm: 'TODAY', todo: 'TASKS', heat: 'HABITS', dash: 'ORBIT', profile: 'PROFILE', home: 'TODAY', calendar: 'CALENDAR', tasks: 'TASKS', subjects: 'SUBJECTS', exams: 'EXAMS', analytics: 'ANALYTICS', habits: 'HABITS', goal: 'GOAL', inbox: 'INBOX', more: 'MORE' };
  let lastView = null;
  /* ================= Shell: Home · Tasks · Gym · Profile ================= */
  const spaceOf = view => view === 'calm' || view === 'todo' || view === 'heat' ? view : view === 'dash' ? 'dash' : view === 'profile' ? 'profile' : 'tasks';
  const SUBTAB = { goal: 'habits', subjects: 'more', exams: 'more', analytics: 'more' };
  let gymFrame = null;
  function satPx() { const p = $('#satProbe'); return p ? parseFloat(getComputedStyle(p).paddingTop) || 0 : 0; }
  function gymWin() { try { return gymFrame && gymFrame.contentWindow && gymFrame.contentWindow.PLShell ? gymFrame.contentWindow : null; } catch (e) { return null; } }
  // The Gym frame can't read the iPhone's notch inset itself (env() is 0 inside an iframe), so the shell hands it over.
  function syncGymInsets() { try { gymFrame && gymFrame.contentDocument && gymFrame.contentDocument.documentElement.style.setProperty('--sat', satPx() + 'px'); } catch (e) { } }
  window.addEventListener('resize', syncGymInsets);
  function ensureGym() {
    if (gymFrame) return gymFrame;
    gymFrame = document.createElement('iframe');
    gymFrame.title = 'Gym'; gymFrame.src = 'physiquelog/?embed=1';
    gymFrame.addEventListener('load', syncGymInsets);
    $('#gymHost').appendChild(gymFrame);
    return gymFrame;
  }
  function gymDo(fn) { ensureGym(); const w = gymWin(); if (w) return fn(w.PLShell); gymFrame.addEventListener('load', () => { const x = gymWin(); x && fn(x.PLShell); }, { once: true }); }
  function setSpace(sp, sub) {
    closeSheet();
    if (sp === 'gym') { ui.space = 'gym'; ensureGym(); if (sub) gymDo(pl => pl.go(sub)); }
    else if (sp === 'tasks') { ui.space = 'tasks'; if (spaceOf(ui.view) !== 'tasks') ui.view = ui.tasksView || 'home'; }
    else { ui.space = sp; ui.view = sp; }
    render();
  }
  window.OrbitShell = {
    token: () => Auth.valid() ? { token: Auth.token, exp: Auth.exp, scopes: Auth.scopes } : null,
    everConnected: () => Auth.everConnected(),
    signIn: () => connectGoogle(),
    openProfile: () => setSpace('profile'),
  };
  window.addEventListener('storage', e => { if (e.key === 'pl:summary' && ui.view === 'dash' && ui.space === 'dash' && $('#sheetRoot').classList.contains('hidden')) render(); });

  function render() {
    if (ui.space !== 'gym') ui.space = spaceOf(ui.view);
    if (ui.space === 'tasks') ui.tasksView = ui.view;
    document.body.classList.toggle('space-gym', ui.space === 'gym');
    document.body.classList.toggle('calm', ['calm', 'todo', 'heat'].includes(ui.space));
    $('#gymHost').classList.toggle('hidden', ui.space !== 'gym');
    $('#subnav').classList.toggle('hidden', ui.space !== 'tasks');
    const sv = SUBTAB[ui.view] || ui.view;
    document.querySelectorAll('#subnav button').forEach(b => b.classList.toggle('active', b.dataset.view === sv));
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.space === ui.space));
    if (ui.space === 'gym') { window.scrollTo(0, 0); syncGymInsets(); renderStatus(); return; } // the page behind is empty now: reset scroll so iOS doesn't shift the fixed bars
    const tb = $('.topbar'); if (tb) document.documentElement.style.setProperty('--tb-h', tb.offsetHeight + 'px');
    const gear = document.querySelector('.topbar [data-action=open-settings]'); if (gear) gear.style.visibility = ui.space === 'tasks' ? '' : 'hidden';
    const v = $('#view');
    const scrollY = window.scrollY;
    v.innerHTML = VIEWS[ui.view]();
    v.classList.toggle('home-bg', ui.view === 'home');
    const entered = lastView !== ui.view;
    if (lastView !== ui.view) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); window.scrollTo(0, 0); lastView = ui.view; }
    else window.scrollTo(0, scrollY);
    $('#viewTitle').textContent = TITLES[ui.view];
    renderStatus(); renderBanner();
    maybeAutoPrompt();
    v.querySelectorAll('[data-scroll-end]').forEach(e => { e.scrollLeft = e.scrollWidth; }); // heatmaps open on the most recent weeks
    if (ui.view === 'calendar' && (ui.calJump || entered)) { ui.calJump = false; requestAnimationFrame(() => { const t = document.querySelector('#view .group-h.today, #view .month .day.today'); if (t) window.scrollTo(0, Math.max(0, t.getBoundingClientRect().top + window.scrollY - ($('.topbar')?.offsetHeight || 60) - 56)); }); }
    if (sheetRefresh) sheetRefresh();
  }
  function renderStatus() {
    const el = $('#syncStatus'); if (!el) return;
    let dot = '', txt = 'Local only';
    if (!navigator.onLine) { txt = 'Offline · saved on device'; }
    else if (ui.syncing) { dot = 'busy'; txt = 'Syncing…'; }
    else if (Auth.valid() && ui.syncError) { dot = 'err'; txt = 'Sync issue'; }
    else if (Auth.valid()) { dot = 'on'; txt = 'Synced' + (ui.lastSync ? ' ' + fmtTime(ui.lastSync) : ''); }
    else if (Auth.everConnected()) { dot = 'err'; txt = 'Tap to reconnect'; }
    el.innerHTML = `<span class="dot ${dot}"></span>${esc(txt)}`;
  }
  function renderBanner() {
    const b = $('#banner');
    let html = '';
    if (!Auth.valid() && Auth.everConnected() && Auth.configured() && navigator.onLine) {
      html = `<div class="banner"><div class="grow">Google session expired. Your data is safe on this device.</div><button class="btn sm primary" data-action="connect">Reconnect</button></div>`;
    }
    b.innerHTML = html;
  }

  function blockItem(b, opts) {
    opts = opts || {};
    const col = subjColor(b.subjectId);
    const time = opts.showDate ? fmtDate(b.start) + ' · ' + fmtTime(b.start) + '–' + fmtTime(b.end) : fmtTime(b.start) + '–' + fmtTime(b.end);
    return `<div class="item ${b.completed ? 'done' : ''}" data-action="open-block" data-key="${esc(b.key)}">
      <span class="bar" style="background:${esc(col)}"></span>
      <button class="check ${b.completed ? 'on' : ''}" data-action="toggle-block" data-key="${esc(b.key)}" aria-label="Complete">${ICON.check}</button>
      <div class="grow"><div class="title">${esc(subj(b.subjectId) ? subjName(b.subjectId) : b.title)}</div>
      <div class="sub">${esc(time)} · ${fmtDur(b.plannedMs)}${subj(b.subjectId) && b.title !== subjName(b.subjectId) ? ' · <span class="faint">' + esc(b.title) + '</span>' : ''}
      ${b.removed ? '<span class="pill warn">removed from calendar</span>' : ''}${!b.subjectId ? '<span class="pill">no subject</span>' : ''}${b.notes ? '<span class="pill">note</span>' : ''}</div></div>
    </div>`;
  }
  function dueLabel(t) {
    const d = C.daysUntil(t, T()), time = new Date(t).getHours() || new Date(t).getMinutes() ? ' ' + fmtTime(t) : '';
    return (d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : fmtDate(t)) + time;
  }
  function taskItem(t) {
    const col = subjColor(t.subjectId);
    const overdue = !t.completed && t.due && t.due < C.startOfDay(T());
    const kc = otherCats().find(c => c.id === t.kind), label = kc ? kc.label.toUpperCase() : ({ assignment: 'ASSIGNMENT', revision: 'REVISION', personal: 'PERSONAL', other: 'TASK' }[t.kind] || 'TASK');
    return `<div class="item ${t.completed ? 'done' : ''}" data-action="open-task" data-id="${esc(t.id)}">
      <span class="bar" style="background:${esc(col)}"></span>
      <button class="check ${t.completed ? 'on' : ''}" data-action="toggle-task" data-id="${esc(t.id)}" aria-label="Complete">${ICON.check}</button>
      <div class="grow"><div class="title">${esc(t.title)}</div>
      <div class="sub"><span class="tag" style="--tc:${esc(kc ? kc.color : t.kind === 'other' ? '#6b717c' : C.STUDY_COLOR)}">${esc(label)}</span>${t.subjectId ? esc(subjName(t.subjectId)) : ''}${t.due ? ' · due ' + esc(dueLabel(t.due)) : ''}${overdue ? ' <span class="pill danger">overdue</span>' : ''}</div>
      ${t.steps && t.steps.length ? `<div class="tprog"><div class="progress"><span style="width:${Math.round((t.progress || 0) * 100)}%"></span></div><span>${t.steps.filter(x => x.done).length}/${t.steps.length}</span></div>` : ''}</div>
    </div>`;
  }
  /* ---- categories & terminal helpers ---- */
  const cats = () => C.categoryList(state);                 // study + user categories
  const otherCats = () => state.settings.categories || [];
  function catOf(id) {
    if (id === 'allday') return { id, label: 'All day', color: '#6b717c' };
    return cats().find(c => c.id === id) || cats().find(c => c.id === state.settings.fallbackCategory) || { id, label: id, color: '#6b717c' };
  }
  const CAT = new Proxy({}, { get: (_, id) => { const c = catOf(id); return { label: c.label.toUpperCase(), color: c.color }; } });
  const num2 = ms => (ms / H).toFixed(1);
  function delta(cur, prev, goodUp) {
    const d = (cur - prev) / H;
    if (Math.abs(d) < 0.05) return `<span class="d0">─ 0.0</span>`;
    const cls = goodUp == null ? 'dn' : (d > 0) === goodUp ? 'up' : 'down';
    return `<span class="${cls}">${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d).toFixed(1)}</span>`;
  }
  function tag(cat) { const c = CAT[cat]; return `<span class="tag" style="--tc:${esc(c.color)}">${esc(c.label)}</span>`; }
  function agendaRow(e, opts) {
    opts = opts || {};
    const when = e.allDay ? 'ALL DAY' : (opts.showDate ? fmtDate(e.start, { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase() + ' ' : '') + fmtTime(e.start) + '–' + fmtTime(e.end);
    if (e.category === 'study') {
      const b = { key: e.key, title: e.title, subjectId: e.subjectId, start: e.start, end: e.end, plannedMs: e.end - e.start, completed: e.completed, notes: e.notes };
      return blockItem(b, opts);
    }
    return `<div class="item arow" data-action="open-event" data-key="${esc(e.key)}"><span class="bar" style="background:${esc(CAT[e.category].color)}"></span>
      <span class="when">${esc(when)}</span><div class="grow"><div class="title">${esc(e.title)}</div><div class="sub">${tag(e.category)}${e.allDay ? '' : ' ' + fmtDur(e.end - e.start)}</div></div></div>`;
  }
  function weekNo(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7); const w1 = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - w1) / C.DAY - 3 + (w1.getDay() + 6) % 7) / 7); }
  const eur = v => '€ ' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const VIEWS = {};

  /* ----- Dashboard ----- */
  /* ----- Calm mode: three checklists — Morning, Evening, Gym. Nothing else. ----- */
  const ROUTINES = [['morning', 'Morning', '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="4"/><path d="M12 4v2M5.6 6.6l1.4 1.4M18.4 6.6 17 8M3 17h18M7 20h10"/></svg>'],
    ['evening', 'Evening', '<svg viewBox="0 0 24 24"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z"/></svg>'],
    ['gym', 'Anytime', '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>']];
  // An item can live in several lists (one habit, one log: ticking it anywhere ticks it everywhere).
  const routinesOf = h => Array.isArray(h.routines) ? h.routines : h.routine ? [h.routine] : [];
  const routineAll = r => C.liveHabits(state).filter(h => h.status === 'active' && (routinesOf(h).includes(r) || (r === 'gym' && !routinesOf(h).length))).sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0));
  // Only the items due today show up (specific weekdays stay invisible on other days); something already ticked today stays.
  const dueOn = (h, t) => C.habitExpected(h, t) || !!C.habitLog(state, h.id, C.dayKey(t));
  const routineItems = r => routineAll(r).filter(h => dueOn(h, T()));
  function routineStreak(r) { // days in a row with every item of the routine done (today counts once it is complete)
    if (!routineAll(r).length) return 0;
    let n = 0, t = C.startOfDay(T());
    for (let i = 0; i < 730; i++) {
      const day = C.addDays(t, -i), k = C.dayKey(day), due = routineAll(r).filter(h => C.habitExpected(h, day));
      if (!due.length) continue; // nothing scheduled that day: neither counts nor breaks the run
      const all = due.every(h => C.habitLog(state, h.id, k));
      if (all) n++; else if (i === 0) continue; else break;
    }
    return n;
  }
  /* ===== Shared building blocks for Today, Tasks and Habits (styled by ds.css) ===== */
  const I_GEAR = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>';
  const I_PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
  const I_TICK = '<svg viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9"/></svg>';
  const pageHead = (sub, title, right) => `<header class="ds-head"><div><div class="ds-sub">${esc(sub)}</div><h1>${esc(title)}</h1></div>${right || ''}</header>`;
  // A running timer is visible (and stoppable) from every tab, not only Today.
  const timerStrip = () => state.timer ? `<div class="ds-timer"><span class="dot"></span><b><span class="js-timer">${timerText()}</span> tracking</b><button data-action="timer-stop">Stop</button></div>` : '';

  VIEWS.calm = function () {
    const now = T();
    return `<div class="ds-page calm-wrap">${pageHead(dLabel(now, { weekday: 'long', day: 'numeric', month: 'long' }), 'Today', `<button class="ds-iconbtn" data-action="calm-settings" aria-label="Settings">${I_GEAR}</button>`)}${hoursCard()}</div>`;
  };
  /* Hours tracked: one start/stop timer and a week graph — every day's bar opens that day to see or fix its time. */
  const hmH = ms => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  function dayMs(t0) {
    const run = state.timer && state.timer.startedAt >= t0 && state.timer.startedAt < C.addDays(t0, 1) ? T() - state.timer.startedAt : 0;
    return C.liveSessions(state).filter(x => x.start >= t0 && x.start < C.addDays(t0, 1)).reduce((a, x) => a + (x.end - x.start), 0) + run;
  }
  function hoursCard() {
    const now = T(), d0 = C.startOfDay(now), off = ui.hrWeek || 0, ws = C.addDays(C.startOfWeek(d0, 1), 7 * off);
    const days = Array.from({ length: 7 }, (_, i) => C.addDays(ws, i)), vals = days.map(t => t > d0 ? 0 : dayMs(t)), max = Math.max(3600000, ...vals);
    const week = vals.reduce((a, b) => a + b, 0), wl = off === 0 ? 'This week' : off === -1 ? 'Last week' : `${dLabel(ws, { day: 'numeric', month: 'short' })} – ${dLabel(C.addDays(ws, 6), { day: 'numeric', month: 'short' })}`;
    return `<section class="ds-card hrs">
      <div class="hrs-main"><div><div class="hrs-cap">Today</div><div class="hrs-big" ${state.timer ? 'id="timerBig"' : ''}>${state.timer ? timerText() : hmH(dayMs(d0))}</div>${state.timer ? '<div class="hrs-live"><span class="dot"></span>Tracking now</div>' : ''}</div>
        ${state.timer ? `<button class="hrs-btn stop" data-action="timer-stop">Stop</button>` : `<button class="hrs-btn" data-action="calm-timer">Start</button>`}</div>
      <div class="hrs-wk"><button class="ds-iconbtn" data-action="hr-week" data-dir="-1" aria-label="Previous week">${I_L}</button><div><b>${esc(wl)}</b><span>${hmH(week)}</span></div><button class="ds-iconbtn" data-action="hr-week" data-dir="1" ${off >= 0 ? 'disabled' : ''} aria-label="Next week">${I_R}</button></div>
      <div class="hrs-bars">${days.map((t, i) => { const fut = t > d0; return `<button class="${t === d0 ? 'today' : ''}" data-action="hr-day" data-d="${t}" ${fut ? 'disabled' : ''} aria-label="${esc(fmtDay(t))}: ${hmH(vals[i])}">
        <em>${vals[i] >= 60000 ? hmS(vals[i]) : ''}</em><i style="height:${vals[i] ? Math.max(6, Math.round(vals[i] / max * 100)) : 3}%"></i><span>${'MTWTFSS'[i]}</span></button>`; }).join('')}</div>
      <div class="hrs-hint">Tap a day to see or change its hours</div></section>`;
  }
  function sesLabel(x) {
    const r = String(x.taskRef || '');
    if (r.startsWith('habit:')) { const h = state.habits[r.slice(6)]; return h && !h.deleted ? h.name : 'Habit (deleted)'; }
    if (r.startsWith('task:')) { const t = state.tasks[r.slice(5)]; return t && !t.deleted ? t.title : 'Task (deleted)'; }
    return x.subjectId ? subjName(x.subjectId) : 'Focus time';
  }
  function openHoursDay(t0) {
    ui.hrDay = C.startOfDay(t0);
    openSheet(() => {
      const d = ui.hrDay, d0 = C.startOfDay(T()), isToday = d === d0;
      const ses = C.liveSessions(state).filter(x => x.start >= d && x.start < C.addDays(d, 1)).sort((a, b) => a.start - b.start);
      const b = (m, l) => `<button type="button" data-action="hr-add" data-m="${m}">${l}</button>`;
      return `<div class="hrs-dh"><button class="ds-iconbtn" data-action="hr-step" data-dir="-1" aria-label="Previous day">${I_L}</button><h2>${esc(isToday ? 'Today' : dLabel(d, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2><button class="ds-iconbtn" data-action="hr-step" data-dir="1" ${isToday ? 'disabled' : ''} aria-label="Next day">${I_R}</button></div>
        <div class="ds-time"><span class="lab">Total</span><b>${hmH(dayMs(d))}</b><div class="ds-time-btns three">${b(15, '+15m')}${b(30, '+30m')}${b(60, '+1h')}</div><button class="calm-link" data-action="hr-exact">Add an exact amount ›</button></div>
        ${ses.length || (isToday && state.timer) ? `<ul class="ds-list">${isToday && state.timer ? `<li class="ds-row"><div class="ds-main"><span class="ds-title">${esc(state.timer.taskRef ? sesLabel({ taskRef: state.timer.taskRef }) : 'Focus time')}</span><span class="ds-meta"><span class="today">running since ${fmtTime(state.timer.startedAt)}</span></span></div></li>` : ''}${ses.map(x => `<li class="ds-row"><div class="ds-main"><span class="ds-title">${esc(sesLabel(x))}</span><span class="ds-meta"><span>${fmtTime(x.start)}–${fmtTime(x.end)}</span></span></div>
          <b class="hrs-dur">${hmS(x.end - x.start)}</b><button class="ds-iconbtn" data-action="hr-del" data-id="${esc(x.id)}" aria-label="Delete ${esc(hmS(x.end - x.start))} of ${esc(sesLabel(x))}"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg></button></li>`).join('')}</ul>` : '<p class="ds-note">No time logged this day.</p>'}`;
    });
  }
  function openCalmSettings() {
    const on = Auth.valid(), ever = Auth.everConnected();
    openSheet(`<h2>Settings</h2>
      <div class="pf-acc"><span class="dot ${on ? 'on' : ever ? 'err' : ''}"></span><div class="grow"><b>Google</b><span>${on ? 'Signed in · syncing between your devices' : ever ? 'Session expired — sign in again to keep syncing' : 'Not signed in · saved on this device only'}</span></div></div>
      ${on ? `<button class="btn ghost block" data-action="sign-out">Sign out</button>` : `<button class="btn primary block" data-action="welcome-google">${ever ? 'Sign in again' : 'Sign in with Google'}</button>`}`);
  }
  function openAddTime(day) {
    openSheet(`<h2>Add time</h2><form data-form="calm-time">
      <div class="row" style="gap:8px"><label class="f grow"><span>Hours</span><input type="text" inputmode="numeric" name="h" placeholder="0"></label><label class="f grow"><span>Minutes</span><input type="text" inputmode="numeric" name="m" placeholder="0"></label></div>
      <label class="f"><span>Day</span><input type="date" name="day" value="${day ? C.dayKey(day) : todayKey()}" max="${todayKey()}"></label>
      <button class="btn primary block" type="submit">Add</button></form>`);
  }
  function openHabitSheet(id, preset) {
    const x = id ? state.habits[id] : null; if (id && !x) return;
    const rs = x ? routinesOf(x) : (preset && preset.routines) || [], allDays = !x || x.type !== 'weekdays';
    openSheet(`<h2>${x ? 'Edit habit' : 'New habit'}</h2><form data-form="calm-edit" data-id="${esc(id || '')}">
      <label class="ds-field"><span class="lab">Name</span><input type="text" name="name" required maxlength="60" value="${esc(x ? x.name : '')}" placeholder="e.g. Read 10 pages" ${x ? '' : 'autofocus'}></label>
      <label class="ds-field"><span class="lab">Description (optional)</span><textarea name="desc" rows="2" maxlength="400" placeholder="Why, how, or what counts — only shown when you open the habit">${esc(x ? x.desc || '' : '')}</textarea></label>
      <div class="ds-field"><span class="lab">Days</span><div class="ds-seg">${[[1, 'M'], [2, 'T'], [3, 'W'], [4, 'T'], [5, 'F'], [6, 'S'], [0, 'S']].map(([dw, l]) => `<label><input type="checkbox" name="days" value="${dw}" ${allDays || (x.days || []).includes(dw) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div><span class="ds-note">It only shows up on these days.</span></div>
      <button class="btn primary block" type="submit">${x ? 'Save' : 'Add habit'}</button>
      ${x ? `<div class="ds-two" style="margin-top:8px"><button class="btn ghost" type="button" data-action="hb-archive" data-id="${esc(id)}">${x.status === 'archived' ? 'Restore' : 'Archive'}</button><button class="btn ghost danger" type="button" data-action="calm-delete" data-id="${esc(id)}">Delete</button></div>` : ''}</form>`);
  }


  /* ===== Time per habit or task: one small block, same everywhere ===== */
  const hmS = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  function refMs(ref, from, to) {
    let ms = 0;
    for (const x of C.liveSessions(state)) if (x.taskRef === ref && x.start >= from && x.start < to) ms += x.end - x.start;
    if (state.timer && state.timer.taskRef === ref && state.timer.startedAt >= from && state.timer.startedAt < to) ms += T() - state.timer.startedAt;
    return ms;
  }
  function timeBlock(ref, dayT) {
    const d0 = C.startOfDay(dayT || T()), isToday = d0 === C.startOfDay(T()), wk = C.addDays(d0, -((new Date(d0).getDay() + 6) % 7)), running = isToday && state.timer && state.timer.taskRef === ref;
    const day = refMs(ref, d0, C.addDays(d0, 1)), week = refMs(ref, wk, C.addDays(wk, 7)), all = refMs(ref, 0, 9e15);
    const b = (m, l) => `<button type="button" data-action="time-add" data-ref="${esc(ref)}" data-m="${m}" data-d="${d0}">${l}</button>`;
    return `<div class="ds-time" data-ref="${esc(ref)}" data-d="${d0}">
      <div class="ds-time-top"><div><span class="lab">${isToday ? 'Time today' : 'Time that day'}</span><b>${running ? `<span class="js-timer-ref" data-ref="${esc(ref)}">${hmS(day)}</span>` : hmS(day)}</b></div>
        ${!isToday ? '' : running ? `<button type="button" class="ds-time-go stop" data-action="timer-stop">Stop</button>` : `<button type="button" class="ds-time-go" data-action="time-timer" data-ref="${esc(ref)}" ${state.timer ? 'disabled title="Another timer is running"' : ''}>Start timer</button>`}</div>
      <div class="ds-time-btns">${b(-15, '−15m')}${b(15, '+15m')}${b(30, '+30m')}${b(60, '+1h')}</div>
      <span class="ds-note">${isToday ? 'This week' : 'That week'} ${hmS(week)} · total ${hmS(all)}</span></div>`;
  }
  function refreshTimeBlocks() { document.querySelectorAll('.sheet .ds-time[data-ref]').forEach(e => { e.outerHTML = timeBlock(e.dataset.ref, +e.dataset.d || null); }); }

  /* ===== Tasks: quick add, open vs done, optional deadline + priority ===== */
  const PRI = ['', 'Low', 'Medium', 'High'];
  function dueLabel(t) {
    if (!t.due) return null;
    const now = T(), d0 = C.startOfDay(now), dd = C.startOfDay(t.due), days = Math.round((dd - d0) / C.DAY), timed = t.dueTime !== false && new Date(t.due).getHours() * 60 + new Date(t.due).getMinutes() !== 23 * 60 + 59;
    const time = timed ? ' ' + fmtTime(t.due) : '';
    const txt = days === 0 ? 'Today' + time : days === 1 ? 'Tomorrow' + time : days === -1 ? 'Yesterday' : days > 1 && days < 7 ? new Date(t.due).toLocaleDateString('en-GB', { weekday: 'long' }) + time : new Date(t.due).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + time;
    return { txt, cls: !t.completed && t.due < now && (timed || days < 0) ? 'late' : days === 0 ? 'today' : '' };
  }
  function taskRow(t) {
    const due = dueLabel(t), steps = (t.steps || []).filter(x => x && x.title), sd = steps.filter(x => x.done).length;
    const spentMs = refMs('task:' + t.id, 0, 9e15);
    const meta = [due ? `<span class="${due.cls}">${esc(due.txt)}</span>` : '', spentMs >= 60000 ? `<span>${hmS(spentMs)}</span>` : '', t.priority ? `<span class="ds-pri p${t.priority}">${PRI[t.priority]}</span>` : '', steps.length ? `<span>${sd}/${steps.length} steps</span>` : '', state.timer && state.timer.taskRef === 'task:' + t.id ? '<span class="today">tracking</span>' : ''].filter(Boolean).join('');
    return `<li class="ds-row ${t.completed ? 'on' : ''}"><button class="ds-check" data-action="toggle-task" data-id="${esc(t.id)}" aria-label="${t.completed ? 'Reopen' : 'Complete'}: ${esc(t.title)}">${I_TICK}</button>
      <button class="ds-main" data-action="task-sheet" data-id="${esc(t.id)}"><span class="ds-title">${esc(t.title)}</span>${meta ? `<span class="ds-meta">${meta}</span>` : ''}</button></li>`;
  }
  VIEWS.todo = function () {
    const all = Object.values(state.tasks).filter(t => !t.deleted && t.title), now = T();
    const open = all.filter(t => !t.completed).sort((a, b) => ((a.due && a.due < now) ? 0 : 1) - ((b.due && b.due < now) ? 0 : 1) || (a.due || 9e15) - (b.due || 9e15) || (b.priority || 0) - (a.priority || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    const done = all.filter(t => t.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
    let h = `<div class="ds-page">${pageHead(open.length ? `${open.length} open` : 'All clear', 'Tasks', `<button class="ds-iconbtn solid" data-action="task-sheet" aria-label="New task with details">${I_PLUS}</button>`)}${timerStrip()}
      <form class="ds-add" data-form="ds-quick-task"><input type="text" name="title" maxlength="120" placeholder="Add a task…" autocomplete="off" enterkeyhint="done" aria-label="Add a task"></form>`;
    h += open.length ? `<div class="ds-card" style="padding:0 16px"><ul class="ds-list">${open.map(taskRow).join('')}</ul></div>`
      : `<div class="ds-card" style="padding:22px 18px;color:var(--ds-text-2);font-size:14px">Nothing open. Type above and press Enter to add one.</div>`;
    if (done.length) {
      h += `<button class="ds-section" data-action="ds-done-toggle">Completed <span class="n">${done.length}</span><span style="margin-left:auto">${ui.showDone ? 'Hide' : 'Show'}</span></button>`;
      if (ui.showDone) h += `<div class="ds-card" style="padding:0 16px"><ul class="ds-list">${done.slice(0, 50).map(taskRow).join('')}</ul></div>
        <button class="btn ghost sm" style="margin:10px 0 0" data-action="ds-clear-done">Delete completed</button>`;
    }
    return h + '</div>';
  };
  function openTaskSheet(id) {
    const t = id ? state.tasks[id] : null; if (id && (!t || t.deleted)) return;
    const dd = t && t.due ? new Date(t.due) : null, timed = dd && t.dueTime !== false && !(dd.getHours() === 23 && dd.getMinutes() === 59);
    const pad2 = n => String(n).padStart(2, '0'), dk = dd ? `${dd.getFullYear()}-${pad2(dd.getMonth() + 1)}-${pad2(dd.getDate())}` : '', tk = timed ? `${pad2(dd.getHours())}:${pad2(dd.getMinutes())}` : '';
    openSheet(`<h2>${t ? 'Edit task' : 'New task'}</h2>${t && !t.completed ? timeBlock('task:' + t.id) : ''}<form data-form="ds-task" data-id="${esc(id || '')}">
      <label class="ds-field"><span class="lab">Task</span><input type="text" name="title" required maxlength="120" value="${esc(t ? t.title : '')}" placeholder="What needs doing?" ${t ? '' : 'autofocus'}></label>
      <div class="ds-two"><label class="ds-field"><span class="lab">Deadline</span><input type="date" name="d" value="${dk}"></label><label class="ds-field"><span class="lab">Time</span><input type="time" name="tm" value="${tk}"></label></div>
      <div class="ds-field"><span class="lab">Priority</span><div class="ds-seg">${[0, 1, 2, 3].map(p => `<label><input type="radio" name="priority" value="${p}" ${(t ? t.priority || 0 : 0) === p ? 'checked' : ''}><span>${p ? PRI[p] : 'None'}</span></label>`).join('')}</div></div>
      <label class="ds-field"><span class="lab">Notes</span><textarea name="notes" rows="2" placeholder="Optional">${esc(t ? t.notes || '' : '')}</textarea></label>
      <button class="btn primary block" type="submit">${t ? 'Save' : 'Add task'}</button>
      ${t ? `<button class="btn ghost danger block" type="button" style="margin-top:8px" data-action="delete-task" data-id="${esc(id)}">Delete task</button>` : ''}</form>`);
  }

  /* ===== Habits: day / week / month, GitHub contribution graph, stats ===== */
  const WEEKS = 53;
  const hp = () => (ui.hp = ui.hp || { mode: 'day', t: C.startOfDay(T()) });
  const activeHabits = () => C.liveHabits(state).filter(h => h.status === 'active').sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0));
  const archivedHabits = () => C.liveHabits(state, { all: true }).filter(h => h.status === 'archived').sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const dLabel = (t, o) => new Date(t).toLocaleDateString('en-GB', o);
  const fmtDay = t => dLabel(t, { weekday: 'short', day: 'numeric', month: 'short' });
  const pctS = p => p == null ? '—' : Math.round(p * 100) + '%';
  /** Puts a "done" mark for habit x on day k (on = true/false). Back-dating moves the start date so the history counts. */
  function setLog(x, k, on) {
    const key = x.id + '|' + k, cur = C.habitLog(state, x.id, k);
    if (!!cur === on) return;
    putRec('habitLogs', on ? { key, habitId: x.id, date: k, tiny: false, at: T(), deleted: false } : Object.assign({}, state.habitLogs[key], { key, deleted: true }));
    if (on && x.startDate && k < x.startDate) putRec('habits', Object.assign({}, state.habits[x.id], { startDate: k }));
  }
  /* Undo: remember the records a change touches, put them back on "Undo". */
  const UNDO_COLLS = ['habits', 'habitLogs', 'sessions', 'tasks'];
  function commitUndo(label, fn) {
    const before = {}; for (const c of UNDO_COLLS) before[c] = Object.assign({}, state[c]);
    commit(fn);
    toast(label, () => commit(() => {
      for (const c of UNDO_COLLS) {
        const now = state[c];
        for (const k of new Set([...Object.keys(before[c]), ...Object.keys(now)])) {
          const a = before[c][k], b = now[k];
          if (a === b) continue;
          if (!a) putRec(c, Object.assign({}, b, { deleted: true }));
          else putRec(c, Object.assign({}, a));
        }
      }
    }));
  }
  /** Completion feedback: the check that was just ticked pops once (CSS animation on render). */
  function popMark(key) { ui.pop = key; clearTimeout(popMark.t); popMark.t = setTimeout(() => { ui.pop = null; }, 700); if (navigator.vibrate) navigator.vibrate(8); }
  const popCls = key => ui.pop === key ? ' pop' : '';
  function toggleLog(x, k) {
    if (!x || k > todayKey()) return;
    const on = !C.habitLog(state, x.id, k);
    if (on) popMark(x.id + '|' + k);
    if (k === todayKey()) commit(() => setLog(x, k, on));
    else commitUndo(`${x.name}: ${on ? 'done' : 'not done'} on ${fmtDay(C.fromDayKey(k))}`, () => setLog(x, k, on));
  }

  function dsHeatmap(habits, opts) {
    opts = opts || {};
    const cols = C.habitHeatmap(state, habits, T(), WEEKS, 1), todayK = todayKey(), one = habits.length === 1 ? habits[0] : null, sel = opts.sel;
    let months = '', last = -1;
    cols.forEach(col => { const m = new Date(col[0].t).getMonth(); months += `<span>${m !== last && new Date(col[0].t).getDate() <= 7 ? dLabel(col[0].t, { month: 'short' }) : ''}</span>`; if (new Date(col[0].t).getDate() <= 7) last = m; });
    const cell = x => {
      if (x.future) return '<i class="c fut"></i>';
      const lvl = one ? (x.ids.length ? 4 : 0) : x.level, cls = `c l${lvl}${x.k === todayK ? ' now' : ''}${x.k === sel ? ' sel' : ''}${one && x.t < C.habitStartDay(one) && !x.ids.length ? ' pre' : ''}`;
      const title = `${fmtDay(x.t)}: ${one ? (x.ids.length ? 'done' : 'not done') : x.of ? `${x.done} of ${x.of} done` : 'nothing scheduled'}`;
      return `<button class="${cls}" data-action="${opts.action}" ${one ? `data-id="${esc(one.id)}"` : ''} data-k="${x.k}" title="${esc(title)}" aria-label="${esc(title)}"></button>`;
    };
    return `<div class="ds-heat ${opts.big ? 'big' : ''}" data-scroll-end><div class="ds-heat-in"><span></span><div class="months">${months}</div>
      <div class="wd"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span></div>
      <div class="grid">${cols.map(col => col.map(cell).join('')).join('')}</div></div></div>
      <div class="ds-legend"><span class="grow">${opts.hint || ''}</span>Less <i></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> More</div>`;
  }
  /** Share of scheduled habit-days done between from and to (inclusive). Today only counts what is already done, so it never drags the number down before evening. */
  function rate(habits, from, to) {
    let done = 0, of = 0; const today = C.startOfDay(T());
    for (let t = C.startOfDay(from); t <= Math.min(to, today); t = C.addDays(t, 1)) { const x = C.habitDay(state, habits, t); done += x.done; of += t === today ? x.done : x.of; }
    return { done, of, p: of ? done / of : null };
  }
  /** For several habits: days in a row where everything scheduled was done. Days with nothing scheduled are neutral; an unfinished today doesn't break the run. */
  function perfectStreaks(habits) {
    const today = C.startOfDay(T()); let first = today;
    for (const h of habits) first = Math.min(first, C.habitStartDay(h));
    let run = 0, max = 0;
    for (let t = first; t <= today; t = C.addDays(t, 1)) {
      const x = C.habitDay(state, habits, t); if (!x.of) continue;
      if (x.done >= x.of) { run++; max = Math.max(max, run); } else if (t < today) run = 0;
    }
    return { current: run, max };
  }
  const consistency = (habits, n) => rate(habits, C.addDays(C.startOfDay(T()), -(n - 1)), T()).p;

  /* period navigation */
  function hpLabel() {
    const { mode, t } = hp(), today = C.startOfDay(T());
    if (mode === 'day') { const d = Math.round((t - today) / C.DAY); return d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : dLabel(t, { weekday: 'long', day: 'numeric', month: 'short' }); }
    if (mode === 'week') { const w = C.startOfWeek(t, 1), e = C.addDays(w, 6); return w === C.startOfWeek(today, 1) ? 'This week' : `${dLabel(w, { day: 'numeric', month: 'short' })} – ${dLabel(e, { day: 'numeric', month: 'short' })}`; }
    return dLabel(t, { month: 'long', year: 'numeric' });
  }
  const hpIsNow = () => { const { mode, t } = hp(), n = T(); return mode === 'day' ? t === C.startOfDay(n) : mode === 'week' ? C.startOfWeek(t, 1) === C.startOfWeek(n, 1) : C.startOfMonth(t) === C.startOfMonth(n); };
  function hpMove(dir) {
    const p = hp();
    if (dir === 0) p.t = C.startOfDay(T());
    else if (p.mode === 'day') p.t = C.addDays(p.t, dir);
    else if (p.mode === 'week') p.t = C.addDays(C.startOfWeek(p.t, 1), 7 * dir);
    else { const d = new Date(C.startOfMonth(p.t)); d.setMonth(d.getMonth() + dir); p.t = d.getTime(); }
  }
  const I_L = '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>', I_R = '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
  const I_LIST = '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"/></svg>';

  function hbDay(hs) {
    const t = hp().t, k = C.dayKey(t), fut = k > todayKey();
    const due = hs.filter(h => C.habitExpected(h, t) || C.habitLog(state, h.id, k)), other = hs.filter(h => !due.includes(h));
    const done = due.filter(h => C.habitLog(state, h.id, k)).length, all = due.length && done === due.length;
    const row = x => { const on = !!C.habitLog(state, x.id, k), ms = refMs('habit:' + x.id, t, C.addDays(t, 1));
      return `<li class="ds-row ${on ? 'on' : ''}"><button class="ds-check${popCls(x.id + '|' + k)}" data-action="hb-toggle" data-id="${esc(x.id)}" data-k="${k}" ${fut ? 'disabled' : ''} aria-label="${on ? 'Mark not done' : 'Mark done'}: ${esc(x.name)}">${I_TICK}</button>
        <button class="ds-main" data-action="habit-detail" data-id="${esc(x.id)}"><span class="ds-title">${esc(x.name)}</span>${ms >= 60000 ? `<span class="ds-meta"><span>${hmS(ms)}</span></span>` : ''}</button>
        <span class="ds-strip" aria-hidden="true">${C.habitRecent(state, x, t, 7).map(d => `<i class="${d.s === 'done' || d.s === 'tiny' ? 'l4' : ''}"></i>`).join('')}</span></li>`; };
    let h = `<div class="hb-sum ${all ? 'all' : ''}"><div><b>${fut ? 'Upcoming' : all ? 'All done' : `${done} of ${due.length} done`}</b><span>${fut ? 'You can tick this day once it arrives' : due.length ? pctS(done / due.length) : 'Nothing scheduled'}</span></div>
      <div class="hb-prog"><span style="width:${due.length ? done / due.length * 100 : 0}%"></span></div></div>`;
    h += due.length ? `<ul class="ds-list">${due.map(row).join('')}</ul>` : '';
    if (other.length) h += `<div class="hb-sub">Not scheduled this day</div><ul class="ds-list dim">${other.map(row).join('')}</ul>`;
    return h;
  }
  function hbWeek(hs) {
    const w = C.startOfWeek(hp().t, 1), days = Array.from({ length: 7 }, (_, i) => C.addDays(w, i)), tk = todayKey();
    let h = `<div class="hb-wk"><table><colgroup><col class="nm">${'<col>'.repeat(7)}<col class="dn"></colgroup><thead><tr><th></th>${days.map(d => `<th class="${C.dayKey(d) === tk ? 'today' : ''}"><button data-action="hb-goto" data-mode="day" data-t="${d}">${'MTWTFSS'[(new Date(d).getDay() + 6) % 7]}<small>${new Date(d).getDate()}</small></button></th>`).join('')}<th class="n">Done</th></tr></thead><tbody>`;
    for (const x of hs) {
      let n = 0, of = 0;
      h += `<tr><th><button data-action="habit-detail" data-id="${esc(x.id)}">${esc(x.name)}</button></th>${days.map(d => {
        const k = C.dayKey(d), on = !!C.habitLog(state, x.id, k), exp = C.habitExpected(x, d), fut = k > tk;
        if (on) n++; if (on || (exp && k < tk)) of++;
        return `<td><button class="hb-cell ${on ? 'on' : ''} ${exp ? '' : 'off'}${popCls(x.id + '|' + k)}" data-action="hb-toggle" data-id="${esc(x.id)}" data-k="${k}" ${fut ? 'disabled' : ''} aria-label="${esc(x.name)} ${esc(fmtDay(d))}: ${on ? 'done' : 'not done'}">${I_TICK}</button></td>`;
      }).join('')}<td class="n">${n}${of ? `/${of}` : ''}</td></tr>`;
    }
    const tot = days.map(d => C.dayKey(d) > tk ? null : C.habitDay(state, hs, d));
    h += `</tbody><tfoot><tr><th>Day</th>${tot.map(x => `<td>${x && x.of ? pctS(x.done / x.of) : ''}</td>`).join('')}<td class="n">${pctS(rate(hs, w, C.addDays(w, 6)).p)}</td></tr></tfoot></table></div>`;
    return h;
  }
  function hbMonth(hs) {
    const m0 = C.startOfMonth(hp().t), nd = new Date(new Date(m0).getFullYear(), new Date(m0).getMonth() + 1, 0).getDate(), lead = (new Date(m0).getDay() + 6) % 7, tk = todayKey();
    let h = `<div class="hb-cal"><div class="hb-cal-h">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<span>${x}</span>`).join('')}</div><div class="hb-cal-g">${'<span></span>'.repeat(lead)}`;
    for (let i = 0; i < nd; i++) {
      const d = C.addDays(m0, i), k = C.dayKey(d), fut = k > tk, x = fut ? null : C.habitDay(state, hs, d);
      h += `<button class="hb-day l${x ? C.heatLevel(x.done, x.of) : 0} ${k === tk ? 'today' : ''} ${fut ? 'fut' : ''}" data-action="hb-goto" data-mode="day" data-t="${d}" title="${esc(fmtDay(d))}${x ? `: ${x.done} of ${x.of} done` : ''}"><span>${i + 1}</span>${x && x.of ? `<small>${x.done}/${x.of}</small>` : ''}</button>`;
    }
    h += '</div></div>';
    const end = C.addDays(m0, nd - 1);
    h += `<ul class="ds-list hb-mlist">${hs.map(x => { const r = rate([x], m0, end); return `<li class="ds-row"><button class="ds-main" data-action="habit-detail" data-id="${esc(x.id)}"><span class="ds-title">${esc(x.name)}</span></button>
      <span class="hb-mbar"><span style="width:${(r.p || 0) * 100}%"></span></span><span class="ds-pct">${r.of ? `${r.done}/${r.of}` : '—'}</span></li>`; }).join('')}</ul>`;
    const tr = rate(hs, m0, end);
    return `<div class="hb-sum"><div><b>${pctS(tr.p)}</b><span>${tr.done} of ${tr.of} scheduled check-ins done</span></div></div>` + h;
  }
  /* weekly completion chart for the last 12 weeks; tap a bar to read it, tap "Open" to jump to that week */
  function hbChart(hs) {
    const w0 = C.startOfWeek(T(), 1), weeks = Array.from({ length: 12 }, (_, i) => C.addDays(w0, -7 * (11 - i)));
    const vals = weeks.map(w => rate(hs, w, C.addDays(w, 6))), sel = ui.hBar == null ? 11 : ui.hBar, v = vals[sel];
    return `<div class="hb-chart">${vals.map((x, i) => `<button class="${i === sel ? 'sel' : ''}" data-action="hb-bar" data-i="${i}" aria-label="Week of ${esc(dLabel(weeks[i], { day: 'numeric', month: 'short' }))}: ${pctS(x.p)}"><i style="height:${x.p == null ? 2 : Math.max(3, Math.round(x.p * 100))}%"></i></button>`).join('')}</div>
      <div class="hb-chart-x"><span>${esc(dLabel(weeks[0], { day: 'numeric', month: 'short' }))}</span><span>This week</span></div>
      <div class="hb-read"><span><b>${pctS(v.p)}</b> · week of ${esc(dLabel(weeks[sel], { day: 'numeric', month: 'short' }))} · ${v.done} of ${v.of} done</span><button class="btn sm ghost" data-action="hb-goto" data-mode="week" data-t="${weeks[sel]}">Open week</button></div>`;
  }
  VIEWS.heat = function () {
    const hs = activeHabits(), p = hp(), f = ui.hFilter && state.habits[ui.hFilter] && !state.habits[ui.hFilter].deleted ? [state.habits[ui.hFilter]] : hs;
    const tk = todayKey(), due = hs.filter(h => C.habitExpected(h, T()) || C.habitLog(state, h.id, tk)), doneToday = due.filter(h => C.habitLog(state, h.id, tk)).length;
    let h = `<div class="ds-page hb">${pageHead(hs.length ? `${doneToday} of ${due.length} done today` : 'Build consistency', 'Habits',
      `<div class="ds-headbtns">${hs.length || archivedHabits().length ? `<button class="ds-iconbtn" data-action="hb-manage" aria-label="Manage habits">${I_LIST}</button>` : ''}<button class="ds-iconbtn solid" data-action="habit-new" aria-label="New habit">${I_PLUS}</button></div>`)}${timerStrip()}`;
    if (!hs.length) return h + `<section class="ds-card hb-empty"><b>No habits yet</b><p>Add one with + — for example Mathematics, Financial theory, Programming, Backtesting, Paper trading, School or Roblox dev. Tick it each day and the graph fills in.</p><button class="btn primary" data-action="habit-new">New habit</button></section></div>`;
    h += `<section class="ds-card hb-period">
      <div class="hb-bar"><div class="hb-tabs" role="tablist">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([m, l]) => `<button role="tab" aria-selected="${p.mode === m}" class="${p.mode === m ? 'on' : ''}" data-action="hb-mode" data-mode="${m}">${l}</button>`).join('')}</div>
        <div class="hb-nav"><button class="ds-iconbtn" data-action="hb-nav" data-dir="-1" aria-label="Previous">${I_L}</button><span class="hb-lab">${esc(hpLabel())}</span><button class="ds-iconbtn" data-action="hb-nav" data-dir="1" aria-label="Next">${I_R}</button></div>
        ${hpIsNow() ? '' : `<button class="btn sm ghost hb-today" data-action="hb-nav" data-dir="0">Today</button>`}</div>
      ${p.mode === 'day' ? hbDay(hs) : p.mode === 'week' ? hbWeek(hs) : hbMonth(hs)}</section>`;
    const one = f.length === 1, st = C.habitStreaks(state, f, T()), ps = one ? st : perfectStreaks(f), yr = rate(f, C.addDays(C.startOfDay(T()), -364), T());
    h += `<div class="ds-section">Insights</div><div class="hb-filter" role="radiogroup" aria-label="Show insights for">${[[null, 'All habits'], ...hs.map(x => [x.id, x.name])].map(([id, n]) => `<button class="${(ui.hFilter || null) === id || (!id && f === hs) ? 'on' : ''}" data-action="hb-filter" data-id="${esc(id || '')}" role="radio" aria-checked="${(ui.hFilter || null) === id}">${esc(n)}</button>`).join('')}</div>
      <section class="ds-card hb-card"><div class="hb-ct"><b>${yr.done} check-ins in the last year</b></div>${dsHeatmap(f, { big: true, action: 'hb-goday', hint: 'Tap a day to open it' })}</section>
      <section class="ds-card hb-card"><div class="ds-stats four"><div title="${one ? 'Days in a row done' : 'Days in a row with every scheduled habit done'}"><span>${one ? 'Streak' : 'Perfect days'}</span><b>${ps.current}d</b></div><div><span>Best run</span><b>${ps.max}d</b></div><div><span>Last 30 days</span><b>${pctS(consistency(f, 30))}</b></div><div><span>Check-ins</span><b>${st.total}</b></div></div>
        <div class="hb-ct" style="margin-top:18px"><b>Weekly completion</b><span>last 12 weeks</span></div>${hbChart(f)}</section>`;
    return h + '</div>';
  };

  /* habit detail: today's time, the habit's own graph, a day panel to correct any past day (done + time) */
  function openHabitDetail(id) {
    ui.hSel = null;
    openSheet(() => {
      const x0 = state.habits[id]; if (!x0 || x0.deleted) return null;
      const x = x0.status === 'archived' ? Object.assign({}, x0, { status: 'active' }) : x0; // archived: stats as they were, not "nothing expected"
      const st = C.habitStreaks(state, [x], T()), sk = ui.hSel && ui.hSel.id === id ? ui.hSel.k : null;
      let panel = '';
      if (sk) {
        const t = C.fromDayKey(sk), on = !!C.habitLog(state, x.id, sk);
        panel = `<div class="hb-dp"><div class="hb-dp-h"><b>${esc(dLabel(t, { weekday: 'long', day: 'numeric', month: 'long' }))}</b><button class="ds-iconbtn" data-action="hb-sel" data-id="${esc(id)}" data-k="" aria-label="Close day">✕</button></div>
          <button class="hb-dp-done ${on ? 'on' : ''}${popCls(x.id + '|' + sk)}" data-action="hb-toggle" data-id="${esc(id)}" data-k="${sk}"><span class="ds-check ${on ? 'on' : ''}">${I_TICK}</span>${on ? 'Done — tap to undo' : 'Not done — tap to mark done'}</button>
          ${timeBlock('habit:' + x.id, t)}</div>`;
      }
      return `<h2>${esc(x.name)}${x0.status === 'archived' ? ' <span class="hb-tag">Archived</span>' : ''}</h2>${x.desc ? `<p class="ds-desc">${esc(x.desc)}</p>` : ''}
        ${sk === todayKey() ? '' : timeBlock('habit:' + x.id)}
        <div class="ds-stats four" style="margin:0 0 16px"><div><span>Streak</span><b>${st.current}d</b></div><div><span>Best</span><b>${st.max}d</b></div><div><span>30 days</span><b>${pctS(consistency([x], 30))}</b></div><div><span>Total</span><b>${st.total}</b></div></div>
        ${dsHeatmap([x], { action: 'hb-sel', sel: sk, hint: sk ? '' : 'Tap a day to edit it' })}
        ${panel}
        <div class="ds-two" style="margin-top:16px"><button class="btn" data-action="habit-sheet" data-id="${esc(id)}">Edit</button>
          <button class="btn ghost" data-action="hb-archive" data-id="${esc(id)}">${x0.status === 'archived' ? 'Restore' : 'Archive'}</button></div>`;
    });
    requestAnimationFrame(() => document.querySelectorAll('.sheet [data-scroll-end]').forEach(e => { e.scrollLeft = e.scrollWidth; }));
  }
  /* manage: reorder, edit, archive / restore, delete */
  function openHabitManage() {
    openSheet(() => {
      const hs = activeHabits(), ar = archivedHabits();
      return `<h2>Manage habits</h2><p class="ds-note" style="margin:-6px 0 14px">The order here is the order everywhere.</p>
        ${hs.length ? `<ul class="ds-list hb-man">${hs.map((x, i) => `<li class="ds-row"><button class="ds-main" data-action="habit-sheet" data-id="${esc(x.id)}"><span class="ds-title">${esc(x.name)}</span><span class="ds-meta"><span>${esc(schedText(x))}</span></span></button>
          <button class="ds-iconbtn" data-action="hb-move" data-id="${esc(x.id)}" data-dir="-1" ${i ? '' : 'disabled'} aria-label="Move ${esc(x.name)} up"><svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
          <button class="ds-iconbtn" data-action="hb-move" data-id="${esc(x.id)}" data-dir="1" ${i < hs.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(x.name)} down"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>
          <button class="btn sm ghost" data-action="hb-archive" data-id="${esc(x.id)}">Archive</button></li>`).join('')}</ul>` : '<p class="ds-note">No active habits.</p>'}
        <button class="btn primary block" style="margin-top:14px" data-action="habit-new">New habit</button>
        ${hs.length + ar.length ? `<button class="btn ghost danger block" style="margin-top:8px" data-action="hb-delete-all">Delete all habits</button>` : ''}
        ${ar.length ? `<div class="ds-section">Archived <span class="n">${ar.length}</span></div><ul class="ds-list hb-man">${ar.map(x => `<li class="ds-row"><button class="ds-main" data-action="habit-detail" data-id="${esc(x.id)}"><span class="ds-title">${esc(x.name)}</span><span class="ds-meta"><span>${C.habitLogs(state, x.id).length} check-ins kept</span></span></button>
          <button class="btn sm ghost" data-action="hb-archive" data-id="${esc(x.id)}">Restore</button><button class="btn sm ghost danger" data-action="calm-delete" data-id="${esc(x.id)}">Delete</button></li>`).join('')}</ul>` : ''}`;
    });
  }
  function schedText(x) {
    const r = routinesOf(x).map(r => (ROUTINES.find(z => z[0] === r) || [])[1]).filter(Boolean).join(', ') || 'Anytime';
    const days = x.type === 'weekdays' ? [1, 2, 3, 4, 5, 6, 0].filter(d => (x.days || []).includes(d)).map(d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join(' ') : 'Every day';
    return days;
  }

  /* ----- Dashboard: one look at both sections ----- */
  function gymSummary() { try { const x = JSON.parse(localStorage.getItem('pl:summary')); return x && x.date === todayKey() ? x : x ? Object.assign(x, { stale: true }) : null; } catch (e) { return null; } }
  const ICO_T = '<svg viewBox="0 0 24 24"><path d="m4 6.5 2 2 3.5-3.5M4 15.5l2 2 3.5-3.5M13 7h7M13 16h7"/></svg>';
  const ICO_G = '<svg viewBox="0 0 24 24"><path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/></svg>';
  const kgf = (v, d) => v == null ? '—' : v.toFixed(d == null ? 1 : d).replace('.', ',');
  VIEWS.dash = function () {
    const now = T(), hour = new Date(now).getHours(), tt = C.todayTasks(state, now), hb = todaysHabits(), hDone = hb.filter(x => C.habitLog(state, x.h.id, todayKey())).length;
    const ev = C.agenda(state, now, C.addDays(C.startOfDay(now), 1)).filter(e => !e.allDay && e.end > now)[0];
    const ds = C.dayStats(state, now, null, now), g = gymSummary();
    if (!g) setTimeout(ensureGym, 800); // warm the Gym section so its overview appears
    const greet = hour < 6 ? 'Good night.' : hour < 12 ? 'Good morning.' : hour < 18 ? 'Good afternoon.' : 'Good evening.';
    const gymToday = !g || g.stale ? null : g.trained === false ? 'Rest day' : g.setsDone || g.sets ? (g.trainType || 'Workout') : g.trainType ? g.trainType : null;
    const line = [tt.total ? `${tt.total - tt.done} task${tt.total - tt.done === 1 ? '' : 's'} left` : '', hb.length ? `${hb.length - hDone} habit${hb.length - hDone === 1 ? '' : 's'} to go` : '', gymToday ? gymToday.toLowerCase() === 'rest day' ? 'rest day' : gymToday + ' day' : ''].filter(Boolean).join(' · ');
    const dur = ms => { const m = Math.round(ms / 60000); return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };
    let h = `<div class="dash">
      <button class="calm-back" data-action="calm-enter">‹ Simple view</button>
      <header class="dash-hello"><div class="dash-date">${esc(new Date(now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase())}</div><h1>${greet}</h1>${line ? `<p>${esc(line)}</p>` : ''}</header>
      <div class="space-grid">
        <button class="space-card sc-tasks" data-action="space" data-space="tasks" style="--sc:var(--accent)">
          <div class="sc-head"><span class="sc-ico">${ICO_T}</span><span class="sc-name">Tasks</span><span class="sc-go">›</span></div>
          <div class="sc-big">${tt.total ? `${tt.done}<small>/${tt.total}</small>` : tt.list.length ? tt.list.length + '<small> open</small>' : '0'}</div>
          <div class="sc-cap">${tt.total ? 'DUE TODAY, DONE' : 'TASKS'}${tt.overdue ? ` · <span class="down">${tt.overdue} OVERDUE</span>` : ''}</div>
          <div class="sc-rows">
            <div><span>NEXT</span><b>${ev ? esc(fmtTime(ev.start) + ' ' + ev.title) : 'Nothing scheduled'}</b></div>
            <div><span>HABITS</span><b>${hb.length ? `${hDone}/${hb.length} today` : '—'}</b></div>
            <div><span>FOCUS</span><b>${ds.focus ? dur(ds.focus) : '—'}</b></div></div>
        </button>
        ${g && g.mode === 'simple' ? `<button class="space-card sc-gym" data-action="space" data-space="gym" style="--sc:var(--c-study)">
          <div class="sc-head"><span class="sc-ico">${ICO_G}</span><span class="sc-name">Gym</span><span class="sc-go">›</span></div>
          <div class="sc-big">${g.weight ? `${kgf(g.weight.trend)}<small> kg</small>` : '<span class="faint">—</span>'}</div>
          <div class="sc-cap">TREND WEIGHT${g.weight && g.weight.rate != null ? ` · ${(g.weight.rate * 7 >= 0 ? '+' : '−') + kgf(Math.abs(g.weight.rate * 7), 2)} KG/WK` : ''}</div>
          <div class="sc-rows">
            <div><span>STEPS</span><b>${g.stale ? '<span class="faint">not logged</span>' : g.steps != null ? Math.round(g.steps).toLocaleString('nl-NL') + ' today' : '<span class="faint">not logged</span>'}${g.stepsAvg != null ? ` <em>· ${Math.round(g.stepsAvg).toLocaleString('nl-NL')} avg</em>` : ''}</b></div>
            <div><span>CARDIO</span><b>${g.cardio.goal ? `${g.cardio.n}/${g.cardio.goal} this week` : g.cardio.n + ' this week'}</b></div>
            <div><span>CALORIES</span><b>${g.kc7 && g.kc7.of ? `${g.kc7.hit}/${g.kc7.of} target hit` : '—'}${!g.stale && g.kcal ? ` <em>· today ${g.kcal === 'yes' ? '✓' : '✗'}</em>` : ''}</b></div></div>
        </button>` : `<button class="space-card sc-gym" data-action="space" data-space="gym" style="--sc:var(--c-study)">
          <div class="sc-head"><span class="sc-ico">${ICO_G}</span><span class="sc-name">Gym</span><span class="sc-go">›</span></div>
          <div class="sc-big">${gymToday ? esc(gymToday) : '<span class="faint">—</span>'}</div>
          <div class="sc-cap">${!g ? 'OPEN GYM TO LOAD' : g.stale ? 'NOTHING LOGGED TODAY' : g.sets ? `TODAY · ${g.setsDone}/${g.sets} SETS LOGGED` : g.trained === false ? 'TODAY · RECOVERY' : 'TODAY · NOT LOGGED YET'}</div>
          <div class="sc-rows">
            <div><span>WEIGHT</span><b>${g && g.weight ? `${kgf(g.weight.trend)} kg${g.weight.rate != null ? ` <em>${(g.weight.rate * 7 >= 0 ? '+' : '−') + kgf(Math.abs(g.weight.rate * 7), 2)}/wk</em>` : ''}` : '—'}</b></div>
            <div><span>CARDIO</span><b>${g && g.cardio.goal ? `${g.cardio.n}/${g.cardio.goal} this week` : g ? g.cardio.min + ' min this week' : '—'}</b></div>
            <div><span>SLEEP</span><b>${g && !g.stale && (g.sleep.score != null || g.sleep.h != null) ? [g.sleep.score != null ? g.sleep.score + '/100' : '', g.sleep.h != null ? kgf(g.sleep.h) + ' h' : ''].filter(Boolean).join(' · ') : '<span class="faint">not logged</span>'}</b></div></div>
        </button>`}
      </div>`;
    const simple = !g || g.mode === 'simple';
    h += `<div class="dash-quick">
      <button class="dq" data-action="new-task">${ICON.plus}<span>Task</span></button>
      ${simple ? `<button class="dq" data-action="gym-do" data-fn="weight"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9.5a4 4 0 0 1 6 0M12 9.5l1.2-1.6"/></svg><span>Weight</span></button>
      <button class="dq" data-action="gym-do" data-fn="kcal"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg><span>Calories</span></button>`
      : `<button class="dq" data-action="gym-checkin"><svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg><span>Check-in</span></button>
      <button class="dq" data-action="space" data-space="gym" data-sub="training">${ICO_G}<span>Workout</span></button>`}
      <button class="dq" data-action="goto" data-view="habits"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/></svg><span>Habits</span></button></div>`;
    // rules I live by — they apply to both sections
    const rules = C.liveRules(state);
    h += rules.length ? `<div class="card glass rules" data-action="open-rules"><div class="row between"><div class="card-t">RULES I LIVE BY</div><span class="faint small">EDIT ›</span></div>
      <ol class="rules-l">${rules.map((r, i) => `<li><span class="rn">${String(i + 1).padStart(2, '0')}</span><span>${esc(r.text)}</span></li>`).join('')}</ol></div>`
      : `<button class="card glass rules empty" data-action="open-rules"><span class="card-t">RULES I LIVE BY</span><span class="faint small">+ WRITE YOUR RULES</span></button>`;

    return h + '</div>';
  };
  VIEWS.profile = function () {
    const g = gymSummary(), on = Auth.valid(), ever = Auth.everConnected();
    const row = (action, title, sub, extra) => `<button class="pf-row" data-action="${action}" ${extra || ''}><div class="grow"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div><span class="faint">›</span></button>`;
    return `<div class="dash">
      <header class="dash-hello"><div class="dash-date">ACCOUNT</div><h1>Profile</h1><p>One sign-in and one place for the settings of both sections.</p></header>
      <div class="pf-card">
        <div class="pf-acc"><span class="dot ${on ? 'on' : ever ? 'err' : ''}"></span><div class="grow"><b>Google</b><span>${on ? 'Signed in · Tasks and Gym sync through your own Drive' : ever ? 'Session expired — sign in again to resume sync' : 'Not signed in · data stays on this device'}</span></div></div>
        <div class="pf-sync"><div><span>TASKS</span><b>${esc($('#syncStatus') ? $('#syncStatus').textContent : '')}</b></div><div><span>GYM</span><b>${g ? (g.synced ? 'Syncing with Drive' : 'This device only') : '—'}</b></div></div>
        ${on ? `<button class="btn ghost block" data-action="sign-out">Sign out</button>` : `<button class="btn primary block" data-action="welcome-google">${ever ? 'Sign in again' : 'Continue with Google'}</button>`}
      </div>
      <div class="pf-sec">START SCREEN</div>
      <div class="pf-list">${localStorage.getItem('orbit:calm') === '0' ? row('calm-enter', 'Open in simple view', 'Only Morning, Evening and Gym checklists') : row('calm-off', 'Open on the full dashboard', 'Now: simple view with Morning, Evening, Gym')}</div>
      <div class="pf-sec">TASKS</div>
      <div class="pf-list">${row('tasks-settings', 'Settings', 'Calendars, categories, week start, sign-in method')}${row('goto', 'Subjects, exams & analytics', '', 'data-view="more"')}${row('open-rules', 'Rules I live by', C.liveRules(state).length + ' rules')}</div>
      <div class="pf-sec">GYM</div>
      <div class="pf-list">${row('space', 'Settings & data', 'Targets, exercises, backup, export', 'data-space="gym" data-sub="more"')}${row('gym-checkin', 'Daily check-in', 'Weight, sleep, Garmin score, training')}</div>
      <p class="pf-fine">Orbit keeps your data on this device and, when signed in, in a private app folder in your own Google Drive. No passwords or secrets are stored in the app.</p>
    </div>`;
  };

  VIEWS.home = function () {
    const now = T(), wso = state.settings.weekStartsOn, wStart = ws(now), dStart = C.startOfDay(now), dEnd = C.addDays(dStart, 1);
    const cat = ui.statCat || null, g = C.growth(state, now), today = C.dayStats(state, now, null, now), wk = C.weekStats(state, wStart, null, now, wso);
    const tt = C.todayTasks(state, now);
    const H1 = x => (x / H).toFixed(1);
    let h = '';

    if (!Auth.configured()) h += `<div class="card glass"><div class="card-t">CALENDAR NOT CONFIGURED</div><div class="btns"><button class="btn sm" data-action="setup-help">Setup guide</button></div></div>`;
    else if (!Auth.valid() && !Auth.everConnected()) h += `<div class="card glass"><div class="card-t">GET STARTED</div><div class="small muted" style="margin:6px 0 0">Connect Google Calendar to import your events and sync between devices.</div><div class="btns"><button class="btn primary" data-action="connect">${ICON.cal} Connect Google</button></div></div>`;
    if (state.timer) h += `<div class="card glass timercard"><div class="row between"><div><div class="card-t">${state.timer.kind === 'task' ? 'WORKING ON' : 'STUDYING'} · ${esc(timerLabel().toUpperCase())}</div><div class="timer-big" id="timerBig">${timerText()}</div></div>
      <div class="row"><button class="btn sm ghost" data-action="timer-discard">✕</button><button class="btn primary" data-action="timer-stop">${ICON.stop} STOP</button></div></div></div>`;

    // A · orientation
    const hr = new Date(now).getHours(), greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    const todayEv = C.agenda(state, dStart, dEnd).filter(e => !e.allDay);
    const cur = todayEv.filter(e => e.start <= now && e.end > now)[0], next = todayEv.filter(e => e.start > now)[0];
    const inMin = ms => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : ''); };
    const evChip = (e, lbl) => `<span class="ochip" data-action="${e.category === 'study' ? 'open-block' : 'open-event'}" data-key="${esc(e.key)}"><i style="background:${esc(CAT[e.category].color)}"></i>${lbl} ${esc(e.title)}</span>`;
    h += `<div class="hello"><div class="hello-date">${esc(fmtDate(now, { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase())} · WK ${weekNo(now)}</div>
      <div class="hello-t">${greet}${state.settings.name ? ', ' + esc(state.settings.name) : ''}.</div>
      <div class="hello-s">${today.study ? `<b>${H1(today.study)}h</b> studied` : 'No study logged yet'} · <b>${tt.done}/${tt.total}</b> tasks today</div>
      ${cur || next ? `<div class="ochips">${cur ? evChip(cur, 'NOW · until ' + fmtTime(cur.end) + ' ·') : ''}${next ? evChip(next, fmtTime(next.start) + ' (in ' + inMin(next.start - now) + ') ·') : ''}</div>` : ''}</div>`;

    // C · overview
    const prevToday = C.dayStats(state, C.addDays(now, -7), null, now);
    const wDelta = wk.prev.productive ? (wk.total.productive - wk.prev.productive) / wk.prev.productive : null;
    h += `<div class="overview">
      <div class="ov glass" data-action="stat-open" data-what="day"><span class="ov-l">STUDY TODAY</span><b>${H1(today.study)}<small>h</small></b><span class="ov-s">${wk.avgStudy ? 'AVG ' + H1(wk.avgStudy) + 'h/DAY' : 'TRACK WITH THE TIMER'}</span></div>
      <div class="ov glass" data-action="stat-open" data-what="day"><span class="ov-l">PRODUCTIVE</span><b>${H1(today.productive)}<small>h</small></b><span class="ov-s">STUDY ${H1(today.study)} · TASKS ${H1(today.task)}${today.school ? ' · SCHOOL ' + H1(today.school) : ''}</span></div>
      <div class="ov glass" data-action="goto" data-view="tasks"><span class="ov-l">TASKS TODAY</span><b>${today.done}<small>/${today.done + today.remaining}</small></b><span class="ov-s">${today.remaining ? today.remaining + ' REMAINING' : 'ALL CLEAR'}</span></div>
      <div class="ov glass" data-action="stat-open" data-what="week"><span class="ov-l">THIS WEEK</span><b>${H1(wk.total.productive)}<small>h</small></b><span class="ov-s">${wDelta == null ? 'FIRST WEEK OF DATA' : `<span class="${wDelta >= 0 ? 'up' : 'dn'}">${wDelta >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(wDelta * 100))}%</span> VS LAST WEEK`}</span></div>
    </div>`;

    // D · statistics
    const tab = ui.statTab || 'week';
    h += `<div class="section-t">STATISTICS</div><div class="card glass stats-card">
      <div class="seg">${[['day', 'TODAY'], ['week', 'WEEK'], ['month', 'MONTH']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-action="stat-tab" data-t="${k}">${l}</button>`).join('')}</div>
      <div class="chips">${[[null, 'ALL'], ...cats().map(c => [c.id, c.label.toUpperCase()])].map(([k, l]) => `<button class="chip ${cat === k ? 'on' : ''}" data-action="stat-cat" data-c="${esc(k || '')}">${esc(l)}</button>`).join('')}</div>
      ${statsBody(tab, cat, now)}</div>`;

    // E · task progressor
    const wt = C.weekTasks(state, wStart, now), wDone = C.tasksDoneIn(state, wStart, C.addDays(wStart, 7)).length;
    const goals = C.manualTasks(state).filter(t => !t.completed && t.steps.length && t.progress > 0).sort((a, b) => b.progress - a.progress).slice(0, 2);
    const exams = C.upcomingExams(state, now).slice(0, 1);
    const r = 26, c2 = 2 * Math.PI * r;
    h += `<div class="section-t">TASKS</div><div class="card glass taskprog" data-action="goto" data-view="tasks">
      <div class="tp-top"><div class="tp-ring"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" class="trk"/><circle cx="32" cy="32" r="${r}" class="val" stroke-dasharray="${c2}" stroke-dashoffset="${c2 * (1 - wt.pct / 100)}"/></svg><b>${wt.pct}%</b></div>
        <div class="tp-nums"><div><b>${today.done}</b><span>DONE TODAY</span></div><div><b>${wDone}</b><span>DONE THIS WEEK</span></div><div><b class="${tt.overdue ? 'down' : ''}">${tt.overdue || tt.list.length}</b><span>${tt.overdue ? 'OVERDUE' : 'OPEN'}</span></div></div></div>
      ${goals.length || exams.length ? `<div class="tp-goals"><div class="faint small" style="letter-spacing:.08em">IN PROGRESS</div>${goals.map(t => `<div class="tp-g"><span class="ell">${esc(t.title)}</span><div class="progress"><span style="width:${Math.round(t.progress * 100)}%"></span></div><span class="faint">${Math.round(t.progress * 100)}%</span></div>`).join('')}${exams.map(e => { const p = C.examProgress(e); return `<div class="tp-g"><span class="ell">${esc(e.name)} · T−${C.daysUntil(e.date, now)}d</span><div class="progress"><span style="width:${p.pct}%;background:var(--c-personal)"></span></div><span class="faint">${p.pct}%</span></div>`; }).join('')}</div>` : ''}
      <div class="tp-foot faint small">OPEN TASK MANAGER ›</div></div>`;

    // F · habits (chips) + shortcuts
    const th = todaysHabits();
    if (th.length) h += `<div class="section-t" data-action="goto" data-view="habits" style="cursor:pointer">HABITS <span class="faint">${th.filter(x => C.habitLog(state, x.h.id, todayKey())).length}/${th.length}</span><span class="grow"></span></div>
      <div class="hchips">${th.map(x => { const d = !!C.habitLog(state, x.h.id, todayKey()); return `<button class="hchip ${d ? 'on' : ''}" data-action="habit-check" data-id="${esc(x.h.id)}" data-hrow="${esc(x.h.id)}" style="--hc:${esc(catColor(x.h.category))}"><i>${d ? '✓' : ''}</i>${esc(x.h.name)}</button>`; }).join('')}</div>`;
    const qs = C.liveQuits(state);
    if (qs.length) h += `${th.length ? '' : '<div class="section-t">QUITTING</div>'}<div class="qchips">${qs.map(q => `<button class="qchip" data-action="open-quit" data-id="${esc(q.id)}"><span class="faint">${esc(q.name.toUpperCase())}</span><b data-since="${q.since}">${fmtElapsed(T() - q.since)}</b></button>`).join('')}</div>`;
    const due = C.liveHabits(state).find(x => C.autoCheckDue(state, x, now, wso));
    if (due) h += `<div class="card glass prompt"><div class="card-t" style="color:var(--accent)">ORBIT NOTICED</div><div class="small" style="margin-top:4px">“${esc(due.name)}” has been consistent for 3+ weeks. It might be a habit now.</div><div class="btns"><button class="btn sm primary" data-action="auto-check" data-id="${esc(due.id)}">CHECK (30 SEC)</button><button class="btn sm ghost" data-action="auto-later" data-id="${esc(due.id)}">LATER</button></div></div>`;
    else if (C.inboxReviewDue(state, now)) h += reviewBanner(C.liveInbox(state, 'open').length);
    h += `<div class="shortcuts">
      <button class="sc glass" data-action="focus-start">${ICON.play}<span>FOCUS</span></button>
      <button class="sc glass" data-action="new-task">${ICON.plus}<span>TASK</span></button>
      <button class="sc glass" data-action="goto" data-view="calendar">${ICON.cal}<span>CALENDAR</span></button>
      <button class="sc glass" data-action="goto" data-view="inbox"><svg viewBox="0 0 24 24"><path d="M3 13.5 5.5 5h13l2.5 8.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13.5h5l1.5 2.5h5l1.5-2.5h5"/></svg><span>INBOX</span></button></div>`;
    return h;
  };

  /* ----- Home statistics ----- */
  const KIND_COL = { study: C.STUDY_COLOR, task: '#94a3b8', school: '#60a5fa' };
  function statsBody(tab, cat, now) {
    const wso = state.settings.weekStartsOn, H1 = x => (x / H).toFixed(1);
    const legend = keys => `<div class="legend">${keys.map(k => `<span><span class="dotc" style="background:${KIND_COL[k]}"></span>${k === 'task' ? 'TASK TIME' : k.toUpperCase()}</span>`).join('')}</div>`;
    const kinds = !cat ? ['study', 'task', 'school'] : cat === 'study' ? ['study'] : cat === 'school' ? ['task', 'school'] : ['task'];
    if (tab === 'day') {
      const d = C.dayStats(state, now, cat, now), max = Math.max(d.study, d.task, d.school, 1);
      const row = (k, v) => `<div class="kbar"><span>${k === 'task' ? 'TASK TIME' : k.toUpperCase()}</span><div class="progress"><span style="width:${v / max * 100}%;background:${KIND_COL[k]}"></span></div><b>${H1(v)}h</b></div>`;
      return `${kinds.map(k => row(k, d[k])).join('')}
        <div class="statgrid"><div><span>PRODUCTIVE</span><b>${H1(d.productive)}h</b></div><div><span>TASKS DONE</span><b>${d.done}</b></div><div><span>REMAINING</span><b>${d.remaining}</b></div></div>
        <button class="btn sm ghost block" data-action="day-detail" data-d="${C.startOfDay(now)}">DAY DETAILS ›</button>`;
    }
    if (tab === 'week') {
      const w = C.weekStats(state, ws(now), cat, now, wso), max = Math.max(1, ...w.days.map(d => kinds.reduce((a, k) => a + d[k], 0))) / H;
      const top = max <= 2 ? 2 : Math.ceil(max / 2) * 2, Wd = 340, Hh = 150, pl = 22, pb = 20, bw = (Wd - pl) / 7;
      let svg = `<svg class="wchart" viewBox="0 0 ${Wd} ${Hh}" role="img" aria-label="Hours per day this week">`;
      for (let i = 0; i <= 2; i++) { const y = Hh - pb - (Hh - pb - 6) * i / 2; svg += `<line x1="${pl}" x2="${Wd}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.06)"/><text x="${pl - 5}" y="${y + 3}" text-anchor="end">${top * i / 2}</text>`; }
      w.days.forEach((d, i) => {
        const x = pl + i * bw + bw * .2, bwi = bw * .6; let y = Hh - pb; const isToday = d.day === C.startOfDay(now), future = d.day > now;
        svg += `<g class="wbar-g" data-action="day-detail" data-d="${d.day}"><rect x="${pl + i * bw}" y="0" width="${bw}" height="${Hh}" fill="transparent"/>`;
        for (const k of kinds) { const hh = (Hh - pb - 6) * (d[k] / H) / top; if (hh > 0) { y -= hh; svg += `<rect x="${x}" y="${y}" width="${bwi}" height="${hh}" rx="1.5" fill="${KIND_COL[k]}"/>`; } }
        if (y === Hh - pb && !future) svg += `<rect x="${x}" y="${Hh - pb - 1}" width="${bwi}" height="1" fill="#2f343b"/>`;
        svg += `<text x="${pl + i * bw + bw / 2}" y="${Hh - 5}" text-anchor="middle" class="${isToday ? 'today' : ''}">${esc(fmtDate(d.day, { weekday: 'short' }).slice(0, 2).toUpperCase())}</text></g>`;
      });
      svg += '</svg>';
      const dp = (a, b) => b ? `<span class="${a >= b ? 'up' : 'dn'}">${a >= b ? '▲' : '▼'}${Math.abs(Math.round((a - b) / b * 100))}%</span>` : '<span class="faint">—</span>';
      return `${svg}${legend(kinds)}<div class="small faint" style="margin-top:2px">TAP A DAY FOR DETAILS</div>
        <div class="statgrid four">
          ${cat && cat !== 'study' ? '' : `<div><span>STUDY</span><b>${H1(w.total.study)}h</b><small>${dp(w.total.study, w.prev.study)}</small></div>`}
          <div><span>PRODUCTIVE</span><b>${H1(w.total.productive)}h</b><small>${dp(w.total.productive, w.prev.productive)}</small></div>
          ${cat === 'study' ? '' : `<div><span>TASKS DONE</span><b>${w.total.done}</b><small>${dp(w.total.done, w.prev.done)}</small></div>`}
          ${cat && cat !== 'study' ? '' : `<div><span>AVG STUDY/DAY</span><b>${H1(w.avgStudy)}h</b><small class="faint">${w.elapsed} DAYS</small></div>`}
        </div><div class="small faint" style="margin-top:8px">VS LAST WEEK · 4-WEEK AVG PRODUCTIVE ${H1(w.avg4Productive)}h</div>
        <button class="btn sm ghost block" data-action="week-detail" style="margin-top:8px">WEEK BREAKDOWN ›</button>`;
    }
    const m = C.monthStats(state, now, cat, now, wso), maxW = Math.max(1, ...m.weeks.map(x => x.productive)) / H;
    const Wd = 340, Hh = 120, pl = 22, pb = 18, top = maxW <= 4 ? 4 : Math.ceil(maxW / 4) * 4;
    const X = i => pl + 6 + i * ((Wd - pl - 12) / 11), Y = v => Hh - pb - (Hh - pb - 6) * (v / H) / top;
    const lineP = m.weeks.map((x, i) => `${X(i)},${Y(x.productive)}`).join(' '), lineS = m.weeks.map((x, i) => `${X(i)},${Y(x.study)}`).join(' ');
    let svg = `<svg class="wchart" viewBox="0 0 ${Wd} ${Hh}" role="img" aria-label="12-week trend">`;
    for (let i = 0; i <= 2; i++) { const y = Hh - pb - (Hh - pb - 6) * i / 2; svg += `<line x1="${pl}" x2="${Wd}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.06)"/><text x="${pl - 5}" y="${y + 3}" text-anchor="end">${top * i / 2}</text>`; }
    svg += `<polyline points="${lineP}" fill="none" stroke="#e6e8eb" stroke-width="1.6" opacity=".8"/>${cat && cat !== 'study' ? '' : `<polyline points="${lineS}" fill="none" stroke="${C.STUDY_COLOR}" stroke-width="2"/>`}`;
    m.weeks.forEach((x, i) => { if (i % 3 === 2 || i === 11) svg += `<text x="${X(i)}" y="${Hh - 4}" text-anchor="middle">${esc(fmtDate(x.ws, { day: 'numeric', month: 'numeric' }))}</text>`; });
    svg += '</svg>';
    return `<div class="statgrid"><div><span>HOURS INVESTED</span><b>${H1(m.total.productive)}h</b><small class="faint">THIS MONTH</small></div>
        <div><span>CONSISTENCY</span><b>${m.consistency == null ? '—' : Math.round(m.consistency * 100) + '%'}</b><small class="faint">${m.active}/${m.elapsed} ACTIVE DAYS</small></div>
        <div><span>${cat && cat !== 'study' ? 'TASKS DONE' : 'STUDY'}</span><b>${cat && cat !== 'study' ? m.total.done : H1(m.total.study) + 'h'}</b><small class="faint">THIS MONTH</small></div></div>
      <div class="small faint" style="margin:10px 0 4px">12-WEEK TREND · HOURS PER WEEK</div>${svg}
      <div class="legend"><span><span class="dotc" style="background:#e6e8eb"></span>PRODUCTIVE</span>${cat && cat !== 'study' ? '' : `<span><span class="dotc" style="background:${C.STUDY_COLOR}"></span>STUDY</span>`}</div>
      <div class="small faint" style="margin-top:6px">ACTIVE DAY = 15+ FOCUSED MINUTES, A COMPLETED TASK OR A HABIT.</div>`;
  }
  function openDayDetail(day) {
    openSheet(() => {
      const d0 = C.startOfDay(+day), d1 = C.addDays(d0, 1), st = C.dayStats(state, d0, null, T()), H1 = x => (x / H).toFixed(1);
      const sess = C.liveSessions(state).filter(x => x.end > d0 && x.start < d1).sort((a, b) => a.start - b.start);
      const done = C.tasksDoneIn(state, d0, d1);
      const school = C.agenda(state, d0, d1).filter(e => e.category === 'school' && !e.allDay);
      return `<h2>${esc(fmtDate(d0, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>
        <div class="statgrid four"><div><span>STUDY</span><b>${H1(st.study)}h</b></div><div><span>TASK TIME</span><b>${H1(st.task)}h</b></div><div><span>SCHOOL</span><b>${H1(st.school)}h</b></div><div><span>PRODUCTIVE</span><b>${H1(st.productive)}h</b></div></div>
        <h3>SESSIONS</h3>${sess.length ? `<div class="list">${sess.map(x => { const k = C.sessionKind(x), t = k === 'task' ? state.tasks[String(x.taskRef).slice(5)] : null; return `<div class="item" data-action="open-session" data-id="${esc(x.id)}"><span class="bar" style="background:${KIND_COL[k]}"></span><div class="grow"><div class="title">${esc(t ? t.title : subjName(x.subjectId))}</div><div class="sub">${k === 'task' ? 'TASK TIME' : 'STUDY'} · ${fmtTime(x.start)}–${fmtTime(x.end)}</div></div><b>${fmtDur(x.end - x.start)}</b></div>`; }).join('')}</div>` : '<div class="small faint">No tracked sessions.</div>'}
        <h3>TASKS COMPLETED (${done.length})</h3>${done.length ? `<div class="list">${done.map(t => `<div class="item" data-action="open-task" data-id="${esc(t.id)}"><span class="bar" style="background:${esc(catColor(C.taskCategory(state, t)))}"></span><div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">${tag(C.taskCategory(state, t))} ${fmtTime(t.completedAt)}</div></div></div>`).join('')}</div>` : '<div class="small faint">None.</div>'}
        ${school.length ? `<h3>SCHOOL</h3><div class="small muted">${school.map(e => `${fmtTime(e.start)}–${fmtTime(e.end)} ${esc(e.title)}`).join('<br>')}</div>` : ''}
        <div class="btns"><button class="btn sm" data-action="log-session">${ICON.plus} LOG STUDY</button></div>`;
    });
  }
  function openWeekDetail() {
    openSheet(() => {
      const now = T(), w = C.weekStats(state, ws(now), ui.statCat || null, now, state.settings.weekStartsOn), H1 = x => (x / H).toFixed(1);
      return `<h2>Week ${weekNo(now)}${ui.statCat ? ' · ' + esc(catOf(ui.statCat).label) : ''}</h2>
        <div class="card ledger"><table><thead><tr><th>DAY</th><th class="r">STUDY</th><th class="r">TASK</th><th class="r">SCHOOL</th><th class="r">DONE</th></tr></thead><tbody>
        ${w.days.map(d => `<tr data-action="day-detail" data-d="${d.day}" style="cursor:pointer"><td>${esc(fmtDate(d.day, { weekday: 'short', day: 'numeric' }).toUpperCase())}</td><td class="r">${H1(d.study)}</td><td class="r">${H1(d.task)}</td><td class="r">${H1(d.school)}</td><td class="r">${d.done}</td></tr>`).join('')}
        <tr><td><b>TOTAL</b></td><td class="r b">${H1(w.total.study)}</td><td class="r b">${H1(w.total.task)}</td><td class="r b">${H1(w.total.school)}</td><td class="r b">${w.total.done}</td></tr>
        <tr><td class="faint">LAST WEEK</td><td class="r faint">${H1(w.prev.study)}</td><td class="r faint">${H1(w.prev.task)}</td><td class="r faint">${H1(w.prev.school)}</td><td class="r faint">${w.prev.done}</td></tr></tbody></table></div>
        <div class="small faint">Study = tracked study sessions. Task time = time tracked on tasks. School = school hours in your calendar that have passed. Productive = all three.</div>
        <div class="btns"><button class="btn sm" data-action="goto" data-view="analytics">FULL ANALYTICS ›</button></div>`;
    });
  }
  function openFocusStart() {
    const subs = subjects(), open = C.manualTasks(state).filter(t => !t.completed).sort((a, b) => (a.due || 9e15) - (b.due || 9e15)).slice(0, 12);
    openSheet(`<h2>Start focus</h2><div class="small muted" style="margin-top:-8px">Study time and task time are tracked separately.</div>
      <h3>STUDY · SUBJECT</h3><div class="row"><select id="focusSubject" class="grow"><option value="">${subs.length ? 'Choose subject…' : 'No subject'}</option>${subs.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select><button class="btn primary" data-action="focus-study">${ICON.play} STUDY</button></div>
      <h3>WORK ON A TASK</h3>${open.length ? `<div class="list">${open.map(t => `<div class="item" data-action="task-timer-close" data-id="${esc(t.id)}"><span class="bar" style="background:${esc(catColor(C.taskCategory(state, state.tasks[t.id])))}"></span><div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">${t.due ? 'due ' + esc(dueLabel(t.due)) : 'no deadline'}${t.steps.length ? ' · ' + Math.round((t.progress || 0) * 100) + '%' : ''}</div></div>${ICON.play}</div>`).join('')}</div>` : '<div class="small faint">No open tasks.</div>'}`);
  }

  /* ----- Calendar ----- */
  VIEWS.calendar = function () {
    const m = ui.calMode, d = ui.calDate, now = T();
    let h = `<div class="seg">${['day', 'week', 'month', 'upcoming'].map(x => `<button class="${m === x ? 'on' : ''}" data-action="cal-mode" data-mode="${x}">${x.toUpperCase()}</button>`).join('')}</div>`;
    let from, to, label;
    if (m === 'day') { from = C.startOfDay(d); to = C.addDays(from, 1); label = fmtDate(from, { weekday: 'short', day: '2-digit', month: 'short' }); }
    else if (m === 'week') { from = ws(d); to = C.addDays(from, 7); label = 'WK ' + weekNo(from) + ' · ' + fmtDate(from, { day: '2-digit', month: 'short' }) + '–' + fmtDate(C.addDays(to, -1), { day: '2-digit', month: 'short' }); }
    else if (m === 'month') { from = C.startOfMonth(d); const e = new Date(from); e.setMonth(e.getMonth() + 1); to = e.getTime(); label = new Date(from).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
    else { from = now; to = C.addDays(C.startOfDay(now), 15); label = 'NEXT 14 DAYS'; }
    if (m !== 'upcoming') h += `<div class="datenav"><button class="icon-btn" data-action="cal-nav" data-dir="-1">${ICON.left}</button><div class="label">${esc(label.toUpperCase())}</div><button class="btn sm" data-action="cal-today">TODAY</button><button class="icon-btn" data-action="cal-nav" data-dir="1">${ICON.right}</button></div>`;

    const blocks = C.studyBlocks(state).filter(b => b.end > from && b.start < to);
    const done = blocks.filter(b => b.completed).length, missed = blocks.filter(b => !b.completed && b.end <= now).length;
    h += `<div class="card summary"><div><span class="faint">STUDY</span><b>${num2(C.plannedMs(state, from, to))}h</b></div>${otherCats().map(c => `<div><span class="faint" style="color:${esc(c.color)}">${esc(c.label.toUpperCase())}</span><b>${num2(C.scheduledMs(state, from, to, c.id))}h</b></div>`).join('')}<div><span class="faint">DONE/MISSED</span><b>${done}<span class="faint">/</span><span class="${missed ? 'down' : ''}">${missed}</span></b></div></div>`;

    const ag = C.agenda(state, from, to);
    if (m === 'day') {
      h += ag.length ? `<div class="list">${ag.map(e => agendaRow(e)).join('')}</div>` : `<div class="card empty-line">NO EVENTS</div>`;
    } else if (m === 'week') {
      for (let i = 0; i < 7; i++) {
        const ds = C.addDays(from, i), de = C.addDays(ds, 1), day = ag.filter(e => e.allDay ? e.start < de && e.end > ds : e.start >= ds && e.start < de);
        const isToday = ds === C.startOfDay(now);
        h += `<div class="group-h ${isToday ? 'today' : ''}"><span data-action="cal-open-day" data-date="${ds}" style="cursor:pointer">${esc(fmtDate(ds, { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase())}${isToday ? ' · TODAY' : ''}</span><span>${day.length ? cats().filter(c => c.id !== state.settings.fallbackCategory).map(c => { const v = C.scheduledMs(state, ds, de, c.id); return v ? `<span style="color:${esc(c.color)}">${esc(c.label.slice(0, 3).toUpperCase())} ${num2(v)}</span>` : ''; }).join(' ') : ''}</span></div>`;
        h += day.length ? `<div class="list">${day.map(e => agendaRow(e)).join('')}</div>` : `<div class="faint small" style="padding:0 4px 4px">—</div>`;
      }
    } else if (m === 'month') {
      const gridStart = ws(from);
      const dows = []; for (let i = 0; i < 7; i++) dows.push(fmtDate(C.addDays(gridStart, i), { weekday: 'narrow' }));
      h += `<div class="card" style="padding:8px"><div class="month">${dows.map(x => `<div class="dow">${esc(x)}</div>`).join('')}`;
      let cur = gridStart;
      const all = C.agenda(state, gridStart, C.addDays(gridStart, 42)).filter(e => !e.allDay);
      while (cur < to || new Date(cur).getDay() !== new Date(gridStart).getDay()) {
        const ce = C.addDays(cur, 1), de = all.filter(e => e.start >= cur && e.start < ce);
        const hrs = cats().filter(c => c.id !== state.settings.fallbackCategory).reduce((a, c) => a + C.scheduledMs(state, cur, ce, c.id), 0);
        h += `<div class="day ${cur < from || cur >= to ? 'out' : ''} ${cur === C.startOfDay(now) ? 'today' : ''}" data-action="cal-open-day" data-date="${cur}"><span>${new Date(cur).getDate()}</span>
          <div class="dots">${de.slice(0, 5).map(e => `<i style="background:${esc(CAT[e.category].color)};${e.category === 'study' && !e.completed && e.end < now ? 'opacity:.4' : ''}"></i>`).join('')}</div>${hrs ? `<span class="hrs">${num2(hrs)}</span>` : ''}</div>`;
        cur = ce;
        if (cur - gridStart > 43 * C.DAY) break;
      }
      h += `</div><div class="legend" style="margin:8px 4px 2px">${cats().map(c => `<span><span class="dotc" style="background:${esc(c.color)}"></span>${esc(c.label.toUpperCase())}</span>`).join('')}<span class="faint">NUMBER = HOURS EXCL. ${esc(CAT[state.settings.fallbackCategory].label)}</span></div></div>`;
    } else {
      const up = ag.filter(e => !e.allDay && e.end > now);
      h += up.length ? `<div class="list">${up.map(e => agendaRow(e, { showDate: true })).join('')}</div>` : `<div class="card empty-line">NOTHING SCHEDULED IN THE NEXT 14 DAYS</div>`;
    }
    if (Auth.valid()) h += `<div class="btns"><button class="btn sm" data-action="sync-now">${ICON.sync} SYNC CALENDAR</button></div>`;
    return h;
  };

  /* ----- Tasks ----- */
  VIEWS.tasks = function () {
    const w = ui.taskWeek, now = T();
    const wt = C.weekTasks(state, w, now);
    const f = ui.taskFilter;
    let items = wt.items.filter(x => f === 'all' ? true : f === 'open' ? !x.completed : f === 'calendar' ? x.kind === 'calendar' : x.kind === f);
    let h = `<div class="datenav"><button class="icon-btn" data-action="task-week" data-dir="-1">${ICON.left}</button><div class="label">${esc(fmtDate(w, { day: 'numeric', month: 'short' }))} – ${esc(fmtDate(C.addDays(w, 6), { day: 'numeric', month: 'short' }))}</div><button class="btn sm" data-action="task-week" data-dir="0">This week</button><button class="icon-btn" data-action="task-week" data-dir="1">${ICON.right}</button></div>`;
    h += `<div class="card"><div class="row between"><div><div class="card-t">Weekly completion</div><div class="big" style="font-size:28px">${wt.pct}%</div></div><div class="muted small" style="text-align:right">${wt.done} of ${wt.total} done</div></div><div class="progress" style="margin-top:10px"><span style="width:${wt.pct}%"></span></div></div>`;
    h += `<div class="chips">${[['all', 'ALL'], ['open', 'OPEN'], ['calendar', 'STUDY BLOCKS'], ['assignment', 'ASSIGNMENTS'], ['revision', 'REVISION'], ...otherCats().map(c => [c.id, c.label.toUpperCase()]), ['other', 'OTHER']].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-action="task-filter" data-f="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
    if (!items.length) {
      h += `<div class="card">${empty('check', wt.total ? 'Nothing matches this filter' : 'No tasks this week', wt.total ? '' : 'Add a task with + or plan study blocks in Google Calendar.')}</div>`;
    } else {
      const groups = new Map();
      for (const x of items) {
        const t = x.kind === 'calendar' ? x.start : x.due;
        const k = t ? C.startOfDay(t) : 'none';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(x);
      }
      const keys = [...groups.keys()].sort((a, b) => a === 'none' ? 1 : b === 'none' ? -1 : a - b);
      for (const k of keys) {
        const g = groups.get(k).sort((a, b) => (a.completed - b.completed) || ((a.start || a.due || 0) - (b.start || b.due || 0)));
        h += `<div class="group-h"><span>${k === 'none' ? 'No deadline' : esc(fmtDate(k, { weekday: 'long', day: 'numeric', month: 'short' }))}</span><span>${g.filter(x => x.completed).length}/${g.length}</span></div>`;
        h += `<div class="list">${g.map(x => x.kind === 'calendar' ? blockItem(x) : taskItem(x)).join('')}</div>`;
      }
    }
    h += `<button class="fab" data-action="new-task" aria-label="Add task">${ICON.plus}</button>`;
    return h;
  };

  /* ----- Subjects ----- */
  VIEWS.subjects = function () {
    const now = T(), w = ws(now), we = C.addDays(w, 7);
    const subs = subjects();
    let h = '';
    if (!subs.length) h += `<div class="card">${empty('book', 'No subjects yet', 'Create your subjects. Add aliases (e.g. "Wiskunde, Math") so calendar events are categorized automatically.')}</div>`;
    else {
      h += `<div class="list">`;
      for (const s of subs) {
        const total = C.actualMs(state, 0, 8.64e15, s.id), week = C.actualMs(state, w, we, s.id), planned = C.plannedMs(state, w, we, s.id);
        const exams = C.upcomingExams(state, now).filter(e => e.subjectId === s.id);
        const open = C.manualTasks(state).filter(t => t.subjectId === s.id && !t.completed).length;
        h += `<div class="item" data-action="open-subject" data-id="${esc(s.id)}" style="padding:14px"><span class="bar" style="background:${esc(s.color)};width:5px"></span>
          <div style="width:40px;height:40px;border-radius:12px;background:${esc(s.color)}22;display:grid;place-items:center;color:${esc(s.color)};font-weight:800;flex:none">${esc(s.name.slice(0, 2).toUpperCase())}</div>
          <div class="grow"><div class="title">${esc(s.name)}</div><div class="sub">${fmtH(week)} this week · ${fmtH(planned)} planned · ${fmtH(total)} total</div>
          <div class="sub">${exams.length ? `<span class="pill indigo">${exams.length} exam${exams.length > 1 ? 's' : ''}</span>` : ''}${open ? `<span class="pill">${open} open task${open > 1 ? 's' : ''}</span>` : ''}</div></div>${ICON.right}</div>`;
      }
      h += `</div>`;
      const unassigned = C.studyBlocks(state).filter(b => !b.subjectId && !b.removed).length;
      if (unassigned) h += `<div class="banner warn" style="margin-top:14px"><div class="grow">${unassigned} calendar study block${unassigned > 1 ? 's have' : ' has'} no subject. Add aliases matching your event titles, or assign them in the event.</div></div>`;
    }
    h += `<button class="fab" data-action="new-subject" aria-label="Add subject">${ICON.plus}</button>`;
    return h;
  };

  /* ----- Exams ----- */
  const ST_LABEL = { not_started: 'Not started', in_progress: 'In progress', revised: 'Revised', needs_revision: 'Needs revision' };
  const ST_COLOR = { not_started: '#2f343b', in_progress: '#a78bfa', revised: '#16c784', needs_revision: '#ffab00' };
  function examBar(p) {
    if (!p.counts) return `<div class="progress"><span style="width:${p.pct}%"></span></div>`;
    return `<div class="progress seg">${['revised', 'needs_revision', 'in_progress', 'not_started'].map(k => p.counts[k] ? `<span style="width:${p.counts[k] / p.total * 100}%;background:${ST_COLOR[k]}"></span>` : '').join('')}</div>`;
  }
  VIEWS.exams = function () {
    const now = T();
    const up = C.upcomingExams(state, now);
    const past = Object.values(state.exams).filter(e => !e.deleted && e.date && e.date < C.startOfDay(now)).sort((a, b) => b.date - a.date);
    let h = '';
    if (up[0]) {
      const e = up[0], dd = C.daysUntil(e.date, now), p = C.examProgress(e);
      h += `<div class="card hero" data-action="open-exam" data-id="${esc(e.id)}" style="cursor:pointer"><div class="card-t">Next exam</div>
        <div class="row between" style="align-items:flex-end;margin-top:6px"><div class="grow"><div style="font-size:20px;font-weight:750">${esc(e.name)}</div><div class="small muted">${esc(subjName(e.subjectId))} · ${esc(fmtDate(e.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</div></div>
        <div style="text-align:right"><div class="big">${dd}</div><div class="small muted">${dd === 0 ? 'today' : dd === 1 ? 'day left' : 'days left'}</div></div></div>
        <div style="margin-top:14px">${examBar(p)}</div><div class="small muted" style="margin-top:6px">${p.pct}% revised${p.total ? ' · ' + p.total + ' topics' : ''}</div></div>`;
    }
    h += `<div class="section-t">Upcoming</div>`;
    h += up.length ? `<div class="list">${up.map(examItem).join('')}</div>` : `<div class="card">${empty('exam', 'No exams scheduled', 'Add an exam with + to track topics and revision progress.')}</div>`;
    if (past.length) {
      h += `<div class="section-t" data-action="toggle-past" style="cursor:pointer">Past exams (${past.length}) ${ui.showPastExams ? '▾' : '▸'}</div>`;
      if (ui.showPastExams) h += `<div class="list">${past.map(examItem).join('')}</div>`;
    }
    h += `<button class="fab" data-action="new-exam" aria-label="Add exam">${ICON.plus}</button>`;
    return h;
  };
  function examItem(e) {
    const p = C.examProgress(e), dd = C.daysUntil(e.date, T());
    return `<div class="item" data-action="open-exam" data-id="${esc(e.id)}" style="flex-direction:column;align-items:stretch;gap:8px"><span class="bar" style="background:${esc(subjColor(e.subjectId))}"></span>
      <div class="row between"><div class="grow"><div class="title">${esc(e.name)}</div><div class="sub">${esc(subjName(e.subjectId))} · ${esc(fmtDate(e.date))}</div></div>
      <span class="pill ${dd < 0 ? '' : dd <= 7 ? 'danger' : dd <= 21 ? 'warn' : 'teal'}">${dd < 0 ? 'done' : dd === 0 ? 'today' : dd + 'd'}</span></div>${examBar(p)}<div class="sub">${p.pct}% revised${p.total ? ' · ' + p.total + ' topics' : ''}</div></div>`;
  }

  /* ----- Analytics ----- */
  function barChart(days) {
    const W = 340, Hh = 170, pl = 26, pb = 22, max = Math.max(1, ...days.map(d => Math.max(d.a, d.p))) / H;
    const top = max <= 2 ? 2 : Math.ceil(max / 4) * 4, bw = (W - pl) / days.length;
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Study hours per day"><defs><linearGradient id="bg1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#0e7490"/></linearGradient></defs>`;
    for (let i = 0; i <= 4; i++) { const v = top * i / 4, y = Hh - pb - (Hh - pb - 8) * i / 4; s += `<line x1="${pl}" x2="${W}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.07)"/><text x="${pl - 6}" y="${y + 3}" text-anchor="end">${+v.toFixed(1)}</text>`; }
    days.forEach((d, i) => {
      const x = pl + i * bw, inner = bw * .62, hp = (Hh - pb - 8) * (d.p / H) / top, ha = (Hh - pb - 8) * (d.a / H) / top;
      s += `<rect x="${x + (bw - inner) / 2}" y="${Hh - pb - hp}" width="${inner}" height="${Math.max(0, hp)}" rx="6" fill="none" stroke="rgba(160,166,178,.55)" stroke-dasharray="3 3"/>`;
      s += `<rect x="${x + (bw - inner) / 2 + 3}" y="${Hh - pb - ha}" width="${inner - 6}" height="${Math.max(0, ha)}" rx="5" fill="url(#bg1)"><title>${d.label}: ${fmtH(d.a)} actual / ${fmtH(d.p)} planned</title></rect>`;
      s += `<text x="${x + bw / 2}" y="${Hh - 6}" text-anchor="middle" ${d.today ? 'style="fill:#22d3ee;font-weight:700"' : ''}>${esc(d.label)}</text>`;
    });
    return s + '</svg>';
  }
  function donut(parts) {
    const total = parts.reduce((a, p) => a + p.ms, 0);
    const R = 60, r = 40, cx = 75, cy = 75;
    let s = `<svg viewBox="0 0 150 150" role="img" aria-label="Time by subject">`;
    if (!total) return s + `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="${R - r}"/><text x="75" y="79" text-anchor="middle">No data</text></svg>`;
    let a0 = -Math.PI / 2;
    const arc = (a1, a2) => {
      const lg = a2 - a1 > Math.PI ? 1 : 0, p = (rr, a) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
      const [x1, y1] = p(R, a1), [x2, y2] = p(R, a2), [x3, y3] = p(r, a2), [x4, y4] = p(r, a1);
      return `M${x1} ${y1}A${R} ${R} 0 ${lg} 1 ${x2} ${y2}L${x3} ${y3}A${r} ${r} 0 ${lg} 0 ${x4} ${y4}Z`;
    };
    for (const p of parts) {
      const a1 = a0 + Math.max(0.0001, (p.ms / total) * Math.PI * 2 - (parts.length > 1 ? 0.03 : 0));
      if (parts.length === 1) s += `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${esc(p.color)}" stroke-width="${R - r}"/>`;
      else s += `<path d="${arc(a0, a1)}" fill="${esc(p.color)}"><title>${esc(p.name)}: ${fmtH(p.ms)}</title></path>`;
      a0 += (p.ms / total) * Math.PI * 2;
    }
    return s + `<text x="75" y="74" text-anchor="middle" style="fill:#e6e8eb;font-size:16px;font-weight:700">${fmtH(total)}</text><text x="75" y="90" text-anchor="middle">actual</text></svg>`;
  }
  function lineChart(weeks) {
    const W = 340, Hh = 160, pl = 26, pb = 22;
    const max = Math.max(1, ...weeks.map(w => Math.max(w.a, w.p, w.t))) / H, top = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
    const x = i => pl + 10 + i * ((W - pl - 20) / Math.max(1, weeks.length - 1)), y = v => Hh - pb - (Hh - pb - 8) * (v / H) / top;
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Weekly study hours"><defs><linearGradient id="lg1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22d3ee" stop-opacity=".25"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></linearGradient></defs>`;
    for (let i = 0; i <= 4; i++) { const v = top * i / 4, yy = Hh - pb - (Hh - pb - 8) * i / 4; s += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" stroke="rgba(255,255,255,.07)"/><text x="${pl - 6}" y="${yy + 3}" text-anchor="end">${v}</text>`; }
    if (weeks[0].t) s += `<line x1="${pl}" x2="${W}" y1="${y(weeks[0].t)}" y2="${y(weeks[0].t)}" stroke="rgba(255,171,0,.7)" stroke-dasharray="4 4"/>`;
    const pa = weeks.map((w, i) => `${x(i)},${y(w.a)}`).join(' '), pp = weeks.map((w, i) => `${x(i)},${y(w.p)}`).join(' ');
    s += `<polygon points="${x(0)},${Hh - pb} ${pa} ${x(weeks.length - 1)},${Hh - pb}" fill="url(#lg1)"/>`;
    s += `<polyline points="${pp}" fill="none" stroke="#8b919c" stroke-width="1.5" stroke-dasharray="5 4"/>`;
    s += `<polyline points="${pa}" fill="none" stroke="#22d3ee" stroke-width="2" stroke-linejoin="round"/>`;
    weeks.forEach((w, i) => { s += `<circle cx="${x(i)}" cy="${y(w.a)}" r="3" fill="#22d3ee"><title>${esc(w.label)}: ${fmtH(w.a)} actual / ${fmtH(w.p)} planned</title></circle><text x="${x(i)}" y="${Hh - 6}" text-anchor="middle">${esc(w.label)}</text>`; });
    return s + '</svg>';
  }
  function catChart(weeks) {
    const W = 340, Hh = 170, pl = 26, pb = 22, ids = cats().map(c => c.id), col = Object.fromEntries(cats().map(c => [c.id, c.color]));
    const max = Math.max(1, ...weeks.map(w => ids.reduce((a, c) => a + (w[c] || 0), 0))) / H, top = max <= 8 ? 8 : Math.ceil(max / 8) * 8, bw = (W - pl) / weeks.length;
    let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Hours by category per week">`;
    for (let i = 0; i <= 4; i++) { const v = top * i / 4, y = Hh - pb - (Hh - pb - 8) * i / 4; s += `<line x1="${pl}" x2="${W}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,.07)"/><text x="${pl - 6}" y="${y + 3}" text-anchor="end">${v}</text>`; }
    weeks.forEach((w, i) => {
      let y = Hh - pb; const x = pl + i * bw + bw * .18, bwi = bw * .64;
      for (const c of ids) { const hh = (Hh - pb - 8) * ((w[c] || 0) / H) / top; if (hh > 0) { y -= hh; s += `<rect x="${x}" y="${y}" width="${bwi}" height="${hh}" fill="${esc(col[c])}" opacity=".88"><title>${w.label} ${CAT[c].label}: ${num2(w[c])}h</title></rect>`; } }
      s += `<text x="${pl + i * bw + bw / 2}" y="${Hh - 6}" text-anchor="middle">${esc(w.label)}</text>`;
    });
    return s + '</svg>';
  }
  VIEWS.analytics = function () {
    const now = T(), w = ui.statWeek, we = C.addDays(w, 7);
    const days = [];
    for (let i = 0; i < 7; i++) { const ds = C.addDays(w, i), de = C.addDays(ds, 1); days.push({ label: fmtDate(ds, { weekday: 'short' }).slice(0, 2), a: C.actualMs(state, ds, de), p: C.plannedMs(state, ds, de), today: ds === C.startOfDay(now) }); }
    const eff = C.efficiency(state, w, we, now);
    const dr = ui.donutRange;
    const [df, dt] = dr === 'week' ? [w, we] : dr === '4w' ? [C.addDays(w, -21), we] : [0, 8.64e15];
    const parts = C.bySubject(state, df, dt).map(p => ({ ms: p.ms, name: subjName(p.subjectId), color: subjColor(p.subjectId) }));
    const weeks = [];
    const cw = ws(now);
    for (let i = 7; i >= 0; i--) { const s = C.addDays(cw, -7 * i), e = C.addDays(s, 7); weeks.push({ label: fmtDate(s, { day: 'numeric', month: 'numeric' }), a: C.actualMs(state, s, e), p: C.plannedMs(state, s, e), t: (state.settings.weeklyTargetHours || 0) * H }); }

    let h = `<div class="datenav"><button class="icon-btn" data-action="stat-week" data-dir="-1">${ICON.left}</button><div class="label">Week of ${esc(fmtDate(w, { day: 'numeric', month: 'short' }))}</div><button class="btn sm" data-action="stat-week" data-dir="0">Now</button><button class="icon-btn" data-action="stat-week" data-dir="1">${ICON.right}</button></div>`;
    h += `<div class="grid-2-lg"><div>`;
    h += `<div class="card"><div class="card-h"><div class="card-t">Study efficiency</div><span class="pill ${eff.ratio == null ? '' : eff.ratio >= .9 ? 'teal' : eff.ratio >= .6 ? 'warn' : 'danger'}">${eff.ratio == null ? 'no plan' : Math.round(eff.ratio * 100) + '% of plan'}</span></div>
      <div class="stats" style="margin:0"><div><div class="stat-l">Planned (calendar)</div><div class="stat-v">${fmtH(eff.planned)}</div></div><div><div class="stat-l">Actual (tracked)</div><div class="stat-v" style="color:var(--teal)">${fmtH(eff.actual)}</div></div>
      <div><div class="stat-l">Completed sessions</div><div class="stat-v">${eff.completed}</div></div><div><div class="stat-l">Missed / incomplete</div><div class="stat-v" style="color:${eff.missed ? 'var(--warn)' : 'inherit'}">${eff.missed}</div></div></div>
      <div class="small faint" style="margin-top:10px">Planned = study blocks in Google Calendar. Actual = only sessions you logged or timed. A calendar event alone never counts as studied.</div></div>`;
    h += `<div class="card"><div class="card-t" style="margin-bottom:10px">Study hours per day</div><div class="chart">${barChart(days)}</div>
      <div class="legend"><span><span class="dotc" style="background:#22d3ee"></span>ACTUAL</span><span><span class="dotc" style="border:1.5px dashed #8b919c"></span>PLANNED</span></div></div>`;
    h += `</div><div>`;
    h += `<div class="card"><div class="card-h"><div class="card-t">Time by subject</div></div><div class="seg" style="margin-bottom:12px">${[['week', 'Week'], ['4w', '4 weeks'], ['all', 'All time']].map(([k, l]) => `<button class="${dr === k ? 'on' : ''}" data-action="donut-range" data-r="${k}">${l}</button>`).join('')}</div>
      <div class="donut-wrap"><div class="chart">${donut(parts)}</div><div class="legend">${parts.length ? parts.map(p => `<span><span class="dotc" style="background:${esc(p.color)}"></span>${esc(p.name)} · ${fmtH(p.ms)}</span>`).join('') : '<span>Log study sessions to see your split.</span>'}</div></div></div>`;
    h += `<div class="card"><div class="card-t" style="margin-bottom:10px">Weekly progression · 8 weeks</div><div class="chart">${lineChart(weeks)}</div>
      <div class="legend"><span><span class="dotc" style="background:#22d3ee"></span>ACTUAL</span><span><span class="dotc" style="border:1.5px dashed #8b919c"></span>PLANNED</span>${state.settings.weeklyTargetHours ? '<span><span class="dotc" style="border:1.5px dashed #ffab00"></span>TARGET</span>' : ''}</div></div>`;
    const cw2 = ws(now), cweeks = [];
    for (let i = 7; i >= 0; i--) { const s0 = C.addDays(cw2, -7 * i), e0 = C.addDays(s0, 7), w = { label: fmtDate(s0, { day: 'numeric', month: 'numeric' }), study: C.actualMs(state, s0, e0) }; for (const c of otherCats()) w[c.id] = C.scheduledMs(state, s0, e0, c.id); cweeks.push(w); }
    const cur = cweeks[cweeks.length - 1], rate = +state.settings.hourlyRate || 0, alloc = cats().reduce((a, c) => a + (cur[c.id] || 0), 0);
    h += `<div class="card"><div class="card-h"><div class="card-t">HOURS BY CATEGORY · 8 WEEKS</div></div><div class="chart">${catChart(cweeks)}</div>
      <div class="legend">${cats().map(c => `<span><span class="dotc" style="background:${esc(c.color)}"></span>${esc(c.label.toUpperCase())}${c.id === 'study' ? ' (ACTUAL)' : ''}</span>`).join('')}</div>
      <div class="small muted" style="margin-top:8px">THIS WEEK: ${cats().map(c => esc(c.label.toUpperCase()) + ' ' + num2(cur[c.id] || 0) + 'h').join(' · ')} · UNALLOCATED ${num2(Math.max(0, 168 * H - alloc))}h of 168h${rate && cur.work != null ? ' · EST. EARNINGS ' + eur(cur.work / H * rate) : ''}</div></div>`;
    h += `</div></div>`;
    const sess = C.liveSessions(state).slice(0, 30);
    h += `<div class="section-t row between"><span>Session log</span><button class="btn sm ghost" data-action="log-session">${ICON.plus} Log</button></div>`;
    h += sess.length ? `<div class="list">${sess.map(s => `<div class="item" data-action="open-session" data-id="${esc(s.id)}"><span class="bar" style="background:${esc(subjColor(s.subjectId))}"></span>
      <div class="grow"><div class="title">${C.sessionKind(s) === 'task' ? esc((state.tasks[String(s.taskRef).slice(5)] || { title: 'Task' }).title) : esc(subjName(s.subjectId))}</div><div class="sub">${C.sessionKind(s) === 'task' ? '<span class="pill">TASK TIME</span> ' : ''}${esc(fmtDate(s.start))} · ${fmtTime(s.start)}–${fmtTime(s.end)}${s.source === 'timer' ? ' <span class="pill teal">timer</span>' : ''}${s.notes ? ' · ' + esc(s.notes.slice(0, 40)) : ''}</div></div><b>${fmtDur(s.end - s.start)}</b></div>`).join('')}</div>`
      : `<div class="card">${empty('clock', 'No study sessions logged', 'Use the timer on the dashboard or log a session manually.')}</div>`;
    return h;
  };

  /* ================= Habits, growth system, inbox ================= */
  const todayKey = () => C.dayKey(T());
  const hab = id => state.habits[id];
  const catColor = id => catOf(id || state.settings.fallbackCategory).color;
  const FREQ_LABEL = h => h.type === 'weekdays' ? (h.days || []).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d]).join(' ')
    : h.type === 'weekly' ? `${h.perWeek || 1}× / WEEK` : h.type === 'once' ? 'ONE-TIME' : 'DAILY';
  function habitPlan(h) {
    const when = h.stackAfter && hab(h.stackAfter) ? 'After ' + hab(h.stackAfter).name.toLowerCase() : (h.cue || '');
    return [when, h.where ? 'at ' + h.where : ''].filter(Boolean).join(' · ');
  }
  /* Seeded PRNG so the sky looks the same every time it renders */
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function habitRow(h, opts) {
    opts = opts || {};
    const k = todayKey(), log = C.habitLog(state, h.id, k), done = !!log, col = catColor(h.category);
    const plan = habitPlan(h), ws0 = ws(T());
    const weekly = h.type === 'weekly' ? `<span class="pill">${C.weekCount(state, h, T(), state.settings.weekStartsOn)}/${h.perWeek || 1} THIS WEEK</span>` : '';
    const yesterday = C.addDays(C.startOfDay(T()), -1);
    const fresh = !done && h.type !== 'weekly' && h.type !== 'once' && C.habitScheduledOn(state, h, yesterday, state.settings.weekStartsOn) && !C.habitLog(state, h.id, C.dayKey(yesterday)) && C.habitStartDay(h) <= yesterday;
    return `<div class="item hrow ${done ? 'done' : ''} ${opts.stacked ? 'stacked' : ''}" data-action="open-habit" data-id="${esc(h.id)}" data-hrow="${esc(h.id)}" style="--hc:${esc(col)}">
      <span class="bar" style="background:${esc(col)}"></span>
      <button class="check hcheck ${done ? 'on' : ''}" data-action="habit-check" data-id="${esc(h.id)}" aria-label="${done ? 'Undo' : 'Done'}">${ICON.check}</button>
      <div class="grow"><div class="title">${opts.stacked ? '<span class="faint">↳ </span>' : ''}${esc(h.name)}</div>
        <div class="sub">${plan ? esc(plan) : `<span class="faint">${FREQ_LABEL(h)}</span>`}${weekly}${phaseLabel(h)}${done && log.tiny ? '<span class="pill">MIN VERSION</span>' : ''}${fresh ? '<span class="faint">· fresh start, today counts</span>' : ''}</div>
        ${opts.goals !== false && C.goalIdsOf(state, h).length ? `<div class="hgoals">${C.goalIdsOf(state, h).map(gid => `<span>${esc(goalLabel(state.goals[gid]))}</span>`).join('')}</div>` : ''}
        ${opts.progress ? habitProgressLine(h) : ''}</div>
      ${!done && h.tiny ? `<button class="btn sm ghost minbtn" data-action="habit-check" data-id="${esc(h.id)}" data-tiny="1" title="${esc(h.tiny)}">MIN</button>` : ''}
    </div>`;
  }
  /* ----- Goals → Habits ----- */
  const goalLabel = g => (g.icon ? g.icon + ' ' : '') + g.name;
  const pctTxt = p => p == null ? '—' : Math.round(p * 100) + '%';
  function habitProgressLine(h) {
    const c = C.habitConsistency(state, h, T(), 28, state.settings.weekStartsOn), r = C.habitRecent(state, h, T(), 7);
    return `<div class="hprog"><div class="hdots">${r.map(x => `<i class="${x.s}" title="${C.dayKey(x.t)}"></i>`).join('')}</div>
      <div class="hbar"><span style="width:${c.pct == null ? 0 : Math.round(c.pct * 100)}%"></span></div><span class="hpct">${c.pct == null ? 'NEW' : pctTxt(c.pct)}</span></div>`;
  }
  function goalCard(g) {
    const p = C.goalProgress(state, g, T(), state.settings.weekStartsOn);
    return `<button class="goal-card" data-action="open-goal" data-id="${esc(g.id)}">
      <div class="gc-top"><div class="gc-name">${g.icon ? `<span class="gc-ico">${esc(g.icon)}</span>` : ''}${esc(g.name)}</div><div class="gc-pct">${pctTxt(p.pct)}</div></div>
      ${g.desc ? `<div class="gc-desc">${esc(g.desc)}</div>` : ''}
      <div class="gbar"><span style="width:${p.pct == null ? 0 : Math.round(p.pct * 100)}%"></span></div>
      <div class="gc-meta"><span>${p.count} HABIT${p.count === 1 ? '' : 'S'}</span>${p.todayOf ? `<span class="${p.todayDone === p.todayOf ? 'up' : ''}">TODAY ${p.todayDone}/${p.todayOf}</span>` : ''}${p.streak ? `<span>${p.streak}D STREAK</span>` : ''}</div></button>`;
  }
  function goalsSection() {
    const gs = C.liveGoals(state);
    let h = `<div class="section-t">GOALS<span class="grow"></span><button class="btn sm ghost" data-action="new-goal">${ICON.plus} GOAL</button></div>`;
    if (!gs.length) return h + `<button class="goal-card empty" data-action="new-goal"><div class="gc-name">Start with the outcome</div><div class="gc-desc">A goal is what you want. Habits are what you do every day to get there. Create a goal, then link habits to it.</div><div class="gc-meta"><span class="accent">+ CREATE FIRST GOAL</span></div></button>`;
    return h + `<div class="goal-grid">${gs.map(goalCard).join('')}</div>`;
  }
  VIEWS.goal = function () {
    const g = state.goals[ui.goalId];
    if (!g || g.deleted) { ui.view = 'habits'; return VIEWS.habits(); }
    const p = C.goalProgress(state, g, T(), state.settings.weekStartsOn), linked = C.goalHabits(state, g.id, { all: true });
    const active = linked.filter(h => h.status === 'active'), inactive = linked.filter(h => h.status !== 'active');
    let h = `<button class="backlink" data-action="goto" data-view="habits">‹ HABITS</button>
      <div class="goal-head"><div class="grow"><h1>${g.icon ? `<span class="gc-ico">${esc(g.icon)}</span>` : ''}${esc(g.name)}</h1>${g.desc ? `<p>${esc(g.desc)}</p>` : ''}</div>
        <button class="btn sm ghost" data-action="edit-goal" data-id="${esc(g.id)}">EDIT</button></div>
      <div class="card goal-prog">
        <div class="gp-main"><div class="gp-pct">${pctTxt(p.pct)}</div><div class="small faint">CONSISTENCY · LAST 4 WEEKS</div></div>
        <div class="gbar big"><span style="width:${p.pct == null ? 0 : Math.round(p.pct * 100)}%"></span></div>
        <div class="gp-kv"><div><span>LAST 7 DAYS</span><b>${pctTxt(p.pct7)}</b></div><div><span>TODAY</span><b class="${p.todayOf && p.todayDone === p.todayOf ? 'up' : ''}">${p.todayOf ? p.todayDone + '/' + p.todayOf : '—'}</b></div><div><span>STREAK</span><b>${p.streak}<small> D</small></b></div><div><span>TOTAL DONE</span><b>${p.total}</b></div></div>
        <div class="small faint" style="margin-top:8px">Average of the linked habits. Each habit weighs the same; a missed day lowers it a little, it never resets.</div></div>
      <div class="section-t">HABITS FOR THIS GOAL <span class="faint">${active.length}</span><span class="grow"></span><button class="btn sm ghost" data-action="new-habit-goal" data-id="${esc(g.id)}">${ICON.plus} NEW</button></div>`;
    h += active.length ? `<div class="list">${stackOrder(active).map(x => habitRow(x.h, { progress: true, goals: false, stacked: x.stacked })).join('')}</div>`
      : `<div class="card empty-line" style="text-align:left">No habits linked yet. Which small daily or weekly action moves this goal forward?</div>`;
    h += `<button class="btn block ghost" style="margin-top:8px" data-action="link-habits" data-id="${esc(g.id)}">LINK EXISTING HABITS</button>`;
    if (inactive.length) h += `<div class="section-t">PAUSED / ARCHIVED</div><div class="list">${inactive.map(x => `<div class="item dim" data-action="open-habit" data-id="${esc(x.id)}"><div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${x.status.toUpperCase()} · ${C.habitLogs(state, x.id).length} TIMES DONE</div></div></div>`).join('')}</div>`;
    if (linked.length) h += activityCard(linked);
    return h + `<button class="btn block danger ghost" style="margin-top:18px" data-action="goal-delete" data-id="${esc(g.id)}">DELETE GOAL</button>`;
  };
  function openGoalEditor(id) {
    const g = id ? state.goals[id] : null;
    openSheet(`<h2>${g ? 'Edit goal' : 'New goal'}</h2><form data-form="goal" data-id="${esc(id || '')}">
      <div class="row" style="gap:8px"><label class="f" style="width:64px;flex:none"><span>Icon</span><input type="text" name="icon" maxlength="2" value="${esc(g ? g.icon || '' : '')}" placeholder="◆" style="text-align:center"></label>
      <label class="f grow"><span>Goal</span><input type="text" name="name" required maxlength="60" value="${esc(g ? g.name : '')}" placeholder="e.g. Get into TU Delft"></label></div>
      <label class="f"><span>Short description (optional)</span><input type="text" name="desc" maxlength="140" value="${esc(g ? g.desc || '' : '')}" placeholder="Why it matters / what done looks like"></label>
      <button class="btn primary block" type="submit">${g ? 'Save' : 'Create goal'}</button></form>`);
  }
  function openLinkHabits(gid) {
    const g = state.goals[gid], hs = C.liveHabits(state, { all: true }).filter(h => h.status !== 'archived');
    openSheet(`<h2>Link habits</h2><div class="small faint" style="margin-bottom:10px">To: ${esc(goalLabel(g))}. A habit can count for several goals.</div>
      ${hs.length ? `<form data-form="goal-link" data-id="${esc(gid)}"><div class="checklist">${hs.map(h => `<label class="ck"><input type="checkbox" name="hid" value="${esc(h.id)}" ${(h.goalIds || []).includes(gid) ? 'checked' : ''}><span class="grow">${esc(h.name)}<small>${FREQ_LABEL(h)}${C.goalIdsOf(state, h).filter(x => x !== gid).length ? ' · also: ' + C.goalIdsOf(state, h).filter(x => x !== gid).map(x => esc(state.goals[x].name)).join(', ') : ''}</small></span></label>`).join('')}</div>
        <button class="btn primary block" type="submit" style="margin-top:12px">Save links</button></form>` : `<div class="card empty-line">No habits yet.</div><button class="btn primary block" data-action="new-habit-goal" data-id="${esc(gid)}">${ICON.plus} NEW HABIT</button>`}`);
  }

  /** Any habit list in stacking order: a stacked habit follows its anchor when both are in the list. */
  function stackOrder(hs) {
    const ids = new Set(hs.map(h => h.id)), out = [], seen = new Set();
    const place = h => { if (seen.has(h.id)) return; seen.add(h.id); out.push({ h, stacked: !!(h.stackAfter && ids.has(h.stackAfter)) }); hs.filter(x => x.stackAfter === h.id).forEach(place); };
    hs.filter(h => !(h.stackAfter && ids.has(h.stackAfter))).forEach(place); hs.forEach(place);
    return out;
  }
  /** Today's habits in stacking order (stacked habits follow their anchor). */
  function todaysHabits() {
    const now = T(), hs = C.liveHabits(state).filter(h => h.status === 'active' && C.habitScheduledOn(state, h, now, state.settings.weekStartsOn));
    const ids = new Set(hs.map(h => h.id)), out = [], seen = new Set();
    const place = h => { if (seen.has(h.id)) return; seen.add(h.id); out.push({ h, stacked: !!(h.stackAfter && ids.has(h.stackAfter)) }); hs.filter(x => x.stackAfter === h.id).forEach(place); };
    hs.filter(h => !(h.stackAfter && ids.has(h.stackAfter))).forEach(place);
    hs.forEach(place);
    return out;
  }

  VIEWS.habits = function () {
    const g = C.growth(state), all = C.liveHabits(state, { all: true });
    const active = all.filter(h => h.status === 'active'), paused = all.filter(h => h.status === 'paused'), archived = all.filter(h => h.status === 'archived');
    const today = todaysHabits(), doneN = today.filter(x => C.habitLog(state, x.h.id, todayKey())).length;
    let h = '';
    h += goalsSection();
    if (!all.length) {
      h += quitsSection();
      h += `<div class="card"><div class="card-t" style="margin-bottom:6px">START SMALL</div><div class="small muted" style="line-height:1.6">Pick <b>one</b> habit that's almost too easy. Tie it to something you already do every day ("after I make coffee…"). Each time you do it, your system grows. Missed days never take anything away.</div><div class="btns"><button class="btn primary" data-action="new-habit">${ICON.plus} FIRST HABIT</button></div></div>`;
      return h + `<button class="fab" data-action="new-habit" aria-label="New habit">${ICON.plus}</button>`;
    }
    // Goals are the entry point; habits are checked inside their goal. Habits without a goal stay reachable here.
    const loose = active.filter(x => !C.goalIdsOf(state, x).length);
    if (loose.length) h += `<div class="section-t">NO GOAL YET <span class="faint">${loose.length}</span></div><div class="list">${stackOrder(loose).map(x => habitRow(x.h, { progress: true, goals: false, stacked: x.stacked })).join('')}</div>${C.liveGoals(state).length ? '<div class="small faint" style="margin:6px 2px 0">Link these from a goal → “Link existing habits”, or via Edit on the habit.</div>' : ''}`;
    h += readinessCard();
    h += quitsSection();
    h += activityCard(all);
    const sec = (key, label, list) => list.length ? `<div class="section-t" data-action="toggle-hsec" data-s="${key}" style="cursor:pointer">${label} (${list.length}) ${ui.hOpen?.[key] ? '▾' : '▸'}</div>${ui.hOpen?.[key] ? `<div class="list">${list.map(x => `<div class="item dim" data-action="open-habit" data-id="${esc(x.id)}"><span class="bar" style="background:${esc(catColor(x.category))}"></span><div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${C.habitLogs(state, x.id).length} TIMES DONE</div></div></div>`).join('')}</div>` : ''}` : '';
    h += sec('paused', 'PAUSED', paused) + sec('archived', 'ARCHIVED', archived);
    return h + `<button class="fab" data-action="new-habit" aria-label="New habit">${ICON.plus}</button>`;
  };

  /* ----- Quitting: simple counters ----- */
  function fmtElapsed(ms, secs) {
    const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    if (secs) return (d ? d + 'd ' : '') + pad(h) + 'h ' + pad(m) + 'm ' + pad(s % 60) + 's';
    return d ? `${d}d ${pad(h)}h` : `${h}h ${pad(m)}m`;
  }
  const STEP_NAME = d => d >= 365 ? (d / 365) + ' YEAR' : d >= 30 ? (d / 30) + (d === 30 ? ' MONTH' : ' MONTHS') : d >= 7 ? (d / 7) + (d === 7 ? ' WEEK' : ' WEEKS') : d + (d === 1 ? ' DAY' : ' DAYS');
  const qeur = n => '€' + (Math.round(n * 100) / 100).toFixed(n >= 100 ? 0 : 2).replace('.', ',');
  const hrs = m => m >= 60 ? (Math.round(m / 6) / 10).toString().replace('.', ',') + 'h' : Math.round(m) + 'm';
  const num = v => { const n = parseFloat(String(v || '').replace(',', '.')); return isFinite(n) && n > 0 ? n : 0; };
  function quitsSection() {
    const qs = C.liveQuits(state);
    let h = `<div class="section-t">QUITTING<span class="grow"></span><button class="btn sm ghost" data-action="new-quit">${ICON.plus} QUIT</button></div>`;
    if (!qs.length) return h + `<div class="card empty-line" style="text-align:left">Something you want to stop? Add it and watch the clock run.</div>`;
    return h + `<div class="list">${qs.map(q => {
      const st = C.quitStats(q, T());
      const sub = st.nextStep ? `NEXT: ${STEP_NAME(st.nextStep)} · ${fmtElapsed(st.toNext)} TO GO` : `ALL MILESTONES ✓`;
      const extra = [st.window >= 3 && st.slips ? `${st.clean30}/${st.window} CLEAN DAYS` : '', st.urgesBeaten ? `${st.urgesBeaten} URGES BEATEN` : '', q.costPerDay ? qeur(st.saved) + ' KEPT' : ''].filter(Boolean).join(' · ');
      return `<div class="item quit" data-action="open-quit" data-id="${esc(q.id)}"><div class="grow"><div class="title">${esc(q.name)}</div>
        <div class="sub">${sub}${extra ? `<br>${extra}` : ''}</div>
        <div class="progress" style="margin-top:6px"><span style="width:${(st.stepPct * 100).toFixed(1)}%;background:var(--up)"></span></div></div>
        <div class="qcount" data-since="${q.since}">${fmtElapsed(st.elapsed)}</div></div>`;
    }).join('')}</div>`;
  }
  function openQuitEditor(id) {
    const q = id ? state.quits[id] : null;
    openSheet(`<h2>${q ? 'Edit' : 'Quit something'}</h2><form data-form="quit" data-id="${esc(id || '')}">
      <label class="f"><span>What are you quitting?</span><input type="text" name="name" required maxlength="60" value="${esc(q ? q.name : '')}" placeholder="e.g. Vaping, energy drinks, doomscrolling"></label>
      <label class="f"><span>Quit since</span><input type="datetime-local" name="since" required value="${esc(toLocalInput(q ? q.since : T()))}"></label>
      <label class="f"><span>Why (shown every time you open it)</span><input type="text" name="why" maxlength="120" value="${esc(q ? q.why || '' : '')}" placeholder="e.g. better sleep, clear head for studying"></label>
      <label class="f"><span>If-then plan for an urge</span><input type="text" name="plan" maxlength="140" value="${esc(q ? q.plan || '' : '')}" placeholder="If I get the urge, then I drink water and walk 5 min"></label>
      <div class="row" style="gap:8px"><label class="f grow"><span>Cost per day € (optional)</span><input type="text" inputmode="decimal" name="costPerDay" value="${esc(q && q.costPerDay ? String(q.costPerDay).replace('.', ',') : '')}" placeholder="e.g. 2,50"></label>
      <label class="f grow"><span>Minutes per day (optional)</span><input type="text" inputmode="numeric" name="minPerDay" value="${esc(q && q.minPerDay ? q.minPerDay : '')}" placeholder="e.g. 45"></label></div>
      <label class="f"><span>Extra goal (optional — milestones are automatic)</span><select name="goalDays">${[[0, 'None'], [7, '1 week'], [14, '2 weeks'], [30, '30 days'], [60, '60 days'], [90, '90 days'], [180, '6 months'], [365, '1 year']].map(([v, l]) => `<option value="${v}" ${(q ? q.goalDays || 0 : 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn primary block" type="submit">${q ? 'Save' : 'Start counting'}</button></form>`);
  }
  function openQuit(id) {
    openSheet(() => {
      const q = state.quits[id]; if (!q || q.deleted) return null;
      const st = C.quitStats(q, T());
      const ladder = C.QUIT_STEPS.map(d => `<span class="qstep ${st.reachedSteps.includes(d) ? 'on' : ''} ${d === st.nextStep ? 'next' : ''}">${d >= 30 ? Math.round(d / 30) + 'M' : d >= 7 ? d / 7 + 'W' : d + 'D'}</span>`).join('').replace('12M', '1Y');
      const gains = [q.costPerDay ? `<div><span>MONEY KEPT</span><b>${qeur(st.saved)}</b></div>` : '', q.minPerDay ? `<div><span>TIME BACK</span><b>${hrs(st.minutesBack)}</b></div>` : ''].join('');
      return `<h2>${esc(q.name)}</h2>${q.why ? `<div class="identity">${esc(q.why)}</div>` : ''}
        <div class="qbig" data-since="${q.since}" data-secs="1">${fmtElapsed(st.elapsed, true)}</div>
        <div class="small faint" style="text-align:center">CURRENT STREAK · SINCE ${esc(fmtDate(q.since, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase())} ${fmtTime(q.since)}</div>
        <div class="card" style="margin-top:14px"><div class="row between small"><span>${st.nextStep ? 'NEXT: ' + STEP_NAME(st.nextStep) : 'ALL MILESTONES REACHED'}</span><span class="faint">${st.nextStep ? fmtElapsed(st.toNext) + ' TO GO' : '✓'}</span></div>
          <div class="progress big"><span style="width:${(st.stepPct * 100).toFixed(1)}%;background:var(--up)"></span></div><div class="qladder">${ladder}</div></div>
        ${st.goalMs ? `<div class="row between small" style="margin-top:8px"><span>${q.goalDays}-DAY GOAL</span><span class="${st.reached ? 'up' : 'faint'}">${st.reached ? 'REACHED ✓' : Math.ceil(st.left / C.DAY) + ' DAYS TO GO'}</span></div>` : ''}
        <div class="statgrid"><div><span>CLEAN DAYS</span><b>${st.cleanDays}${st.totalDays ? `<small class="faint">/${st.totalDays}</small>` : ''}</b></div>${st.window ? `<div><span>LAST ${st.window}D</span><b>${Math.round(st.clean30 / st.window * 100)}%</b></div>` : ''}<div><span>URGES BEATEN</span><b>${st.urgesBeaten}</b></div><div><span>LONGEST</span><b>${fmtElapsed(st.longest)}</b></div>${gains}</div>
        ${urgeMountain(st.urgesBeaten)}
        ${q.plan ? `<div class="card small" style="margin-top:10px"><span class="faint">YOUR PLAN · </span>${esc(q.plan)}</div>` : ''}
        ${st.triggers.length ? `<div class="small" style="margin-top:10px"><span class="faint">TOP TRIGGERS · </span>${st.triggers.map(([t, n]) => `${esc(t)} <span class="faint">×${n}</span>`).join(' · ')}</div>` : ''}
        <button class="btn primary block" style="margin-top:14px" data-action="quit-urge" data-id="${esc(id)}">I HAVE AN URGE</button>
        <div class="btns"><button class="btn sm" data-action="quit-slip" data-id="${esc(id)}">I SLIPPED</button><button class="btn sm ghost" data-action="edit-quit" data-id="${esc(id)}">EDIT</button><button class="btn sm danger" data-action="quit-delete" data-id="${esc(id)}">DELETE</button></div>
        <div class="small faint" style="margin-top:8px">A slip restarts the streak, not your progress. Clean days, money and urges beaten all stay.</div>`;
    });
  }
  /* Urge mountain */
  const TRAIL = [[60,142],[230,125],[125,105],[250,88],[150,75],[238,62],[172,50],[216,38],[192,28],[200,18]];
  function trailAt(f) {
    const seg = []; let tot = 0;
    for (let i = 1; i < TRAIL.length; i++) { const l = Math.hypot(TRAIL[i][0] - TRAIL[i-1][0], TRAIL[i][1] - TRAIL[i-1][1]); seg.push(l); tot += l; }
    let d = Math.max(0, Math.min(1, f)) * tot; const pts = [TRAIL[0]];
    for (let i = 0; i < seg.length; i++) {
      if (d <= seg[i]) { const t = seg[i] ? d / seg[i] : 0, a = TRAIL[i], b = TRAIL[i+1]; const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; pts.push(p); return { p, pts }; }
      d -= seg[i]; pts.push(TRAIL[i+1]);
    }
    return { p: TRAIL[TRAIL.length - 1], pts };
  }
  function urgeMountain(n) {
    const c = C.urgeClimb(n), L = C.URGE_CAMPS.length, me = trailAt(c.frac), P = a => a.map(x => x[0].toFixed(1) + ',' + x[1].toFixed(1)).join(' ');
    const camps = C.URGE_CAMPS.map((k, i) => { const q = trailAt((i + 1) / L).p, on = n >= k; return `<g class="mcamp ${on ? 'on' : ''}"><line x1="${q[0].toFixed(1)}" y1="${q[1].toFixed(1)}" x2="${q[0].toFixed(1)}" y2="${(q[1]-9).toFixed(1)}"/><path d="M${q[0].toFixed(1)} ${(q[1]-9).toFixed(1)}l6 2.5-6 2.5z"/><text x="${(q[0]+8).toFixed(1)}" y="${(q[1]-3).toFixed(1)}">${k}</text></g>`; }).join('');
    return `<div class="card mtn"><div class="row between small"><span>URGE MOUNTAIN</span><span class="faint">${c.summit ? 'SUMMIT ✓' : `CAMP ${c.camp}/${L}`}</span></div>
      <svg viewBox="0 0 320 150" role="img" aria-label="${n} urges beaten">
        <polygon class="m-back" points="0,150 40,118 85,128 140,80 175,100 205,150"/>
        <polygon class="m-main" points="0,150 70,95 110,110 200,15 260,70 290,60 320,150"/>
        <polygon class="m-snow" points="200,15 186,30 194,28 200,34 207,27 214,31"/>
        <polyline class="m-trail" points="${P(TRAIL)}"/>
        <polyline class="m-done" points="${P(me.pts)}"/>${camps}
        <circle class="m-me" cx="${me.p[0].toFixed(1)}" cy="${me.p[1].toFixed(1)}" r="5"/></svg>
      <div class="small"><b class="up">${n}</b> URGE${n === 1 ? '' : 'S'} RIDDEN OUT${c.summit ? ' — top of the mountain' : ` · <span class="faint">${c.toNext} more to camp ${c.camp + 1}</span>`}</div></div>`;
  }
  let urgeStart = 0;
  function openUrge(id) {
    const q = state.quits[id]; if (!q) return;
    urgeStart = T();
    openSheet(`<h2>Ride the wave</h2>
      <div class="small" style="text-align:center">Urges rise, peak and fade. Don't fight it — watch it.<br><span class="faint">Breathe with the circle. Most urges ease within minutes; stay 10 if you can.</span></div>
      <div class="breath"><div class="breath-dot"></div><div class="breath-t"><span class="in">IN</span><span class="out">OUT</span></div></div>
      <div class="qbig" data-since="${urgeStart}" data-secs="1">${fmtElapsed(0, true)}</div>
      ${q.why ? `<div class="identity" style="text-align:center">${esc(q.why)}</div>` : ''}
      ${q.plan ? `<div class="card small" style="margin-top:8px"><span class="faint">YOUR PLAN · </span>${esc(q.plan)}</div>` : ''}
      <form data-form="urge" data-id="${esc(id)}"><label class="f"><span>What triggered it? (optional)</span><input type="text" name="trigger" maxlength="40" placeholder="e.g. bored, stress, after school, party"></label>
      <button class="btn primary block" type="submit" name="outcome" value="passed">URGE PASSED ✓</button>
      <button class="btn block" style="margin-top:8px" type="button" data-action="quit-slip" data-id="${esc(id)}">I SLIPPED</button></form>`);
  }
  function openSlip(id) {
    const q = state.quits[id]; if (!q) return;
    const st = C.quitStats(q, T());
    openSheet(`<h2>Log a slip</h2>
      <div class="small">A slip is one data point, not a verdict. The "I blew it, so why bother" feeling is what turns one slip into a relapse — so log it, learn from it, continue.</div>
      <div class="statgrid"><div><span>CLEAN DAYS KEPT</span><b>${st.cleanDays}</b></div><div><span>LONGEST KEPT</span><b>${fmtElapsed(st.longest)}</b></div><div><span>URGES BEATEN</span><b>${st.urgesBeaten}</b></div></div>
      <form data-form="slip" data-id="${esc(id)}">
      <label class="f"><span>What triggered it?</span><input type="text" name="trigger" maxlength="40" placeholder="e.g. stress, friends, late night"></label>
      <label class="f"><span>Next time, if that happens, then I…</span><input type="text" name="plan" maxlength="140" value="${esc(q.plan || '')}" placeholder="If I'm at a party, then I hold a drink in my hand"></label>
      <button class="btn primary block" type="submit">LOG IT & CONTINUE</button></form>`);
  }

  /* ----- Rules I live by ----- */
  function openRules() {
    openSheet(() => {
      const rs = C.liveRules(state);
      return `<h2>Rules I live by</h2><div class="small faint" style="margin-bottom:10px">Few, short, non-negotiable. Shown at the top of Home every day.</div>
        <div class="list">${rs.map((r, i) => `<div class="item rule-it"><span class="rn">${String(i + 1).padStart(2, '0')}</span><div class="grow" data-action="edit-rule" data-id="${esc(r.id)}"><div class="title">${esc(r.text)}</div>${r.why ? `<div class="sub">${esc(r.why)}</div>` : ''}</div>
          ${i ? `<button class="btn sm ghost" data-action="rule-up" data-id="${esc(r.id)}" aria-label="Move up">↑</button>` : ''}</div>`).join('') || '<div class="card empty-line">No rules yet.</div>'}</div>
        <button class="btn primary block" style="margin-top:12px" data-action="edit-rule" data-id="">+ ADD RULE</button>`;
    });
  }
  function openRuleEditor(id) {
    const r = id ? state.rules[id] : null;
    openSheet(`<h2>${r ? 'Edit rule' : 'New rule'}</h2><form data-form="rule" data-id="${esc(id || '')}">
      <label class="f"><span>Rule</span><input type="text" name="text" required maxlength="90" value="${esc(r ? r.text : '')}" placeholder="e.g. Never skip twice"></label>
      <label class="f"><span>Why / what it means (optional)</span><input type="text" name="why" maxlength="160" value="${esc(r ? r.why || '' : '')}"></label>
      <button class="btn primary block" type="submit">Save</button>
      ${r ? `<button class="btn danger block" style="margin-top:8px" type="button" data-action="rule-delete" data-id="${esc(id)}">Delete rule</button>` : ''}</form>`);
  }
  /* Setup link: #habits=[{"name":"Cardio","lists":["morning"]},…] — adds missing habits, or puts an existing one (same name) into those lists. */
  function importHabitsFromHash() {
    const m = location.hash.match(/^#habits=(.+)$/); if (!m) return;
    try {
      const list = JSON.parse(decodeURIComponent(m[1])); let added = 0, moved = 0, n = 0;
      commit(() => { for (const it of list) {
        const name = String(it.name || '').trim().slice(0, 60), lists = (it.lists || []).filter(x => ['morning', 'evening', 'gym'].includes(x)); if (!name) continue;
        const ex = C.liveHabits(state, { all: true }).find(h => h.status !== 'archived' && h.name.trim().toLowerCase() === name.toLowerCase() && (!lists.length || !routinesOf(h).length || routinesOf(h).some(r => lists.includes(r))));
        if (ex) { putRec('habits', Object.assign({}, ex, { name, routines: [...new Set(routinesOf(ex).concat(lists))], routine: routinesOf(ex)[0] || lists[0] || '' })); moved++; }
        else { putRec('habits', { id: C.uid(), name, type: 'daily', status: 'active', routines: lists, routine: lists[0] || '', startDate: todayKey(), createdAt: T() + n, order: T() + n, category: 'private' }); added++; }
        n++;
      } });
      setTimeout(() => toast(`${added} habit${added === 1 ? '' : 's'} added${moved ? ` · ${moved} updated` : ''}`), 300);
    } catch (e) { }
    history.replaceState(null, '', location.pathname + location.search);
  }
  function importRulesFromHash() {
    const m = location.hash.match(/^#rules=(.+)$/); if (!m) return;
    try {
      const list = JSON.parse(decodeURIComponent(m[1])); const have = new Set(C.liveRules(state).map(r => r.text.trim().toLowerCase()));
      let order = C.liveRules(state).length, n = 0;
      commit(() => { for (const t of list) { const text = String(t).trim().slice(0, 90); if (!text || have.has(text.toLowerCase())) continue; const id = C.uid(); putRec('rules', { id, text, why: '', order: order++, createdAt: T() + n++ }); } });
      if (n) setTimeout(() => toast(`${n} rule${n > 1 ? 's' : ''} added`), 300);
    } catch (e) {}
    history.replaceState(null, '', location.pathname + location.search);
  }

  /* ----- Inbox ----- */
  const PRIO = { high: { label: '▲▲', cls: 'down', name: 'High' }, med: { label: '▲', cls: 'warnc', name: 'Medium' }, low: { label: '▽', cls: 'faint', name: 'Low' } };
  const age = t => { const d = Math.floor((T() - (t || T())) / C.DAY); return d < 1 ? 'NEW' : d < 60 ? d + 'D' : Math.floor(d / 30) + 'MO'; };
  function inboxRow(i) {
    const st = i.status || 'open';
    return `<div class="item irow" data-action="open-inbox" data-id="${esc(i.id)}">${i.category ? `<span class="bar" style="background:${esc(catColor(i.category))}"></span>` : ''}
      <div class="grow"><div class="title">${i.priority ? `<span class="${PRIO[i.priority].cls}">${PRIO[i.priority].label}</span> ` : ''}${esc(i.title)}</div>
      <div class="sub">${i.category ? tag(i.category) : ''}${i.link ? '<span>🔗 link</span>' : ''}${i.notes ? '<span>note</span>' : ''}${st === 'promoted' ? '<span class="pill">→ TASK</span>' : st !== 'open' ? `<span class="pill">${st.toUpperCase()}</span>` : ''}</div></div>
      <span class="agebadge">${age(i.createdAt)}</span></div>`;
  }
  VIEWS.inbox = function () {
    const f = ui.inboxFilter || 'open', items = C.liveInbox(state);
    const open = items.filter(i => (i.status || 'open') === 'open');
    let h = `<form class="capture" data-form="inbox-quick"><input type="text" name="title" placeholder="Capture anything… (#cat, ! / !! priority)" autocomplete="off" enterkeyhint="done" aria-label="Capture"><button class="btn primary" type="submit" aria-label="Add">${ICON.plus}</button></form>`;
    if (C.inboxReviewDue(state, T())) h += reviewBanner(open.length);
    h += `<div class="seg">${[['open', `OPEN ${open.length}`], ['done', 'DONE'], ['archived', 'ARCHIVE']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-action="inbox-filter" data-f="${k}">${l}</button>`).join('')}</div>`;
    const rank = { high: 0, med: 1, low: 3 };
    let list = f === 'open' ? open.sort((a, b) => ((rank[a.priority] ?? 2) - (rank[b.priority] ?? 2)) || (a.createdAt - b.createdAt))
      : items.filter(i => f === 'done' ? ['done', 'promoted'].includes(i.status) : ['archived', 'dismissed'].includes(i.status)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!list.length) h += `<div class="card empty-line">${f === 'open' ? 'EMPTY HEAD, CLEAR MIND. CAPTURE THINGS YOU WANT TO DO SOMEDAY.' : 'NOTHING HERE YET'}</div>`;
    else h += `<div class="list">${list.map(inboxRow).join('')}</div>`;
    if (f === 'open' && open.length >= 3 && !C.inboxReviewDue(state, T())) h += `<div class="btns"><button class="btn sm ghost" data-action="inbox-review">REVIEW NOW</button></div>`;
    return h;
  }
  function reviewBanner(n) {
    return `<div class="card reviewcard"><div class="row between"><div><div class="card-t" style="color:var(--accent)">WEEKLY INBOX REVIEW</div><div class="small muted" style="margin-top:4px">${n} items waiting · about ${Math.max(1, Math.round(n * 0.25))} min. Keep, act, or let go.</div></div></div>
      <div class="btns"><button class="btn sm primary" data-action="inbox-review">START</button><button class="btn sm ghost" data-action="inbox-later">LATER</button></div></div>`;
  }

  /* ----- More ----- */
  VIEWS.more = function () {
    const up = C.upcomingExams(state, T());
    const tile = (view, label, sub, icon) => `<div class="item moreitem" data-action="goto" data-view="${view}">${ICON[icon] || ''}<div class="grow"><div class="title">${label}</div><div class="sub">${sub}</div></div>${ICON.right}</div>`;
    return `<div class="list">${tile('analytics', 'ANALYTICS', 'Hours, efficiency, categories', 'chart')}${tile('subjects', 'SUBJECTS', `${subjects().length} subjects`, 'book')}${tile('exams', 'EXAMS', up[0] ? `Next: ${esc(up[0].name)} · T−${C.daysUntil(up[0].date, T())}d` : 'No exams scheduled', 'exam')}
      <div class="item moreitem" data-action="open-settings"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg><div class="grow"><div class="title">SETTINGS</div><div class="sub">Google sync, categories, backup</div></div>${ICON.right}</div></div>`;
  };

  /* ================= Sheets (modals) ================= */
  let sheetRefresh = null;
  /** html: string, or a builder function returning html (re-run on state changes; return null to close). */
  function openSheet(html) {
    const root = $('#sheetRoot'), sh = root.querySelector('.sheet'), body = $('#sheetBody');
    const build = typeof html === 'function' ? html : null;
    const out = build ? build() : html;
    if (out == null) return;
    body.innerHTML = out;
    root.classList.remove('hidden'); sh.classList.remove('closing'); sh.scrollTop = 0;
    sheetRefresh = build ? () => {
      const a = document.activeElement;
      if (a && body.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'checkbox') return; // user is typing
      const next = build();
      if (next == null) return closeSheet();
      const sc = sh.scrollTop, hx = [...body.querySelectorAll('.ds-heat')].map(e => e.scrollLeft); body.innerHTML = next; sh.scrollTop = sc;
      body.querySelectorAll('.ds-heat').forEach((e, i) => { e.scrollLeft = hx[i] != null ? hx[i] : e.scrollWidth; });
    } : null;
  }
  function closeSheet() {
    const root = $('#sheetRoot');
    if (root.classList.contains('hidden')) return;
    sheetRefresh = null;
    const sh = root.querySelector('.sheet');
    if (sh.style.transform) { // finishing a swipe: slide out from where the finger left it
      sh.style.transition = 'transform .2s ease-in'; sh.style.transform = 'translateY(100%)';
      setTimeout(() => { root.classList.add('hidden'); sh.style.transition = ''; sh.style.transform = ''; }, 200);
      return;
    }
    sh.classList.add('closing');
    setTimeout(() => { root.classList.add('hidden'); sh.classList.remove('closing'); }, 230);
  }
  /* Swipe down to close: from the handle area anytime, or anywhere on the panel when it is scrolled to the top. */
  (function swipeToClose() {
    const sh = document.querySelector('#sheetRoot .sheet');
    let y0 = 0, t0 = 0, dy = 0, active = false;
    sh.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      const onTop = e.target.closest('.sheet-top');
      const inField = e.target.closest('input, textarea, select');
      if (!onTop && (sh.scrollTop > 0 || inField)) return;
      active = true; y0 = e.touches[0].clientY; t0 = Date.now(); dy = 0;
    }, { passive: true });
    sh.addEventListener('touchmove', e => {
      if (!active) return;
      dy = e.touches[0].clientY - y0;
      if (dy <= 0) { if (sh.style.transform) sh.style.transform = ''; if (!e.target.closest('.sheet-top')) active = false; return; }
      if (e.cancelable) e.preventDefault(); // stop the page bouncing while dragging the panel
      sh.classList.add('dragging'); sh.style.transform = `translateY(${dy}px)`;
    }, { passive: false });
    const end = () => {
      if (!active) return; active = false; sh.classList.remove('dragging');
      const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.5;
      if (dy > 110 || fast) closeSheet();
      else if (dy > 0) { sh.style.transition = 'transform .25s cubic-bezier(.2,.8,.2,1)'; sh.style.transform = ''; setTimeout(() => { sh.style.transition = ''; }, 260); }
    };
    sh.addEventListener('touchend', end); sh.addEventListener('touchcancel', end);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  })();
  function subjectOptions(sel, allowNone) {
    return (allowNone !== false ? `<option value="">${subjects().length ? '— None —' : 'No subjects yet'}</option>` : '') + subjects().map(s => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  }
  const formData = form => Object.fromEntries(new FormData(form).entries());

  function catPicker(key) {
    const m = state.eventMeta[key] || {}, cur = m.category || (m.studyOverride === 'study' ? 'study' : '') || 'auto';
    const auto = (() => { const e = state.calEvents[key]; if (!e) return ''; const had = key in state.eventMeta, saved = state.eventMeta[key]; state.eventMeta[key] = Object.assign({}, saved, { category: null, studyOverride: null }); const c = C.eventCategory(state, e); if (had) state.eventMeta[key] = saved; else delete state.eventMeta[key]; return c; })();
    return `<h3>CATEGORY</h3><div class="seg catseg">${[['auto', 'AUTO' + (auto && auto !== 'ignore' ? ' · ' + CAT[auto].label : '')], ...cats().map(c => [c.id, c.label.toUpperCase()]), ['ignore', 'HIDE']].map(([k, l]) =>
      `<button class="${cur === k ? 'on' : ''}" data-action="set-cat" data-key="${esc(key)}" data-cat="${esc(k)}">${esc(l)}</button>`).join('')}</div>
      <div class="small faint">AUTO uses calendar settings and keywords. HIDE removes the event from Orbit (not from Google).</div>`;
  }
  function openEvent(key) {
    const e = state.calEvents[key];
    if (!e) return;
    if (C.eventCategory(state, e) === 'study') return openBlock(key);
    openSheet(() => {
      const ev = state.calEvents[key]; if (!ev) return null;
      const cat = C.eventCategory(state, ev), cal = state.settings.calendars[ev.calendarId] || {};
      if (cat === 'study') { setTimeout(() => openBlock(key), 0); return ''; }
      return `<h2>${esc(ev.summary)}</h2>
        <div class="muted small" style="margin-top:-10px;margin-bottom:6px">${ev.allDay ? 'ALL DAY · ' + esc(fmtDate(ev.start)) : esc(fmtDate(ev.start, { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase()) + ' · ' + fmtTime(ev.start) + '–' + fmtTime(ev.end) + ' · ' + fmtDur(ev.end - ev.start)} · ${esc(cal.name || '')}</div>
        <div style="margin:8px 0 2px">${tag(cat === 'ignore' ? 'allday' : cat)}</div>
        ${catPicker(key)}
        ${cat === 'work' && +state.settings.hourlyRate ? `<h3>EARNINGS</h3><div class="small">EST. ${eur((ev.end - ev.start) / H * state.settings.hourlyRate)} GROSS</div>` : ''}
        <div class="btns">${ev.htmlLink ? `<a class="btn sm" href="${esc(ev.htmlLink)}" target="_blank" rel="noopener">${ICON.ext} OPEN IN GOOGLE CALENDAR</a>` : ''}</div>`;
    });
  }
  function openBlock(key) {
    openSheet(() => {
      const b = C.studyBlocks(state, { includeRemoved: true }).find(x => x.key === key);
      if (!b) return null;
      const sessions = C.liveSessions(state).filter(s => s.taskRef === 'cal:' + key);
      const linked = sessions.reduce((a, s) => a + s.end - s.start, 0);
      const cal = state.settings.calendars[state.calEvents[key].calendarId] || {};
      return `<h2>${esc(b.title)}</h2>
        <div class="muted small" style="margin-top:-10px;margin-bottom:14px">${esc(fmtDate(b.start, { weekday: 'long', day: 'numeric', month: 'long' }))} · ${fmtTime(b.start)}–${fmtTime(b.end)} · ${fmtDur(b.plannedMs)} planned · ${esc(cal.name || '')}</div>
        ${b.removed ? '<div class="banner warn" style="margin-bottom:12px">This event was deleted or cancelled in Google Calendar. It is kept here because you completed it.</div>' : ''}
        <label class="switch" style="border-top:1px solid var(--line)"><span><b>Completed</b><div class="small muted">Stored in Orbit, not in your calendar</div></span><input type="checkbox" data-action="block-complete-switch" data-key="${esc(key)}" ${b.completed ? 'checked' : ''}><span class="knob"></span></label>
        <form data-form="block" data-key="${esc(key)}">
        <label class="f" style="margin-top:12px"><span>Subject</span><select name="subjectId">${subjectOptions(b.subjectId)}</select></label>
        <label class="f"><span>Notes</span><textarea name="notes" placeholder="Optional notes">${esc(b.notes)}</textarea></label>
        <button class="btn primary block" type="submit">Save</button></form>
        <h3>Actual time</h3>
        <div class="small muted">${sessions.length ? fmtDur(linked) + ' logged for this block' : 'No actual time logged for this block.'}</div>
        <div class="btns"><button class="btn sm" data-action="log-for-block" data-key="${esc(key)}">${ICON.plus} Log time</button><button class="btn sm" data-action="timer-for-block" data-key="${esc(key)}">${ICON.play} Start timer</button></div>
        <h3>Calendar</h3>
        <div class="btns">${b.htmlLink ? `<a class="btn sm" href="${esc(b.htmlLink)}" target="_blank" rel="noopener">${ICON.ext} Open in Google Calendar</a>` : ''}
        ${state.settings.writeBack && !b.removed ? `<button class="btn sm" data-action="gcal-mark" data-key="${esc(key)}" ${b.gcalMarked ? 'disabled' : ''}>${b.gcalMarked ? '✓ Marked in Google' : 'Mark done in Google Calendar'}</button>` : ''}
</div>${catPicker(key)}`;
    });
  }

  function completeBlockFlow(key) {
    const b = C.studyBlocks(state, { includeRemoved: true }).find(x => x.key === key);
    if (!b) return;
    if (b.completed) { commit(() => setMeta(key, { completed: false, completedAt: 0 })); return; }
    const hasLinked = C.liveSessions(state).some(s => s.taskRef === 'cal:' + key);
    if (hasLinked || b.start > T()) { commit(() => setMeta(key, { completed: true, completedAt: T() })); toast('Marked complete'); return; }
    openSheet(`<h2>Complete “${esc(subj(b.subjectId) ? subjName(b.subjectId) : b.title)}”</h2>
      <div class="muted small" style="margin-top:-8px">A calendar block only shows what you planned. Log what you actually studied so your stats stay honest.</div>
      <div class="list" style="margin-top:16px">
        <button class="btn primary block" data-action="complete-log-planned" data-key="${esc(key)}">Done · I studied the planned ${fmtDur(b.plannedMs)}</button>
        <button class="btn block" data-action="log-for-block" data-key="${esc(key)}" data-complete="1">Done · log a different amount</button>
        <button class="btn ghost block" data-action="complete-nolog" data-key="${esc(key)}">Done · don't log time</button>
      </div>`);
  }

  function openTaskEditor(id) {
    openSheet(() => {
      const t = id ? state.tasks[id] : null;
      if (id && (!t || t.deleted)) return null;
      const steps = t ? (t.steps || []) : [], doneN = steps.filter(x => x.done).length, pct = steps.length ? Math.round(doneN / steps.length * 100) : 0;
      const stepsUi = t ? `<h3>STEPS ${steps.length ? `<span class="faint">${doneN}/${steps.length} · ${t.completed ? 100 : pct}%</span>` : ''}</h3>
        ${steps.length ? `<div class="progress" style="margin-bottom:8px"><span style="width:${t.completed ? 100 : pct}%"></span></div>` : ''}
        <div class="steps">${steps.map(x => `<div class="step ${x.done ? 'done' : ''}"><button type="button" class="check ${x.done ? 'on' : ''}" data-action="step-toggle" data-id="${esc(id)}" data-s="${esc(x.id)}" aria-label="Toggle step">${ICON.check}</button><span class="grow">${esc(x.title)}</span><button type="button" class="icon-btn" data-action="step-del" data-id="${esc(id)}" data-s="${esc(x.id)}" aria-label="Remove step">✕</button></div>`).join('')}</div>
        <div class="row" style="margin-top:6px"><input type="text" id="newStep" placeholder="Add a step…" class="grow" enterkeyhint="done" aria-label="New step"><button type="button" class="btn" data-action="step-add" data-id="${esc(id)}">${ICON.plus}</button></div>
        <div class="small faint" style="margin-top:6px">Break it into steps you can finish in one sitting. The task completes when every step is done.</div>` : '';
      const spent = t ? C.taskTimeById(state, id) : 0, running = state.timer && state.timer.taskRef === 'task:' + id;
      const timeUi = t && !t.completed ? `<div class="card tasktime"><div class="row between"><div><div class="card-t">TIME SPENT</div><div class="tt-v">${spent ? fmtDur(spent) : '—'}${running ? ` <span class="small" style="color:var(--c-study)">+ running</span>` : ''}</div></div>
        ${running ? `<button class="btn primary sm" data-action="timer-stop">${ICON.stop} STOP</button>` : `<button class="btn sm" data-action="task-timer" data-id="${esc(id)}" ${state.timer ? 'disabled title="Another timer is running"' : ''}>${ICON.play} TRACK TIME</button>`}</div>
        <div class="small faint" style="margin-top:6px">Task time is kept separate from study hours.</div></div>` : (t && spent ? `<div class="small faint" style="margin-bottom:8px">TIME SPENT ${fmtDur(spent)}</div>` : '');
      return `<h2>${t ? esc(t.title) : 'New task'}</h2>${timeUi}${stepsUi}
        ${t ? '<h3>DETAILS</h3>' : ''}<form data-form="task" data-id="${esc(id || '')}">
        <label class="f"><span>Title</span><input type="text" name="title" required value="${esc(t ? t.title : '')}" placeholder="e.g. Physics problem set 4"></label>
        <div class="two"><label class="f"><span>Type</span><select name="type">${[['assignment', 'Assignment (study)'], ['revision', 'Revision (study)'], ...otherCats().map(c => [c.id, c.label]), ['other', 'Other']].map(([k, l]) => `<option value="${esc(k)}" ${(t ? t.type : 'assignment') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="f"><span>Subject</span><select name="subjectId">${subjectOptions(t && t.subjectId)}</select></label></div>
        <label class="f"><span>Deadline</span><input type="datetime-local" name="due" value="${esc(toLocalInput(t ? t.due : 0))}"></label>
        ${t ? '' : `<label class="f"><span>Steps (optional, one per line)</span><textarea name="steps" placeholder="Read chapter 3&#10;Questions 1–6&#10;Check answers"></textarea></label>`}
        <label class="f"><span>Notes</span><textarea name="notes" placeholder="Optional">${esc(t ? t.notes || '' : '')}</textarea></label>
        <button class="btn primary block" type="submit">${t ? 'Save' : 'Add task'}</button>
        ${t ? `<div class="btns"><button type="button" class="btn danger block" data-action="delete-task" data-id="${esc(id)}">Delete task</button></div>` : ''}</form>`;
    });
  }

  function openSessionEditor(id, preset) {
    const s = id ? state.sessions[id] : null;
    preset = preset || {};
    const now = T();
    const start = s ? s.start : preset.start || now - H, end = s ? s.end : preset.end || now;
    openSheet(`<h2>${s ? 'Edit session' : 'Log study session'}</h2><form data-form="session" data-id="${esc(id || '')}" data-taskref="${esc(s ? s.taskRef || '' : preset.taskRef || '')}" data-complete="${preset.complete ? '1' : ''}">
      <label class="f"><span>Subject</span><select name="subjectId">${subjectOptions(s ? s.subjectId : preset.subjectId)}</select></label>
      <div class="two"><label class="f"><span>Start</span><input type="datetime-local" name="start" required value="${esc(toLocalInput(start))}"></label>
      <label class="f"><span>End</span><input type="datetime-local" name="end" required value="${esc(toLocalInput(end))}"></label></div>
      <div class="small muted" id="durPreview" style="margin:-4px 0 12px 2px">Duration: ${fmtDur(end - start)}</div>
      <label class="f"><span>Notes</span><textarea name="notes" placeholder="What did you cover?">${esc(s ? s.notes || '' : '')}</textarea></label>
      <button class="btn primary block" type="submit">${s ? 'Save' : 'Save session'}</button>
      ${s ? `<div class="btns"><button type="button" class="btn danger block" data-action="delete-session" data-id="${esc(id)}">Delete session</button></div>` : ''}</form>`);
  }

  function openSubjectEditor(id) { openSheet(() => subjectSheet(id)); }
  function subjectSheet(id) {
    const s = id ? state.subjects[id] : null;
    if (id && (!s || s.deleted)) return null;
    const color = s ? s.color : C.PALETTE[subjects().length % C.PALETTE.length];
    const now = T(), w = ws(now), we = C.addDays(w, 7);
    let extra = '';
    if (s) {
      const exams = Object.values(state.exams).filter(e => !e.deleted && e.subjectId === id).sort((a, b) => a.date - b.date);
      const tasks = C.manualTasks(state).filter(t => t.subjectId === id).sort((a, b) => a.completed - b.completed);
      const sess = C.liveSessions(state).filter(x => x.subjectId === id);
      extra = `<div class="stats" style="margin-top:4px"><div class="card"><div class="stat-l">This week</div><div class="stat-v">${fmtH(C.actualMs(state, w, we, id))}</div><div class="stat-s">${fmtH(C.plannedMs(state, w, we, id))} planned</div></div>
        <div class="card"><div class="stat-l">Total</div><div class="stat-v">${fmtH(C.actualMs(state, 0, 8.64e15, id))}</div><div class="stat-s">${sess.length} sessions</div></div></div>
        <h3>Exams</h3>${exams.length ? `<div class="list">${exams.map(examItem).join('')}</div>` : '<div class="small muted">No exams.</div>'}
        <h3>Tasks & assignments</h3>${tasks.length ? `<div class="list">${tasks.slice(0, 12).map(taskItem).join('')}</div>` : '<div class="small muted">No tasks.</div>'}
        <h3>Study history</h3>${sess.length ? `<div class="list">${sess.slice(0, 10).map(x => `<div class="item" data-action="open-session" data-id="${esc(x.id)}"><div class="grow"><div class="title">${esc(fmtDate(x.start))}</div><div class="sub">${fmtTime(x.start)}–${fmtTime(x.end)}${x.notes ? ' · ' + esc(x.notes.slice(0, 40)) : ''}</div></div><b>${fmtDur(x.end - x.start)}</b></div>`).join('')}</div>` : '<div class="small muted">No sessions yet.</div>'}`;
    }
    return (`<h2>${s ? esc(s.name) : 'New subject'}</h2>${extra}
      <h3>${s ? 'Edit' : ''}</h3><form data-form="subject" data-id="${esc(id || '')}">
      <label class="f"><span>Name</span><input type="text" name="name" required value="${esc(s ? s.name : '')}" placeholder="e.g. Mathematics"></label>
      <label class="f"><span>Calendar aliases (comma separated)</span><input type="text" name="aliases" value="${esc(s ? s.aliases || '' : '')}" placeholder="e.g. Wiskunde, Math B"></label>
      <div class="f"><span class="small muted" style="display:block;font-weight:650;margin:0 0 6px 2px">Accent color</span><div class="swatches">${C.PALETTE.map(c => `<button type="button" class="swatch ${c === color ? 'on' : ''}" style="background:${c}" data-action="pick-color" data-color="${c}"></button>`).join('')}<input type="color" name="color" value="${esc(color)}"></div></div>
      <button class="btn primary block" type="submit" style="margin-top:14px">${s ? 'Save' : 'Create subject'}</button>
      ${s ? `<div class="btns"><button type="button" class="btn danger block" data-action="delete-subject" data-id="${esc(id)}">Delete subject</button></div>` : ''}</form>`);
  }

  function openExamEditor(id) {
    openSheet(() => {
      const e = id ? state.exams[id] : null;
      if (id && (!e || e.deleted)) return null;
      const p = e ? C.examProgress(e) : { pct: 0 };
      const topics = e ? e.topics || [] : [];
      return `<h2>${e ? esc(e.name) : 'New exam'}</h2>
        ${e ? `<div class="card" style="margin-bottom:10px"><div class="row between"><div><div class="card-t">Revision</div><div class="big" style="font-size:28px">${p.pct}%</div></div><div style="text-align:right"><div class="big" style="font-size:28px">${e.date ? C.daysUntil(e.date, T()) : '–'}</div><div class="small muted">days left</div></div></div><div style="margin-top:10px">${examBar(p)}</div>
          ${p.counts ? `<div class="legend">${Object.keys(ST_LABEL).map(k => `<span><span class="dotc" style="background:${ST_COLOR[k]}"></span>${ST_LABEL[k]} ${p.counts[k]}</span>`).join('')}</div>` : ''}</div>` : ''}
        <form data-form="exam" data-id="${esc(id || '')}">
        <label class="f"><span>Exam name</span><input type="text" name="name" required value="${esc(e ? e.name : '')}" placeholder="e.g. Calculus midterm"></label>
        <div class="two"><label class="f"><span>Subject</span><select name="subjectId">${subjectOptions(e && e.subjectId)}</select></label>
        <label class="f"><span>Date</span><input type="date" name="date" required value="${esc(toDateInput(e ? e.date : 0))}"></label></div>
        ${!topics.length ? `<label class="f"><span>Revision progress (no topics yet): <b id="progVal">${Math.round(e ? e.progress || 0 : 0)}%</b></span><input type="range" name="progress" min="0" max="100" step="5" value="${Math.round(e ? e.progress || 0 : 0)}"></label>` : ''}
        <label class="f"><span>Notes</span><textarea name="notes" placeholder="Format, allowed materials, …">${esc(e ? e.notes || '' : '')}</textarea></label>
        <button class="btn primary block" type="submit">${e ? 'Save' : 'Add exam'}</button></form>
        ${e ? `<h3>Topics / chapters</h3>
          ${topics.map(t => `<div class="topic"><div class="name">${esc(t.name)}</div><button class="status-btn st-${esc(t.status)}" data-action="topic-cycle" data-exam="${esc(id)}" data-topic="${esc(t.id)}">${ST_LABEL[t.status] || ST_LABEL.not_started}</button><button class="icon-btn" style="width:34px;height:34px" data-action="topic-del" data-exam="${esc(id)}" data-topic="${esc(t.id)}" aria-label="Remove topic">×</button></div>`).join('')}
          <form data-form="topic" data-exam="${esc(id)}" class="row" style="margin-top:12px"><input type="text" name="name" placeholder="Add topic, e.g. Chapter 3 — Integrals" required class="grow"><button class="btn" type="submit">${ICON.plus}</button></form>
          <div class="small faint" style="margin-top:6px">Tap a status to cycle: Not started → In progress → Revised → Needs revision.</div>
          <div class="btns"><button type="button" class="btn danger block" data-action="delete-exam" data-id="${esc(id)}">Delete exam</button></div>` : ''}`;
    });
  }

  /* ----- Habit sheets ----- */
  const DOW = [[1, 'MO'], [2, 'TU'], [3, 'WE'], [4, 'TH'], [5, 'FR'], [6, 'SA'], [0, 'SU']];
  function openHabitEditor(id, preset) {
    preset = preset || {};
    const h = id ? hab(id) : (preset.stackAfter ? { stackAfter: preset.stackAfter, type: 'daily', category: (hab(preset.stackAfter) || {}).category } : null), activeN = C.liveHabits(state).filter(x => x.status === 'active').length;
    const type = h ? h.type : 'daily', days = h ? h.days || [] : [1, 2, 3, 4, 5];
    const others = C.liveHabits(state).filter(x => x.id !== id && x.status === 'active');
    openSheet(`<h2>${id ? 'Edit habit' : 'New habit'}</h2>
      ${!id ? (() => { const r = C.newHabitReadiness(state, T(), state.settings.weekStartsOn); return r.ready ? '' : `<div class="banner" style="margin:0 0 12px;display:block"><b>Timing tip:</b> ${r.busy.map(x => esc(x.name)).join(' & ')} ${r.busy.length > 1 ? 'are' : 'is'} still forming. Habits stick better one or two at a time${r.waitDays ? ` — the slot frees up in ~${r.waitDays} days` : ''}. You can still add it.</div>`; })() : ''}
      <form data-form="habit" data-id="${esc(id || '')}">
      <label class="f"><span>1 · What will you do?</span><input type="text" name="name" required maxlength="80" value="${esc(h ? h.name : '')}" placeholder="e.g. Read 10 pages"></label>
      ${(() => { const gs = C.liveGoals(state), sel = h ? h.goalIds || [] : preset.goalIds || [];
        return `<div class="f"><span class="flabel">Contributes to goal(s)</span>${gs.length ? `<div class="gpick">${gs.map(g => `<label class="gopt"><input type="checkbox" name="goalIds" value="${esc(g.id)}" ${sel.includes(g.id) ? 'checked' : ''}><span>${esc(goalLabel(g))}</span></label>`).join('')}</div>` : '<div class="small faint">No goals yet — create one under Habits → Goals.</div>'}</div>`; })()}
      <label class="f"><span>2 · Who are you becoming? <em class="faint">(identity)</em></span><input type="text" name="identity" maxlength="100" value="${esc(h ? h.identity || '' : '')}" placeholder="someone who reads every day"></label>
      <div class="small faint" style="margin:-8px 0 12px 2px">Shown as “I am ___” — every completion is a vote for this identity.</div>
      <label class="f"><span>Category · feeds this planet</span><select name="category">${cats().map(c => `<option value="${esc(c.id)}" ${(h ? h.category : state.settings.fallbackCategory) === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
      <div class="f"><span class="flabel">3 · How often?</span>
        <div class="seg freqseg">${[['daily', 'DAILY'], ['weekdays', 'DAYS'], ['weekly', '× / WEEK'], ['once', 'ONCE']].map(([k, l]) => `<button type="button" class="${type === k ? 'on' : ''}" data-action="freq-type" data-t="${k}">${l}</button>`).join('')}</div>
        <input type="hidden" name="type" value="${esc(type)}">
        <div class="freq-days chips ${type === 'weekdays' ? '' : 'hidden'}">${DOW.map(([d, l]) => `<button type="button" class="chip ${days.includes(d) ? 'on' : ''}" data-action="day-chip" data-d="${d}">${l}</button>`).join('')}<input type="hidden" name="days" value="${esc(days.join(','))}"></div>
        <div class="freq-week ${type === 'weekly' ? '' : 'hidden'}"><label class="f" style="max-width:180px"><span>Times per week</span><input type="text" inputmode="numeric" name="perWeek" value="${h && h.perWeek ? h.perWeek : 3}"></label></div>
        <div class="small faint freq-once ${type === 'once' ? '' : 'hidden'}">A one-time behaviour, e.g. “set up my desk”. It completes once and moves to the archive.</div>
      </div>
      <h3>4 · Plan it <em class="faint">(implementation intention)</em></h3>
      ${others.length ? `<label class="f"><span>Stack after an existing habit</span><select name="stackAfter"><option value="">— none —</option>${others.map(x => `<option value="${esc(x.id)}" ${h && h.stackAfter === x.id ? 'selected' : ''}>After: ${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <label class="f"><span>When… (cue / existing routine)</span><input type="text" name="cue" maxlength="80" value="${esc(h ? h.cue || '' : '')}" placeholder="After I make coffee"></label>
      <label class="f"><span>Where</span><input type="text" name="where" maxlength="60" value="${esc(h ? h.where || '' : '')}" placeholder="at my desk"></label>
      <h3>5 · Make it easy</h3>
      <label class="f"><span>Minimum version for hard days</span><input type="text" name="tiny" maxlength="80" value="${esc(h ? h.tiny || '' : '')}" placeholder="Read 1 page"></label>
      <div class="small faint" style="margin:-8px 0 12px 2px">Showing up beats perfect. The minimum version still counts (6 pts vs 10).</div>
      <label class="f"><span>Environment: what will you prepare / remove?</span><input type="text" name="env" maxlength="100" value="${esc(h ? h.env || '' : '')}" placeholder="Book on my pillow, phone in the other room"></label>
      <button class="btn primary block" type="submit">${id ? 'Save' : 'Create habit'}</button></form>`);
  }
  /** GitHub / LeetCode-style year grid. cell(x) → { cls, attrs } for each past day. Starts scrolled to the current week. */
  const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  function heatmapHtml(cols, color, cell) {
    const wso = state.settings.weekStartsOn || 0, today = todayKey();
    const days = [0, 1, 2, 3, 4, 5, 6].map(r => `<span>${r % 2 === 0 && r < 6 ? WD[(wso + r) % 7] : ''}</span>`).join('');
    let months = '', prevM = -1;
    cols.forEach((c, i) => { const m = new Date(c[0].t).getMonth(); months += `<span>${m !== prevM && i < cols.length - 1 ? new Date(c[0].t).toLocaleDateString('en', { month: 'short' }).toUpperCase() : ''}</span>`; prevM = m; });
    let cells = '';
    for (const c of cols) for (const x of c) {
      if (x.future) { cells += '<i class="hc fut"></i>'; continue; }
      const o = cell(x); cells += `<i class="hc ${o.cls || ''}${x.k === today ? ' now' : ''}" ${o.attrs || ''}></i>`;
    }
    return `<div class="hm" style="--hc:${esc(color)};--n:${cols.length}"><div class="hm-days">${days}</div><div class="hm-scroll"><div class="hm-in"><div class="hm-months">${months}</div><div class="hm-grid">${cells}</div></div></div></div>`;
  }
  const hmScale = '<span class="hm-scale">LESS <i class="hc l0"></i><i class="hc l1"></i><i class="hc l2"></i><i class="hc l3"></i><i class="hc l4"></i> MORE</span>';
  function activityCard(all) {
    const f = ui.hmFilter && all.some(x => x.id === ui.hmFilter) ? all.filter(x => x.id === ui.hmFilter) : all;
    const one = f.length === 1 && ui.hmFilter ? f[0] : null, color = one ? catColor(one.category) : 'var(--up)';
    const cols = C.habitHeatmap(state, f, T(), 53, state.settings.weekStartsOn), st = C.habitStreaks(state, f, T());
    const name = id => esc(hab(id)?.name || '');
    const grid = heatmapHtml(cols, color, x => {
      const when = new Date(x.t).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      const info = one ? `${when} · ${x.done ? (C.habitLog(state, one.id, x.k)?.tiny ? 'done (minimum)' : 'done') : x.of ? 'not done' : 'rest day'}`
        : `${when} · ${x.done}/${x.of || x.done} habits${x.ids.length ? ': ' + x.ids.map(name).join(', ') : ''}`;
      return { cls: 'l' + x.level, attrs: `data-action="hm-cell" data-info="${esc(info)}"` };
    });
    const sel = `<select class="hm-filter" data-action="hm-filter" aria-label="Show habit"><option value="">ALL HABITS</option>${all.map(x => `<option value="${esc(x.id)}" ${ui.hmFilter === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
    return `<div class="section-t">ACTIVITY</div><div class="card hmcard">
      <div class="row between" style="gap:8px;align-items:flex-start"><div><span class="hm-big">${st.yearTotal}</span><div class="small faint">COMPLETIONS IN THE PAST YEAR</div></div>${all.length > 1 ? sel : ''}</div>
      <div class="hm-stats"><div><div class="stat-l">CURRENT STREAK</div><div class="hm-sv">${st.current}<small> ${st.current === 1 ? 'DAY' : 'DAYS'}</small></div></div><div><div class="stat-l">MAX STREAK</div><div class="hm-sv">${st.max}<small> DAYS</small></div></div><div><div class="stat-l">ACTIVE DAYS</div><div class="hm-sv">${st.activeDays}</div></div></div>
      ${grid}
      <div class="hm-foot"><span id="hmInfo" class="faint">TAP A DAY</span>${hmScale}</div></div>`;
  }
  function habitGrid(h) {
    // full year for one habit; the past 7 days stay tappable to correct the log
    const today = C.startOfDay(T()), cols = C.habitHeatmap(state, [h], T(), 53, state.settings.weekStartsOn), st = C.habitStreaks(state, [h], T());
    const grid = heatmapHtml(cols, catColor(h.category), x => {
      const log = C.habitLog(state, h.id, x.k), editable = today - x.t < 7 * C.DAY && x.t >= C.habitStartDay(h);
      const sched = h.type === 'daily' || (h.type === 'weekdays' && (h.days || []).includes(new Date(x.t).getDay()));
      return { cls: (log ? (log.tiny ? 'l2' : 'l4') : 'l0') + (!log && sched && x.t >= C.habitStartDay(h) && h.status === 'active' ? ' sched' : '') + (editable ? ' ed' : ''), attrs: editable ? `data-action="habit-day" data-id="${esc(h.id)}" data-k="${x.k}" title="${x.k}"` : `title="${x.k}"` };
    });
    return `<div class="hm-stats" style="margin:0 0 10px"><div><div class="stat-l">CURRENT STREAK</div><div class="hm-sv">${st.current}<small> DAYS</small></div></div><div><div class="stat-l">MAX STREAK</div><div class="hm-sv">${st.max}<small> DAYS</small></div></div><div><div class="stat-l">PAST YEAR</div><div class="hm-sv">${st.yearTotal}<small> ×</small></div></div></div>
      ${grid}<div class="legend"><span><i class="hc l4"></i>DONE</span><span><i class="hc l2"></i>MIN</span><span><i class="hc l0 sched"></i>OPEN DAY</span><span class="faint">TAP LAST 7 DAYS TO CORRECT</span></div>`;
  }
  function openHabit(id) {
    openSheet(() => {
      const h = hab(id); if (!h || h.deleted) return null;
      const c = C.habitConsistency(state, h, T(), 28, state.settings.weekStartsOn), total = C.habitLogs(state, h.id).length;
      const plan = habitPlan(h), up = C.levelUpReady(state, h, T(), state.settings.weekStartsOn);
      return `<h2>${esc(h.name)}</h2>
        ${h.identity ? `<div class="identity">I am ${esc(h.identity)}.</div>` : ''}
        ${C.goalIdsOf(state, h).length ? `<div class="hgoals big">CONTRIBUTES TO ${C.goalIdsOf(state, h).map(gid => `<button data-action="open-goal" data-id="${esc(gid)}">${esc(goalLabel(state.goals[gid]))} ›</button>`).join('')}</div>` : ''}
        <div class="row wrap" style="gap:6px;margin:8px 0 2px">${tag(h.category)}<span class="pill">${FREQ_LABEL(h)}</span>${h.status !== 'active' ? `<span class="pill warn">${h.status.toUpperCase()}</span>` : ''}${h.level > 1 ? `<span class="pill">LEVEL ${h.level}</span>` : ''}</div>
        ${up ? `<div class="card levelup"><div class="card-t" style="color:var(--accent)">READY TO GROW?</div><div class="small muted" style="margin:4px 0 8px">You've been consistent for two weeks. A small step up keeps it interesting — or stay here, that's fine too.</div>
          <form data-form="habit-levelup" data-id="${esc(h.id)}" class="row"><input type="text" name="name" value="${esc(h.name)}" class="grow" aria-label="New version"><button class="btn sm primary" type="submit">LEVEL UP</button></form>
          <div class="btns"><button class="btn sm ghost" data-action="habit-levelup-later" data-id="${esc(h.id)}">NOT NOW</button></div></div>` : ''}
        <div class="stats" style="margin-top:12px"><div class="card"><div class="stat-l">TIMES DONE</div><div class="stat-v">${total}</div><div class="stat-s">ALL TIME · NEVER RESETS</div></div>
          <div class="card"><div class="stat-l">LAST 4 WEEKS</div><div class="stat-v">${c.pct == null ? '—' : c.done}<small>${c.pct == null ? '' : '/' + c.of}</small></div><div class="stat-s">${c.pct == null ? 'JUST STARTED' : Math.round(c.pct * 100) + '% OF OPEN DAYS'}</div></div></div>
        ${h.type !== 'once' ? `<h3>PAST YEAR</h3>${habitGrid(h)}` : ''}
        ${formationBlock(h)}
        <h3>PLAN</h3><div class="plan">
          <div><span class="faint">WHEN</span>${plan ? esc(plan) : '<span class="faint">not set</span>'}</div>
          <div><span class="faint">MINIMUM</span>${h.tiny ? esc(h.tiny) : '<span class="faint">not set</span>'}</div>
          <div><span class="faint">SETUP</span>${h.env ? esc(h.env) : '<span class="faint">not set</span>'}</div></div>
        <div class="btns"><button class="btn sm" data-action="edit-habit" data-id="${esc(h.id)}">EDIT</button>
          ${h.status === 'active' ? `<button class="btn sm" data-action="habit-status" data-id="${esc(h.id)}" data-s="paused">PAUSE</button>` : `<button class="btn sm" data-action="habit-status" data-id="${esc(h.id)}" data-s="active">RESUME</button>`}
          ${h.status !== 'archived' ? `<button class="btn sm" data-action="habit-status" data-id="${esc(h.id)}" data-s="archived">ARCHIVE</button>` : ''}
          <button class="btn sm danger" data-action="habit-delete" data-id="${esc(h.id)}">DELETE</button></div>
        <div class="small faint" style="margin-top:8px">Pause for holidays or busy weeks; archive when a habit is automatic. Both keep your progress in the system.</div>`;
    });
  }
  /* completion feedback */
  function celebrate(id, pts, identity) {
    setTimeout(() => {
      const row = document.querySelector(`[data-hrow="${CSS.escape(id)}"]`);
      if (row) { row.classList.remove('pop'); void row.offsetWidth; row.classList.add('pop'); const f = document.createElement('span'); f.className = 'ptsfloat'; f.textContent = '✓'; row.appendChild(f); setTimeout(() => f.remove(), 1100); }
    }, 20);
    toast(identity ? `✓ A vote for: I am ${identity}` : `✓ Done`);
  }

  /* ----- Habit formation: curve, self-check popup, formed popup, readiness ----- */
  function phaseLabel(h) {
    if (h.automaticAt) return '<span class="pill formed">FORMED ✓</span>';
    if (h.type === 'once') return '';
    return `<span class="faint">FORMING · ~${Math.round(C.estAutomaticity(state, h) * 100)}%</span>`;
  }
  function formationCurve(h) {
    const reps = C.habitLogs(state, h.id).length, W = 320, Hh = 110, pl = 4, pb = 16, maxX = Math.max(100, reps + 10);
    const x = r => pl + (W - pl * 2) * r / maxX, y = a => 6 + (Hh - pb - 6) * (1 - a);
    let d = ''; for (let r = 0; r <= maxX; r += 2) d += (r ? 'L' : 'M') + x(r).toFixed(1) + ',' + y(1 - Math.exp(-C.AUTO_K * r)).toFixed(1);
    const cur = 1 - Math.exp(-C.AUTO_K * reps), col = catColor(h.category);
    return `<svg class="fcurve" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Estimated automaticity">
      <line x1="${x(66)}" x2="${x(66)}" y1="4" y2="${Hh - pb}" stroke="#2f343b" stroke-dasharray="3 3"/><text x="${x(66) + 3}" y="12">66 · TYPICAL PLATEAU</text>
      <path d="${d}" fill="none" stroke="#3a4049" stroke-width="1.5"/>
      <path d="${d.split('L').filter((_, i) => i * 2 <= reps).join('L')}" fill="none" stroke="${esc(col)}" stroke-width="2"/>
      <circle cx="${x(reps)}" cy="${y(cur)}" r="4" fill="${esc(col)}"/>
      <text x="${pl}" y="${Hh - 3}">0</text><text x="${W - pl}" y="${Hh - 3}" text-anchor="end">${maxX} REPETITIONS</text></svg>`;
  }
  function formationBlock(h) {
    if (h.type === 'once') return '';
    const reps = C.habitLogs(state, h.id).length, est = C.estAutomaticity(state, h), last = (h.autoChecks || []).slice(-1)[0];
    if (h.automaticAt) return `<h3>FORMATION</h3><div class="card formedcard"><b>FORMED ✓</b><div class="small muted" style="margin-top:4px">Since ${esc(fmtDate(h.automaticAt, { day: 'numeric', month: 'short', year: 'numeric' }))}${last ? ` · self-check ${last.score.toFixed(1)}/5` : ''}. You can keep tracking it, or archive it and let it run on autopilot. It keeps its place in your system either way.</div></div>`;
    const canCheck = T() - C.habitStartDay(h) >= 14 * C.DAY;
    return `<h3>FORMATION <span class="faint">· ESTIMATE</span></h3>${formationCurve(h)}
      <div class="small muted" style="margin-top:6px">~${Math.round(est * 100)}% automatic after ${reps} repetition${reps === 1 ? '' : 's'}. Automaticity grows fastest at the start and levels off — on average after about 66 days of repetition, but it varies a lot between people and habits. A missed day slows the curve; it never resets it.</div>
      ${last ? `<div class="small faint" style="margin-top:6px">LAST SELF-CHECK ${last.score.toFixed(1)}/5 · ${esc(fmtDate(last.at))}</div>` : ''}
      ${canCheck ? `<div class="btns"><button class="btn sm" data-action="auto-check" data-id="${esc(h.id)}">DOES IT FEEL AUTOMATIC? CHECK</button></div>` : ''}`;
  }
  function openAutoCheck(id, auto) {
    const h = hab(id); if (!h) return;
    const answers = [0, 0, 0, 0];
    openSheet(() => {
      const hh = hab(id); if (!hh) return null;
      return `<div class="small faint">${auto ? 'ORBIT NOTICED SOMETHING' : 'SELF-CHECK'}</div>
        <h2 style="margin-top:6px">Is “${esc(hh.name)}” becoming a habit?</h2>
        <div class="small muted" style="margin:-6px 0 14px">${auto ? `You've done it consistently for 3+ weeks. ` : ''}Four quick questions (SRBAI, a validated automaticity scale). Answer for how it feels now.</div>
        <form data-form="auto-check" data-id="${esc(id)}" data-auto="${auto ? 1 : ''}">
        ${C.SRBAI.map((q, i) => `<div class="srq"><div class="srq-t">${esc(q)}</div><div class="seg likert">${[1, 2, 3, 4, 5].map(v => `<button type="button" data-action="likert" data-q="${i}" data-v="${v}" class="${answers[i] === v ? 'on' : ''}">${v}</button>`).join('')}</div><input type="hidden" name="q${i}" value=""></div>`).join('')}
        <div class="row between small faint" style="margin:-2px 2px 12px"><span>1 = DISAGREE</span><span>5 = AGREE</span></div>
        <button class="btn primary block" type="submit">SEE RESULT</button></form>
        <div class="btns"><button class="btn sm ghost" data-action="auto-later" data-id="${esc(id)}">ASK ME IN 2 WEEKS</button></div>`;
    });
  }
  function openFormed(id) {
    const h = hab(id); if (!h) return;
    const r = C.newHabitReadiness(state, T(), state.settings.weekStartsOn);
    openSheet(`<div class="formedhero"><div class="formed-ring" style="--hc:${esc(catColor(h.category))}">✓</div>
      <h2 style="text-align:center;padding:0;margin:14px 0 6px">It's a habit.</h2>
      <div class="muted" style="text-align:center">“${esc(h.name)}” now runs mostly on autopilot.${h.identity ? `<br><span style="color:var(--accent)">I am ${esc(h.identity)}.</span>` : ''}</div></div>
      <div class="card" style="margin-top:16px"><div class="card-t">${r.ready ? 'YOU HAVE ROOM FOR A NEW HABIT' : 'ALMOST ROOM FOR A NEW HABIT'}</div><div class="small muted" style="margin-top:4px">${r.ready ? 'This is the best moment to start the next one: pick something small and stack it onto a habit that already runs.' : `Another habit is still forming. Give it ${r.waitDays ? '~' + r.waitDays + ' more days' : 'a bit more time'} before adding something new.`}</div></div>
      <div class="btns">${r.ready ? `<button class="btn primary" data-action="new-habit-after" data-id="${esc(id)}">${ICON.plus} ADD NEXT HABIT</button>` : ''}<button class="btn" data-action="close-sheet">KEEP TRACKING</button><button class="btn ghost" data-action="habit-status" data-id="${esc(id)}" data-s="archived">ARCHIVE · AUTOPILOT</button></div>`);
  }
  function readinessCard(compact) {
    const r = C.newHabitReadiness(state, T(), state.settings.weekStartsOn), hs = C.liveHabits(state);
    if (!hs.length) return '';
    const slots = Array.from({ length: r.max }, (_, i) => `<i class="slot ${i < r.busy.length ? 'busy' : ''}"></i>`).join('');
    const msg = r.ready
      ? (r.busy.length ? `One habit is still forming — you have room for one more.` : `Your current habits are settling. Good moment to add one small new habit.`)
      : r.busy.some(h => T() - C.habitStartDay(h) < 14 * C.DAY)
        ? `Your newest habit is under 2 weeks old. Let it settle first${r.waitDays ? ` (~${r.waitDays} days)` : ''}.`
        : `Focus on ${r.busy.map(h => esc(h.name)).join(' & ')} first${r.waitDays ? ` · ~${r.waitDays} days at your current pace` : ''}.`;
    return `<div class="card readiness ${r.ready ? 'ok' : ''}" ${compact ? '' : ''}><div class="row between"><div class="card-t">NEW HABIT SLOT</div><div class="slots">${slots}</div></div>
      <div class="small ${r.ready ? '' : 'muted'}" style="margin-top:6px">${r.ready ? '<b class="up">OPEN.</b> ' : '<b>NOT YET.</b> '}${msg}</div>
      ${compact ? '' : `<div class="small faint" style="margin-top:6px">Rule of thumb: build at most ${r.max} habits at a time. A habit frees its slot once it's consistent for 3 weeks, estimated 60%+ automatic, or confirmed by a self-check.</div>`}</div>`;
  }
  /* Orbit "realises" a habit: open the self-check automatically, at most once a day per device */
  function maybeAutoPrompt() {
    if (!$('#sheetRoot').classList.contains('hidden')) return;
    if (!['home', 'habits'].includes(ui.view)) return;
    const today = C.dayKey(T());
    try { if (localStorage.getItem('orbit:autoPrompt') === today) return; } catch (e) { }
    const h = C.liveHabits(state).find(x => C.autoCheckDue(state, x, T(), state.settings.weekStartsOn));
    if (!h) return;
    try { localStorage.setItem('orbit:autoPrompt', today); } catch (e) { }
    setTimeout(() => { if ($('#sheetRoot').classList.contains('hidden')) openAutoCheck(h.id, true); }, 900);
  }

  /* ----- Inbox sheets ----- */
  function parseCapture(text) {
    let t = ' ' + text + ' ', priority = null, category = null, link = '';
    const url = t.match(/https?:\/\/\S+/); if (url) { link = url[0]; t = t.replace(url[0], ' '); }
    if (/(^|\s)!!(\s|$)/.test(t)) { priority = 'high'; t = t.replace(/(^|\s)!!(?=\s|$)/, ' '); }
    else if (/(^|\s)!(\s|$)/.test(t)) { priority = 'med'; t = t.replace(/(^|\s)!(?=\s|$)/, ' '); }
    const hm = t.match(/(^|\s)#([\p{L}\p{N}_-]+)/u);
    if (hm) { const c = cats().find(c => c.id === hm[2].toLowerCase() || c.label.toLowerCase() === hm[2].toLowerCase()); if (c) { category = c.id; t = t.replace(hm[0], ' '); } }
    return { title: t.replace(/\s+/g, ' ').trim() || (link ? link : ''), priority, category, link };
  }
  function openInboxItem(id) {
    openSheet(() => {
      const i = state.inbox[id]; if (!i || i.deleted) return null;
      const st = i.status || 'open';
      return `<h2>${esc(i.title)}</h2><div class="small faint" style="margin-top:-10px">IN INBOX FOR ${age(i.createdAt) === 'NEW' ? 'LESS THAN A DAY' : age(i.createdAt)}${st !== 'open' ? ' · ' + st.toUpperCase() : ''}</div>
        <form data-form="inbox-item" data-id="${esc(id)}" style="margin-top:12px">
        <label class="f"><span>Title</span><input type="text" name="title" required value="${esc(i.title)}"></label>
        <div class="two"><label class="f"><span>Category</span><select name="category"><option value="">— none —</option>${cats().map(c => `<option value="${esc(c.id)}" ${i.category === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
        <label class="f"><span>Priority</span><select name="priority"><option value="">— none —</option>${Object.entries(PRIO).map(([k, p]) => `<option value="${k}" ${i.priority === k ? 'selected' : ''}>${p.name}</option>`).join('')}</select></label></div>
        <label class="f"><span>Link / reference</span><input type="text" name="link" value="${esc(i.link || '')}" placeholder="https://…" inputmode="url"></label>
        ${i.link && /^https?:\/\//.test(i.link) ? `<div style="margin:-6px 0 12px"><a href="${esc(i.link)}" target="_blank" rel="noopener" class="small">${ICON.ext} OPEN LINK</a></div>` : ''}
        <label class="f"><span>Notes</span><textarea name="notes" placeholder="Why, ideas, options…">${esc(i.notes || '')}</textarea></label>
        <button class="btn block" type="submit">SAVE</button></form>
        <h3>DECIDE</h3><div class="btns">
          ${st === 'open' ? `<button class="btn sm primary" data-action="inbox-promote" data-id="${esc(id)}">DO IT → TASK</button><button class="btn sm" data-action="inbox-status" data-id="${esc(id)}" data-s="done">DONE</button><button class="btn sm" data-action="inbox-status" data-id="${esc(id)}" data-s="dismissed">LET GO</button><button class="btn sm" data-action="inbox-status" data-id="${esc(id)}" data-s="archived">ARCHIVE</button>`
          : `<button class="btn sm" data-action="inbox-status" data-id="${esc(id)}" data-s="open">BACK TO INBOX</button>`}
          <button class="btn sm danger" data-action="inbox-delete" data-id="${esc(id)}">DELETE</button></div>`;
    });
  }
  let review = null;
  function startReview() {
    const open = C.liveInbox(state, 'open').sort((a, b) => (a.reviewedAt || a.createdAt || 0) - (b.reviewedAt || b.createdAt || 0));
    if (!open.length) { toast('Inbox is empty'); return; }
    review = { ids: open.map(i => i.id), i: 0, kept: 0, acted: 0 };
    openSheet(reviewStep);
  }
  function reviewStep() {
    if (!review) return null;
    while (review.i < review.ids.length && (!state.inbox[review.ids[review.i]] || (state.inbox[review.ids[review.i]].status || 'open') !== 'open')) review.i++;
    if (review.i >= review.ids.length) {
      const r = review; review = null;
      setTimeout(() => commit(() => setSettings({ lastInboxReview: T(), inboxSnoozeUntil: 0 })), 0);
      return `<h2>Inbox reviewed</h2><div class="muted">${r.kept} kept · ${r.acted} decided. Everything else is safely parked until next week.</div><div class="btns"><button class="btn primary" data-action="close-sheet">DONE</button></div>`;
    }
    const i = state.inbox[review.ids[review.i]];
    return `<div class="small faint">REVIEW ${review.i + 1} / ${review.ids.length}</div><div class="progress" style="margin:6px 0 16px"><span style="width:${review.i / review.ids.length * 100}%"></span></div>
      <h2 style="font-size:19px">${i.priority ? `<span class="${PRIO[i.priority].cls}">${PRIO[i.priority].label}</span> ` : ''}${esc(i.title)}</h2>
      <div class="small faint">WAITING ${age(i.createdAt)}${i.category ? ' · ' + esc(catOf(i.category).label.toUpperCase()) : ''}</div>
      ${i.notes ? `<div class="small muted" style="margin-top:8px;white-space:pre-wrap">${esc(i.notes)}</div>` : ''}
      ${i.link ? `<div style="margin-top:8px"><a class="small" href="${esc(i.link)}" target="_blank" rel="noopener">${ICON.ext} ${esc(i.link.slice(0, 48))}</a></div>` : ''}
      <div class="reviewgrid"><button class="btn" data-action="review-act" data-act="keep">KEEP</button><button class="btn primary" data-action="review-act" data-act="promote">DO IT → TASK</button>
        <button class="btn" data-action="review-act" data-act="done">ALREADY DONE</button><button class="btn" data-action="review-act" data-act="dismissed">LET GO</button></div>
      <div class="btns"><button class="btn sm ghost" data-action="review-act" data-act="archived">ARCHIVE</button><button class="btn sm ghost" data-action="close-sheet">STOP FOR NOW</button></div>`;
  }
  function promoteInbox(id, openEditor) {
    const i = state.inbox[id]; if (!i) return;
    const tid = C.uid(), type = i.category && otherCats().some(c => c.id === i.category) ? i.category : (i.category === 'study' ? 'assignment' : 'other');
    commit(() => {
      putRec('tasks', { id: tid, title: i.title, type, subjectId: null, due: 0, notes: [i.notes, i.link].filter(Boolean).join('\n'), completed: false, createdAt: T(), fromInbox: id });
      putRec('inbox', Object.assign({}, i, { status: 'promoted', taskId: tid, reviewedAt: T() }));
    });
    if (openEditor) { openTaskEditor(tid); toast('Moved to Tasks — add a deadline if you like'); }
    return tid;
  }

  function openSettings() {
    openSheet(() => {
      const s = state.settings;
      const cals = Object.entries(s.calendars);
      return `<h2>Settings</h2>
        <h3>Google account</h3>
        <div class="card" style="padding:14px">${!Auth.configured() ? `<div class="small muted">Not configured. Add your OAuth Client ID to <code>config.js</code>.</div><div class="btns"><button class="btn sm" data-action="setup-help">Setup guide</button></div>`
          : Auth.valid() ? `<div class="row between"><div><b>Connected</b><div class="small muted">${state.meta.lastCalendarSync ? 'Calendar synced ' + fmtDate(state.meta.lastCalendarSync) + ' ' + fmtTime(state.meta.lastCalendarSync) : 'Not synced yet'}${ui.syncError && ui.syncError !== 'auth' ? '<br>Last error: ' + esc(ui.syncError) : ''}</div></div><span class="pill teal">active</span></div>
            <div class="btns"><button class="btn sm primary" data-action="sync-now">${ICON.sync} Sync now</button><button class="btn sm danger" data-action="disconnect">Disconnect</button></div>`
          : `<div class="small muted">${Auth.everConnected() ? 'Session expired (Google tokens last ~1 hour).' : 'Not connected.'}</div><div class="btns"><button class="btn sm primary" data-action="connect">Connect Google</button></div>`}</div>

        <h3>Calendars to sync</h3>
        ${cals.length ? `<div class="card" style="padding:4px 14px">${cals.map(([id, c]) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)">
          <label class="switch" style="border:0;padding:4px 0"><span class="row"><span class="dotc" style="background:${esc(c.color)}"></span><b>${esc(c.name)}</b></span><input type="checkbox" data-action="cal-sync" data-id="${esc(id)}" ${c.sync ? 'checked' : ''}><span class="knob"></span></label>
          ${c.sync ? `<label class="f" style="margin:6px 0 4px"><span>EVENTS IN THIS CALENDAR ARE</span><select data-action="cal-category" data-id="${esc(id)}">${[['auto', 'Auto (keywords & subjects)'], ...cats().map(x => [x.id, x.label])].map(([k, l]) => `<option value="${esc(k)}" ${(c.category || (c.allStudy ? 'study' : 'auto')) === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}</div>`).join('')}</div>`
          : `<div class="small muted">Connect Google to choose calendars.</div>`}

        <h3>Categories</h3>
        <form data-form="settings">
        ${(() => { const kwv = a => esc((a || []).join(', '));
          const row = (c, i) => `<div class="catrow" style="border-left:3px solid ${esc(c.color)}">
            <div class="row"><input type="color" name="cat_color_${i}" value="${esc(c.color)}" aria-label="Colour"><input type="text" name="cat_label_${i}" value="${esc(c.label)}" aria-label="Name" class="grow">
            <button type="button" class="icon-btn" data-action="del-cat" data-i="${i}" aria-label="Delete category">✕</button></div>
            <input type="text" name="cat_kw_${i}" value="${kwv(c.keywords)}" placeholder="keywords, comma separated" aria-label="Keywords" style="margin-top:6px"></div>`;
          return `<div class="catrow" style="border-left:3px solid ${C.STUDY_COLOR}"><div class="row"><b style="padding:10px 2px">STUDY</b><span class="small faint">built in · checkboxes & tracked time</span></div>
            <input type="text" name="keywords" value="${kwv(s.keywords)}" placeholder="keywords, comma separated" aria-label="Study keywords"></div>
            ${(s.categories || []).map(row).join('')}
            <div class="btns" style="margin-top:6px"><button type="button" class="btn sm" data-action="add-cat">${ICON.plus} ADD CATEGORY</button></div>
            <label class="f" style="margin-top:12px"><span>Events that match nothing go to</span><select name="fallbackCategory">${C.categoryList(state).map(c => `<option value="${esc(c.id)}" ${s.fallbackCategory === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
            <div class="small faint" style="margin:-6px 0 12px 2px">Order: your choice on the event → the calendar's category → keywords (the longest matching keyword wins, whole words only) → subject name/alias → the category above. All-day events are listed but not counted as hours. Save after editing.</div>`; })()}
        <label class="switch"><span><b>Auto-create subjects</b><div class="small muted">From study event titles, e.g. "Study: Chemistry" → Chemistry</div></span><input type="checkbox" name="autoCreateSubjects" ${s.autoCreateSubjects ? 'checked' : ''}><span class="knob"></span></label>
        <h3>You</h3>
        <label class="f"><span>Your name (for the greeting)</span><input type="text" name="name" maxlength="30" value="${esc(s.name || '')}" placeholder="optional"></label>
        <h3>Goals</h3>
        <div class="two"><label class="f"><span>Weekly target (hours)</span><input type="number" name="weeklyTargetHours" min="0" max="120" step="0.5" value="${s.weeklyTargetHours || ''}" placeholder="e.g. 20"></label>
        <label class="f"><span>Hourly wage € (optional)</span><input type="text" inputmode="decimal" name="hourlyRate" value="${s.hourlyRate || ''}" placeholder="e.g. 9.50"></label>
        <label class="f"><span>Week starts on</span><select name="weekStartsOn"><option value="1" ${s.weekStartsOn == 1 ? 'selected' : ''}>Monday</option><option value="0" ${s.weekStartsOn == 0 ? 'selected' : ''}>Sunday</option></select></label></div>
        <h3>Google Calendar write-back</h3>
        <label class="switch"><span><b>Allow "Mark done in Google Calendar"</b><div class="small muted">Adds a button per study block. Nothing changes in your calendar unless you tap it (prefixes the title with ✓). Requires extra permission.</div></span><input type="checkbox" name="writeBack" ${s.writeBack ? 'checked' : ''}><span class="knob"></span></label>
        <h3>Sign-in method</h3>
        <label class="f"><select name="authMode"><option value="popup" ${s.authMode !== 'redirect' ? 'selected' : ''}>Popup (default)</option><option value="redirect" ${s.authMode === 'redirect' ? 'selected' : ''}>Redirect (use if popup fails in the iPhone app)</option></select></label>
        <button class="btn primary block" type="submit">Save settings</button></form>

        <h3>Backup & export</h3>
        <div class="btns"><button class="btn sm" data-action="export-json">Export backup (JSON)</button><button class="btn sm" data-action="export-csv">Export sessions (CSV)</button>
        <label class="btn sm">Import backup<input type="file" accept="application/json,.json" data-action="import-json" hidden></label></div>
        <div class="small faint" style="margin-top:8px">Import merges with existing data (newest version of each item wins). When connected, your data is also continuously saved to a hidden app folder in your Google Drive.</div>
        <h3>Danger zone</h3>
        <button class="btn sm danger" data-action="reset-local">Erase data on this device</button>
        <div class="small faint" style="margin:14px 0 4px">Orbit · data stays on your devices and in your own Google Drive.</div>`;
    });
  }

  function openSetupHelp() {
    openSheet(`<h2>Connect Google Calendar</h2><div class="small" style="line-height:1.6">
      <p>Orbit needs a free Google OAuth <b>Client ID</b> (public, not a secret). One-time setup, ~10 minutes:</p>
      <ol style="padding-left:18px"><li>Go to <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a> → create a project.</li>
      <li>APIs & Services → Library → enable <b>Google Calendar API</b> and <b>Google Drive API</b>.</li>
      <li>OAuth consent screen → External → add yourself as a test user.</li>
      <li>Credentials → Create credentials → OAuth client ID → <b>Web application</b>. Add your site URL (e.g. <code>https://you.github.io</code>) under Authorized JavaScript origins, and the full app URL under Authorized redirect URIs.</li>
      <li>Paste the Client ID into <code>config.js</code> and redeploy.</li></ol>
      <p class="muted">Full steps are in README.md.</p></div>`);
  }

  /* ================= Events ================= */
  document.addEventListener('click', async ev => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action, d = el.dataset;
    if (el.tagName === 'INPUT' && el.type !== 'button') return; // handled on change
    if (['toggle-block', 'toggle-task', 'mark-study', 'set-cat', 'habit-check', 'habit-day', 'step-toggle', 'step-del', 'pick-color', 'topic-cycle', 'topic-del'].includes(a)) ev.stopPropagation();
    if (el.tagName === 'A' && d.action) ev.preventDefault();
    switch (a) {
      case 'goto': closeSheet(); ui.view = d.view; ui.space = spaceOf(d.view); render(); break;
      case 'space': setSpace(d.space, d.sub); break;
      case 'gym-checkin': setSpace('gym'); gymDo(pl => pl.checkIn()); break;
      case 'gym-do': setSpace('gym'); gymDo(pl => pl[d.fn] && pl[d.fn]()); break;
      case 'welcome-google': localStorage.setItem('orbit:welcomed', '1'); $('#welcome').classList.add('hidden'); connectGoogle(); break;
      case 'welcome-local': localStorage.setItem('orbit:welcomed', '1'); $('#welcome').classList.add('hidden'); break;
      case 'sign-out': if (confirm('Sign out of Google on this device? Your data stays here. Sync for Tasks and Gym pauses until you sign in again.')) { Auth.revoke(); ['pl:token', 'pl:connected'].forEach(k => localStorage.removeItem(k)); render(); toast('Signed out'); } break;
      case 'open-settings': openSettings(); break;
      case 'tasks-settings': openSettings(); break;
      case 'setup-help': openSetupHelp(); break;
      case 'close-sheet': closeSheet(); break;
      case 'connect': connectGoogle(); break;
      case 'disconnect': if (confirm('Disconnect Google? Your data stays on this device.')) { Auth.revoke(); render(); } break;
      case 'sync-now': runSync({ calendar: true, force: true, manual: true }); break;
      case 'set-target': openSettings(); break;

      case 'cal-mode': ui.calMode = d.mode; ui.calJump = true; render(); break;
      case 'cal-today': ui.calDate = T(); ui.calJump = true; render(); break;
      case 'cal-nav': {
        const n = +d.dir, dt = new Date(ui.calDate);
        if (ui.calMode === 'day') dt.setDate(dt.getDate() + n); else if (ui.calMode === 'week') dt.setDate(dt.getDate() + 7 * n); else { dt.setDate(1); dt.setMonth(dt.getMonth() + n); }
        ui.calDate = dt.getTime(); render(); break;
      }
      case 'cal-open-day': ui.calDate = +d.date; ui.calMode = 'day'; render(); break;
      case 'mark-study': commit(() => setMeta(d.key, { studyOverride: 'study' })); toast('Marked as study session'); break;
      case 'not-study': commit(() => setMeta(d.key, { studyOverride: 'notstudy' })); closeSheet(); toast('Removed from study blocks'); break;

      case 'open-block': openBlock(d.key); break;
      case 'open-event': openEvent(d.key); break;
      case 'set-cat': commit(() => setMeta(d.key, { category: d.cat === 'auto' ? null : d.cat, studyOverride: null })); toast(d.cat === 'auto' ? 'Category: automatic' : 'Category: ' + (d.cat === 'ignore' ? 'hidden' : catOf(d.cat).label)); break;
      case 'toggle-block': completeBlockFlow(d.key); break;
      case 'complete-log-planned': {
        const b = C.studyBlocks(state, { includeRemoved: true }).find(x => x.key === d.key);
        commit(() => { setMeta(d.key, { completed: true, completedAt: T() }); putRec('sessions', { id: C.uid(), subjectId: b.subjectId, start: b.start, end: b.end, notes: '', taskRef: 'cal:' + d.key, source: 'calendar-confirmed' }); });
        closeSheet(); toast('Completed · ' + fmtDur(b.plannedMs) + ' logged'); break;
      }
      case 'complete-nolog': commit(() => setMeta(d.key, { completed: true, completedAt: T() })); closeSheet(); toast('Marked complete'); break;
      case 'log-for-block': {
        const b = C.studyBlocks(state, { includeRemoved: true }).find(x => x.key === d.key);
        openSessionEditor(null, { subjectId: b.subjectId, start: b.start, end: Math.min(b.end, Math.max(b.start + 60000, T())), taskRef: 'cal:' + d.key, complete: d.complete === '1' }); break;
      }
      case 'timer-for-block': {
        const b = C.studyBlocks(state, { includeRemoved: true }).find(x => x.key === d.key);
        if (state.timer) { toast('A timer is already running'); break; }
        closeSheet(); startTimer(b.subjectId, 'cal:' + d.key); break;
      }
      case 'gcal-mark': gcalMark(d.key); break;

      case 'toggle-task': {
        commit(s => { const t = Object.assign({}, s.tasks[d.id]); t.completed = !t.completed; t.completedAt = t.completed ? T() : 0; putRec('tasks', t); });
        if (state.tasks[d.id].completed) toast('✓ Task done');
        break;
      }
      case 'open-task': openTaskEditor(d.id); break;
      case 'task-timer': if (state.timer) { toast('A timer is already running'); break; } startTimer(null, 'task:' + d.id); break;
      case 'step-toggle': {
        const t = state.tasks[d.id]; if (!t) break;
        const steps = (t.steps || []).map(x => x.id === d.s ? Object.assign({}, x, { done: !x.done }) : x);
        const all = steps.length && steps.every(x => x.done), was = !!t.completed;
        commit(() => putRec('tasks', Object.assign({}, t, { steps, completed: all, completedAt: all ? (t.completedAt || T()) : 0 })));
        if (all && !was) toast('All steps done — task complete ✓');
        break;
      }
      case 'step-add': {
        const inp = $('#newStep'), title = inp && inp.value.trim(); if (!title) break;
        const t = state.tasks[d.id];
        commit(() => putRec('tasks', Object.assign({}, t, { steps: (t.steps || []).concat({ id: C.uid(), title, done: false }), completed: false, completedAt: 0 })));
        setTimeout(() => { const i = $('#newStep'); if (i) i.focus(); }, 30);
        break;
      }
      case 'step-del': {
        const t = state.tasks[d.id]; if (!t) break;
        const steps = (t.steps || []).filter(x => x.id !== d.s), all = steps.length > 0 && steps.every(x => x.done);
        commit(() => putRec('tasks', Object.assign({}, t, { steps, completed: steps.length ? all : t.completed })));
        break;
      }
      case 'new-task': openTaskEditor(null); break;
      case 'delete-task': if (confirm('Delete this task?')) { commit(s => putRec('tasks', Object.assign({}, s.tasks[d.id], { deleted: true }))); closeSheet(); } break;
      case 'task-week': ui.taskWeek = +d.dir === 0 ? ws(T()) : C.addDays(ui.taskWeek, 7 * +d.dir); render(); break;
      case 'task-filter': ui.taskFilter = d.f; render(); break;

      case 'open-subject': openSubjectEditor(d.id); break;
      case 'new-subject': openSubjectEditor(null); break;
      case 'pick-color': { const f = el.closest('form'); f.color.value = d.color; f.querySelectorAll('.swatch').forEach(s => s.classList.toggle('on', s === el)); break; }
      case 'delete-subject': if (confirm('Delete this subject? Sessions, tasks and exams keep their data but become unassigned.')) { commit(s => putRec('subjects', Object.assign({}, s.subjects[d.id], { deleted: true }))); closeSheet(); } break;

      case 'open-exam': openExamEditor(d.id); break;
      case 'new-exam': openExamEditor(null); break;
      case 'toggle-past': ui.showPastExams = !ui.showPastExams; render(); break;
      case 'topic-cycle': commit(s => {
        const e = JSON.parse(JSON.stringify(s.exams[d.exam]));
        const t = e.topics.find(x => x.id === d.topic);
        t.status = C.TOPIC_STATUSES[(C.TOPIC_STATUSES.indexOf(t.status) + 1) % C.TOPIC_STATUSES.length];
        putRec('exams', e);
      }); break;
      case 'topic-del': commit(s => { const e = JSON.parse(JSON.stringify(s.exams[d.exam])); e.topics = e.topics.filter(x => x.id !== d.topic); putRec('exams', e); }); break;
      case 'delete-exam': if (confirm('Delete this exam?')) { commit(s => putRec('exams', Object.assign({}, s.exams[d.id], { deleted: true }))); closeSheet(); } break;

      case 'stat-week': ui.statWeek = +d.dir === 0 ? ws(T()) : C.addDays(ui.statWeek, 7 * +d.dir); render(); break;
      case 'donut-range': ui.donutRange = d.r; render(); break;
      case 'log-session': openSessionEditor(null); break;
      case 'open-session': openSessionEditor(d.id); break;
      case 'delete-session': if (confirm('Delete this session?')) { commit(s => putRec('sessions', Object.assign({}, s.sessions[d.id], { deleted: true }))); closeSheet(); } break;

      case 'timer-start': {
        const sel = $('#timerSubject');
        startTimer(sel && sel.value ? sel.value : null); break;
      }
      case 'timer-stop': stopTimer(true); refreshTimeBlocks(); break;
      case 'timer-discard': if (confirm('Discard this timer?')) stopTimer(false); break;

      case 'add-cat': {
        const name = prompt('Name of the new category (e.g. Driving, Gym):'); if (!name || !name.trim()) break;
        const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cat';
        let id = base, n = 2; while (C.categoryList(state).some(c => c.id === id) || id === 'ignore' || id === 'allday' || id === 'auto') id = base + '-' + n++;
        const palette = ['#34d399', '#f97316', '#e879f9', '#facc15', '#38bdf8', '#fb7185'];
        commit(() => setSettings({ categories: (state.settings.categories || []).concat({ id, label: name.trim(), color: palette[(state.settings.categories || []).length % palette.length], keywords: [name.trim().toLowerCase()] }) }));
        toast('Category added — set its keywords and save'); break;
      }
      case 'del-cat': {
        const c = (state.settings.categories || [])[+d.i]; if (!c) break;
        if ((state.settings.categories || []).length <= 1) { toast('Keep at least one category'); break; }
        if (!confirm(`Delete category "${c.label}"? Events in it move to automatic sorting; nothing is deleted from Google.`)) break;
        commit(() => { const rest = state.settings.categories.filter((_, i) => i !== +d.i); setSettings({ categories: rest, fallbackCategory: state.settings.fallbackCategory === c.id ? rest[0].id : state.settings.fallbackCategory }); });
        break;
      }
      case 'new-habit': openHabitEditor(null); break;
      case 'open-rules': openRules(); break;
      case 'edit-rule': openRuleEditor(d.id || null); break;
      case 'rule-up': { const rs = C.liveRules(state), i = rs.findIndex(r => r.id === d.id); if (i > 0) { commit(() => rs.forEach((r, j) => { const o = j === i ? i - 1 : j === i - 1 ? i : j; if ((r.order ?? -1) !== o) putRec('rules', Object.assign({}, r, { order: o })); })); openRules(); } break; }
      case 'rule-delete': if (confirm('Delete this rule?')) { commit(() => putRec('rules', Object.assign({}, state.rules[d.id], { deleted: true }))); openRules(); } break;
      case 'new-quit': openQuitEditor(null); break;
      case 'edit-quit': openQuitEditor(d.id); break;
      case 'open-quit': openQuit(d.id); break;
      case 'quit-reset': case 'quit-slip': openSlip(d.id); break;
      case 'quit-urge': openUrge(d.id); break;
      case 'quit-delete': if (confirm('Delete this counter?')) { commit(() => putRec('quits', Object.assign({}, state.quits[d.id], { deleted: true }))); closeSheet(); } break;
      case 'edit-habit': openHabitEditor(d.id); break;
      case 'open-habit': openHabit(d.id); break;
      case 'toggle-hsec': ui.hOpen[d.s] = !ui.hOpen[d.s]; render(); break;
      case 'hm-cell': { const i = $('#hmInfo'); if (i) { i.textContent = d.info; i.classList.remove('faint'); } document.querySelectorAll('.hc.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel'); break; }
      case 'calm-toggle': {
        const x = hab(d.id); if (!x) break;
        const k = todayKey(), key = x.id + '|' + k, cur = C.habitLog(state, x.id, k);
        if (!cur) popMark(key);
        commit(() => setLog(x, k, !cur));
        break;
      }
      case 'calm-edit': case 'habit-sheet': openHabitSheet(d.id || null); break;
      case 'habit-new': openHabitSheet(null, { routines: d.r ? [d.r] : [] }); break;
      case 'calm-delete': {
        const x = hab(d.id); if (!x || !confirm(`Delete “${x.name}” and its history? Archive keeps the history instead.`)) break;
        commitUndo(`Deleted ${x.name}`, () => putRec('habits', Object.assign({}, x, { deleted: true })));
        if (!sheetRefresh) closeSheet(); break;
      }
      case 'calm-exit': ui.view = 'dash'; render(); break;
      case 'calm-settings': openCalmSettings(); break;
      case 'task-sheet': openTaskSheet(d.id || null); break;
      case 'time-timer': if (!state.timer) startTimer(null, d.ref); refreshTimeBlocks(); break;
      case 'time-add': {
        const m = +d.m, ref = d.ref, now = T(), d0 = +d.d || C.startOfDay(now), isToday = d0 === C.startOfDay(now);
        const kind = ref.startsWith('task:') ? 'task' : 'study', cat = kind === 'task' ? C.taskCategory(state, state.tasks[ref.slice(5)]) : 'study';
        if (m > 0) {
          const start = isToday ? Math.max(d0, now - m * 60000) : d0 + 12 * 3600000; // stays inside that day
          commit(() => putRec('sessions', { id: C.uid(), subjectId: null, start, end: start + m * 60000, notes: '', taskRef: ref, source: 'manual', kind, category: cat }));
        } else {
          let left = -m * 60000; const mine = C.liveSessions(state).filter(x => x.taskRef === ref && x.start >= d0 && x.start < C.addDays(d0, 1)).sort((a, b) => b.end - a.end);
          if (!mine.length) { toast('Nothing logged that day'); break; }
          commitUndo('Removed 15 minutes', () => { for (const x of mine) { if (left <= 0) break; const dur = x.end - x.start; if (dur <= left) { putRec('sessions', Object.assign({}, x, { deleted: true })); left -= dur; } else { putRec('sessions', Object.assign({}, x, { end: x.end - left })); left = 0; } } });
        }
        refreshTimeBlocks(); break;
      }
      case 'ds-done-toggle': ui.showDone = !ui.showDone; render(); break;
      case 'ds-clear-done': if (confirm('Delete all completed tasks?')) commit(() => Object.values(state.tasks).filter(t => t.completed && !t.deleted).forEach(t => putRec('tasks', Object.assign({}, t, { deleted: true })))); break;
      case 'habit-detail': openHabitDetail(d.id); break;
      case 'hb-toggle': toggleLog(hab(d.id), d.k); break;
      case 'hb-mode': hp().mode = d.mode; render(); break;
      case 'hb-nav': hpMove(+d.dir); render(); break;
      case 'hb-goto': case 'hb-goday': {
        const p = hp(); p.mode = d.mode || 'day'; p.t = d.k ? C.fromDayKey(d.k) : +d.t; render();
        const card = document.querySelector('.hb-period'); if (card) window.scrollTo({ top: Math.max(0, card.getBoundingClientRect().top + window.scrollY - 12), behavior: 'smooth' });
        break;
      }
      case 'hb-filter': ui.hFilter = d.id || null; ui.hBar = null; render(); break;
      case 'hb-bar': ui.hBar = +d.i; render(); break;
      case 'hb-sel': ui.hSel = d.k && !(ui.hSel && ui.hSel.k === d.k && ui.hSel.id === d.id) ? { id: d.id, k: d.k } : null; render(); break;
      case 'hb-manage': openHabitManage(); break;
      case 'hb-move': {
        const hs = activeHabits(), i = hs.findIndex(h => h.id === d.id), j = i + +d.dir; if (i < 0 || j < 0 || j >= hs.length) break;
        [hs[i], hs[j]] = [hs[j], hs[i]];
        commit(() => hs.forEach((h, n) => { if (h.order !== n) putRec('habits', Object.assign({}, h, { order: n })); }));
        break;
      }
      case 'hb-archive': {
        const x = hab(d.id); if (!x) break; const arch = x.status !== 'archived';
        commitUndo(`${x.name} ${arch ? 'archived — history kept' : 'restored'}`, () => putRec('habits', Object.assign({}, x, { status: arch ? 'archived' : 'active' }, arch ? {} : { order: T() })));
        if (!sheetRefresh) closeSheet(); break;
      }
      case 'calm-addtime': openAddTime(); break;
      case 'hr-week': ui.hrWeek = Math.min(0, (ui.hrWeek || 0) + +d.dir); render(); break;
      case 'hr-day': openHoursDay(+d.d); break;
      case 'hr-step': { const n = C.addDays(ui.hrDay, +d.dir); if (n <= C.startOfDay(T())) { ui.hrDay = n; render(); } break; }
      case 'hr-add': {
        const m = +d.m, now = T(), d0 = ui.hrDay, isToday = d0 === C.startOfDay(now), start = isToday ? Math.max(d0, now - m * 60000) : d0 + 12 * 3600000;
        commit(() => putRec('sessions', { id: C.uid(), subjectId: null, start, end: start + m * 60000, notes: '', taskRef: null, source: 'manual', kind: 'study', category: 'study' })); break;
      }
      case 'hr-exact': openAddTime(ui.hrDay); break;
      case 'hr-del': { const x = state.sessions[d.id]; if (x) commitUndo(`Deleted ${hmS(x.end - x.start)} of ${sesLabel(x)}`, () => putRec('sessions', Object.assign({}, x, { deleted: true }))); break; }
      case 'hb-delete-all': {
        const all = C.liveHabits(state, { all: true }); if (!all.length) break;
        if (!confirm(`Delete all ${all.length} habits and their history? You can undo right after.`)) break;
        commitUndo(`Deleted ${all.length} habits`, () => { for (const h of all) putRec('habits', Object.assign({}, h, { deleted: true })); for (const l of Object.values(state.habitLogs)) if (!l.deleted && all.some(h => h.id === l.habitId)) putRec('habitLogs', Object.assign({}, l, { deleted: true })); });
        closeSheet(); break;
      }
      case 'calm-timer': if (!state.timer) startTimer(null); break;
      case 'calm-enter': ui.view = 'calm'; render(); break;
      case 'calm-off': localStorage.setItem('orbit:calm', '0'); toast('Orbit now opens on the full dashboard'); render(); break;
      case 'habit-check': {
        const h = hab(d.id); if (!h) break;
        const k = todayKey(), key = h.id + '|' + k, cur = C.habitLog(state, h.id, k);
        if (cur) { commit(() => putRec('habitLogs', Object.assign({}, state.habitLogs[key], { key, deleted: true }))); break; }
        const tiny = d.tiny === '1';
        commit(() => {
          putRec('habitLogs', { key, habitId: h.id, date: k, tiny, at: T(), deleted: false });
          if (h.type === 'once') putRec('habits', Object.assign({}, h, { status: 'archived', completedAt: T() }));
        });
        celebrate(h.id, tiny ? C.POINTS.tiny : C.POINTS.full, h.identity);
        break;
      }
      case 'habit-day': {
        const key = d.id + '|' + d.k, cur = C.habitLog(state, d.id, d.k);
        commit(() => putRec('habitLogs', cur ? Object.assign({}, state.habitLogs[key], { key, deleted: true }) : { key, habitId: d.id, date: d.k, tiny: false, at: T(), deleted: false }));
        break;
      }
      case 'habit-status': commit(() => putRec('habits', Object.assign({}, hab(d.id), { status: d.s }))); toast(d.s === 'active' ? 'Resumed' : d.s === 'paused' ? 'Paused — progress kept' : 'Archived — progress kept'); break;
      case 'new-goal': openGoalEditor(null); break;
      case 'edit-goal': openGoalEditor(d.id); break;
      case 'open-goal': closeSheet(); ui.goalId = d.id; ui.view = 'goal'; render(); break;
      case 'link-habits': openLinkHabits(d.id); break;
      case 'new-habit-goal': openHabitEditor(null, { goalIds: [d.id] }); break;
      case 'goal-delete': if (confirm('Delete this goal? Its habits and their history stay; they are only unlinked.')) { commit(() => { putRec('goals', Object.assign({}, state.goals[d.id], { deleted: true })); for (const h of C.liveHabits(state, { all: true })) if ((h.goalIds || []).includes(d.id)) putRec('habits', Object.assign({}, h, { goalIds: h.goalIds.filter(x => x !== d.id) })); }); ui.view = 'habits'; render(); toast('Goal deleted · habits kept'); } break;
      case 'habit-delete': if (confirm('Delete this habit and its history? Its contribution to your orbit disappears. (Archive keeps it.)')) { commit(() => putRec('habits', Object.assign({}, hab(d.id), { deleted: true }))); closeSheet(); } break;
      case 'habit-levelup-later': commit(() => putRec('habits', Object.assign({}, hab(d.id), { levelUpDismissedAt: T() }))); break;
      case 'freq-type': {
        const f = el.closest('form'); f.type.value = d.t;
        f.querySelectorAll('[data-action=freq-type]').forEach(b => b.classList.toggle('on', b === el));
        f.querySelector('.freq-days').classList.toggle('hidden', d.t !== 'weekdays');
        f.querySelector('.freq-week').classList.toggle('hidden', d.t !== 'weekly');
        f.querySelector('.freq-once').classList.toggle('hidden', d.t !== 'once');
        break;
      }
      case 'day-chip': {
        el.classList.toggle('on'); const f = el.closest('form');
        f.days.value = [...f.querySelectorAll('[data-action=day-chip].on')].map(b => b.dataset.d).join(','); break;
      }
      case 'inbox-filter': ui.inboxFilter = d.f; render(); break;
      case 'open-inbox': openInboxItem(d.id); break;
      case 'inbox-status': commit(() => putRec('inbox', Object.assign({}, state.inbox[d.id], { status: d.s, reviewedAt: T() }))); toast({ done: 'Done ✓', dismissed: 'Let go — one less thing to carry', archived: 'Archived', open: 'Back in the inbox' }[d.s]); closeSheet(); break;
      case 'inbox-promote': closeSheet(); setTimeout(() => promoteInbox(d.id, true), 260); break;
      case 'inbox-delete': if (confirm('Delete this item?')) { commit(() => putRec('inbox', Object.assign({}, state.inbox[d.id], { deleted: true }))); closeSheet(); } break;
      case 'inbox-review': startReview(); break;
      case 'inbox-later': commit(() => setSettings({ inboxSnoozeUntil: T() + 3 * C.DAY })); toast('Review moved by 3 days'); break;
      case 'review-act': {
        if (!review) break;
        const id = review.ids[review.i], i = state.inbox[id];
        if (d.act === 'keep') { review.kept++; review.i++; commit(() => putRec('inbox', Object.assign({}, i, { reviewedAt: T() }))); }
        else if (d.act === 'promote') { review.acted++; review.i++; promoteInbox(id, false); toast('Added to Tasks'); }
        else { review.acted++; review.i++; commit(() => putRec('inbox', Object.assign({}, i, { status: d.act, reviewedAt: T() }))); }
        break;
      }
      case 'auto-check': openAutoCheck(d.id, false); break;
      case 'auto-later': commit(() => putRec('habits', Object.assign({}, hab(d.id), { autoCheckedAt: T() }))); closeSheet(); toast('OK — I’ll ask again in 2 weeks'); break;
      case 'likert': {
        const f = el.closest('form'); f['q' + d.q].value = d.v;
        el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); break;
      }
      case 'new-habit-after': closeSheet(); setTimeout(() => openHabitEditor(null, { stackAfter: d.id }), 260); break;
      case 'stat-tab': ui.statTab = d.t; render(); break;
      case 'stat-cat': ui.statCat = d.c || null; render(); break;
      case 'stat-open': ui.statTab = d.what; render(); setTimeout(() => { const e = document.querySelector('.stats-card'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30); break;
      case 'day-detail': openDayDetail(d.d); break;
      case 'week-detail': openWeekDetail(); break;
      case 'focus-start': if (state.timer) { toast('A timer is already running'); break; } openFocusStart(); break;
      case 'focus-study': { const v = $('#focusSubject') ? $('#focusSubject').value : ''; closeSheet(); startTimer(v || null); break; }
      case 'task-timer-close': closeSheet(); if (!state.timer) startTimer(null, 'task:' + d.id); break;
      case 'toggle-ledger': ui.ledgerOpen = !ui.ledgerOpen; render(); break;
      case 'export-json': download('studydash-backup-' + toDateInput(T()) + '.json', JSON.stringify(state, null, 2)); break;
      case 'export-csv': download('studydash-sessions-' + toDateInput(T()) + '.csv', C.sessionsCsv(state), 'text/csv'); break;
      case 'reset-local':
        if (confirm('Erase all Orbit data on THIS device? (Data in your Google Drive copy is not deleted; reconnecting will restore it.)')) {
          [STORE_KEY, DIRTY_KEY, SYNCMETA_KEY, TOKEN_KEY, 'studydash:connected'].forEach(k => localStorage.removeItem(k));
          location.reload();
        }
        break;
    }
  });

  document.addEventListener('change', ev => {
    const el = ev.target, a = el.dataset.action, d = el.dataset;
    if (el.name === 'start' || el.name === 'end') {
      const f = el.form, p = $('#durPreview');
      if (p && f.start.value && f.end.value) { const ms = fromLocalInput(f.end.value) - fromLocalInput(f.start.value); p.textContent = ms > 0 ? 'Duration: ' + fmtDur(ms) : 'End must be after start'; }
    }
    if (!a) return;
    switch (a) {
      case 'toggle-all-events': ui.showAllEvents = el.checked; render(); break;
      case 'hm-filter': ui.hmFilter = el.value || null; render(); break;
      case 'block-complete-switch':
        if (el.checked) { el.checked = false; completeBlockFlow(d.key); }
        else commit(() => setMeta(d.key, { completed: false, completedAt: 0 }));
        break;
      case 'cal-sync': commit(() => { const c = Object.assign({}, state.settings.calendars); c[d.id] = Object.assign({}, c[d.id], { sync: el.checked }); setSettings({ calendars: c }); }); if (el.checked) runSync({ calendar: true }); break;
      case 'cal-category': commit(() => { const c = Object.assign({}, state.settings.calendars); c[d.id] = Object.assign({}, c[d.id], { category: el.value, allStudy: false }); setSettings({ calendars: c }); }); break;
      case 'cal-allstudy': commit(() => { const c = Object.assign({}, state.settings.calendars); c[d.id] = Object.assign({}, c[d.id], { allStudy: el.checked }); setSettings({ calendars: c }); }); break;
      case 'import-json': importFile(el.files[0]); el.value = ''; break;
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'newStep') { ev.preventDefault(); const b = document.querySelector('[data-action=step-add]'); if (b) b.click(); }
  });
  document.addEventListener('input', ev => {
    if (ev.target.name === 'progress') { const v = $('#progVal'); if (v) v.textContent = ev.target.value + '%'; }
  });

  document.addEventListener('submit', ev => {
    const f = ev.target, kind = f.dataset.form;
    if (!kind) return;
    ev.preventDefault();
    const v = formData(f);
    switch (kind) {
      case 'block': commit(() => setMeta(f.dataset.key, { subjectId: v.subjectId || null, notes: v.notes.trim() })); toast('Saved'); closeSheet(); break;
      case 'task': {
        const id = f.dataset.id || C.uid(), prev = state.tasks[id] || { completed: false, createdAt: T() };
        const newSteps = !f.dataset.id && v.steps ? v.steps.split('\n').map(x => x.trim()).filter(Boolean).map(x => ({ id: C.uid(), title: x, done: false })) : null;
        commit(() => putRec('tasks', Object.assign({}, prev, { id, title: v.title.trim(), type: v.type, subjectId: v.subjectId || null, due: fromLocalInput(v.due), notes: v.notes.trim() }, newSteps ? { steps: newSteps } : {})));
        closeSheet(); toast(f.dataset.id ? 'Task saved' : 'Task added'); break;
      }
      case 'session': {
        const start = fromLocalInput(v.start), end = fromLocalInput(v.end);
        if (!(end > start)) { toast('End must be after start'); return; }
        if (end - start > 16 * H) { toast('Sessions longer than 16h look like a mistake'); return; }
        const id = f.dataset.id || C.uid(), prev = state.sessions[id] || { source: 'manual' };
        const taskRef = f.dataset.taskref || null;
        commit(() => {
          putRec('sessions', Object.assign({}, prev, { id, subjectId: v.subjectId || null, start, end, notes: v.notes.trim(), taskRef }));
          if (f.dataset.complete === '1' && taskRef && taskRef.startsWith('cal:')) setMeta(taskRef.slice(4), { completed: true, completedAt: T() });
        });
        closeSheet(); toast('Session saved · ' + fmtDur(end - start)); break;
      }
      case 'subject': {
        const name = v.name.trim();
        const dup = C.liveSubjects(state).find(s => s.name.toLowerCase() === name.toLowerCase() && s.id !== f.dataset.id);
        if (dup) { toast('A subject with that name exists'); return; }
        const id = f.dataset.id || C.uid(), prev = state.subjects[id] || {};
        commit(() => putRec('subjects', Object.assign({}, prev, { id, name, color: v.color, aliases: v.aliases.trim() })));
        closeSheet(); toast(f.dataset.id ? 'Subject saved' : 'Subject created'); break;
      }
      case 'exam': {
        const id = f.dataset.id || C.uid(), prev = state.exams[id] || { topics: [] };
        const rec = Object.assign({}, prev, { id, name: v.name.trim(), subjectId: v.subjectId || null, date: fromDateInput(v.date), notes: v.notes.trim() });
        if (v.progress != null) rec.progress = +v.progress;
        commit(() => putRec('exams', rec));
        if (!f.dataset.id) { toast('Exam added — now add topics'); openExamEditor(id); } else { toast('Exam saved'); }
        break;
      }
      case 'topic': {
        const eid = f.dataset.exam, name = v.name.trim(); if (!name) return;
        commit(s => { const e = JSON.parse(JSON.stringify(s.exams[eid])); e.topics = (e.topics || []).concat({ id: C.uid(), name, status: 'not_started' }); putRec('exams', e); });
        setTimeout(() => { const i = document.querySelector('form[data-form="topic"] input'); if (i) i.focus(); }, 50);
        break;
      }
      case 'rule': {
        const text = (v.text || '').trim(); if (!text) return;
        const id = f.dataset.id || C.uid(), prev = state.rules[id] || { createdAt: T(), order: C.liveRules(state).length };
        commit(() => putRec('rules', Object.assign({}, prev, { id, text, why: (v.why || '').trim() })));
        openRules(); break;
      }
      case 'quit': {
        const id = f.dataset.id || C.uid(), prev = state.quits[id] || { createdAt: T(), slips: [] };
        const since = Math.min(T(), fromLocalInput(v.since) || T());
        commit(() => putRec('quits', Object.assign({}, prev, { id, name: v.name.trim(), since, startedAt: prev.startedAt || Math.min(since, prev.since || since), goalDays: +v.goalDays || 0, why: (v.why || '').trim(), plan: (v.plan || '').trim(), costPerDay: num(v.costPerDay), minPerDay: num(v.minPerDay) })));
        closeSheet(); toast(f.dataset.id ? 'Saved' : 'Counting — one day at a time'); break;
      }
      case 'urge': {
        const q = state.quits[f.dataset.id]; if (!q) break;
        commit(() => putRec('quits', C.quitUrge(q, 'passed', T() - urgeStart, (v.trigger || '').trim(), T())));
        const n = C.quitStats(state.quits[f.dataset.id], T()).urgesBeaten, camp = C.URGE_CAMPS.indexOf(n);
        closeSheet(); toast(camp >= 0 ? (camp === C.URGE_CAMPS.length - 1 ? '⛰ SUMMIT — 100 urges ridden out' : `⛰ Camp ${camp + 1} reached — ${n} urges ridden out`) : `✓ Urge beaten — ${n}. One step up the mountain.`); break;
      }
      case 'slip': {
        const q = state.quits[f.dataset.id]; if (!q) break;
        const kept = C.quitStats(q, T()).cleanDays;
        commit(() => putRec('quits', Object.assign(C.quitReset(q, T(), (v.trigger || '').trim()), { plan: (v.plan || '').trim() || q.plan || '' })));
        closeSheet(); toast(`Logged. Streak restarts — your ${kept} clean days stay.`); break;
      }
      case 'habit': {
        const id = f.dataset.id || C.uid(), prev = state.habits[id] || { createdAt: T(), status: 'active', level: 1, order: T() };
        const type = v.type || 'daily', days = String(v.days || '').split(',').filter(x => x !== '').map(Number);
        if (type === 'weekdays' && !days.length) { toast('Pick at least one day'); return; }
        const rec = Object.assign({}, prev, { id, name: v.name.trim(), identity: v.identity.trim().replace(/^i am\s+/i, '').replace(/\.$/, ''), category: v.category, type, days,
          perWeek: Math.min(7, Math.max(1, parseInt(v.perWeek, 10) || 1)), cue: v.cue.trim(), where: v.where.trim(), tiny: v.tiny.trim(), env: v.env.trim(), stackAfter: v.stackAfter || '',
          goalIds: new FormData(f).getAll('goalIds').concat((prev.goalIds || []).filter(x => !state.goals[x] || state.goals[x].deleted)) });
        commit(() => putRec('habits', rec));
        closeSheet(); toast(f.dataset.id ? 'Habit saved' : 'Habit created — start small'); break;
      }
      case 'ds-quick-task': {
        const title = (v.title || '').trim(); if (!title) return;
        commit(() => putRec('tasks', { id: C.uid(), title, type: 'other', subjectId: null, due: 0, notes: '', priority: 0, completed: false, createdAt: T() }));
        setTimeout(() => { const i = document.querySelector('.ds-add input'); if (i) i.focus(); }, 30); break;
      }
      case 'ds-task': {
        const title = (v.title || '').trim(); if (!title) return;
        const id = f.dataset.id || C.uid(), prev = state.tasks[id] || { type: 'other', subjectId: null, completed: false, createdAt: T() };
        let due = 0, dueTime = false;
        if (v.d) { const [y, m, dd] = v.d.split('-').map(Number); const [hh, mm] = v.tm ? v.tm.split(':').map(Number) : [23, 59]; due = new Date(y, m - 1, dd, hh, mm).getTime(); dueTime = !!v.tm; }
        commit(() => putRec('tasks', Object.assign({}, prev, { id, title, due, dueTime, priority: +v.priority || 0, notes: (v.notes || '').trim() })));
        closeSheet(); toast(f.dataset.id ? 'Saved' : 'Task added'); break;
      }
      case 'calm-time': {
        const ms = ((parseInt(v.h, 10) || 0) * 60 + (parseInt(v.m, 10) || 0)) * 60000; if (ms < 60000) { toast('Enter some time'); return; }
        const [y, mo, dd] = (v.day || todayKey()).split('-').map(Number), base = new Date(y, mo - 1, dd, 12).getTime();
        const end = Math.min(T(), base + ms / 2 > C.addDays(C.startOfDay(base), 1) ? C.addDays(C.startOfDay(base), 1) - 1 : base + ms / 2), start = end - ms;
        commit(() => putRec('sessions', { id: C.uid(), subjectId: null, start, end, notes: '', taskRef: null, source: 'manual', kind: 'study', category: 'study' }));
        closeSheet(); toast('Time added'); break;
      }
      case 'calm-add': {
        const name = (v.name || '').trim(); if (!name) return;
        const r = f.dataset.r, id = C.uid();
        commit(() => putRec('habits', { id, name, type: 'daily', status: 'active', routine: r, routines: [r], startDate: todayKey(), createdAt: T(), order: T(), category: r === 'gym' ? 'life' : 'private' }));
        setTimeout(() => { const i = document.querySelector(`.calm-add[data-r="${r}"] input`); if (i) i.focus(); }, 30); break;
      }
      case 'calm-edit': {
        const x = f.dataset.id ? state.habits[f.dataset.id] : { id: C.uid(), status: 'active', startDate: todayKey(), createdAt: T(), order: T(), category: 'private' };
        if (!x) return;
        const fd = new FormData(f), rs = routinesOf(x), days = fd.getAll('days').map(Number);
        if (!days.length) { toast('Pick at least one day'); return; }
        const sched = days.length === 7 ? { type: x.type === 'weekdays' ? 'daily' : x.type || 'daily', days: [] } : { type: 'weekdays', days };
        commit(() => putRec('habits', Object.assign({}, x, sched, { name: (v.name || x.name || '').trim(), desc: (v.desc || '').trim(), routines: rs, routine: rs[0] || '' })));
        closeSheet(); break;
      }
      case 'goal': {
        const name = (v.name || '').trim(); if (!name) return;
        const id = f.dataset.id || C.uid(), prev = state.goals[id] || { createdAt: T(), order: C.liveGoals(state).length };
        commit(() => putRec('goals', Object.assign({}, prev, { id, name, icon: (v.icon || '').trim(), desc: (v.desc || '').trim() })));
        closeSheet(); if (!f.dataset.id) { ui.goalId = id; ui.view = 'goal'; render(); toast('Goal created — now link the habits that build it'); } else toast('Goal saved'); break;
      }
      case 'goal-link': {
        const gid = f.dataset.id, on = new Set(new FormData(f).getAll('hid'));
        commit(() => { for (const h of C.liveHabits(state, { all: true })) { const has = (h.goalIds || []).includes(gid), want = on.has(h.id); if (has !== want) putRec('habits', Object.assign({}, h, { goalIds: want ? (h.goalIds || []).concat(gid) : h.goalIds.filter(x => x !== gid) })); } });
        closeSheet(); toast('Links saved'); break;
      }
      case 'auto-check': {
        const h = hab(f.dataset.id), sc = C.srbaiScore([v.q0, v.q1, v.q2, v.q3]);
        if (sc == null) { toast('Answer all four questions'); return; }
        const formed = sc >= 4;
        commit(() => putRec('habits', Object.assign({}, h, { autoCheckedAt: T(), autoChecks: (h.autoChecks || []).concat({ at: T(), score: sc }), automaticAt: formed ? T() : h.automaticAt || null })));
        if (formed) { closeSheet(); setTimeout(() => openFormed(h.id), 260); }
        else openSheet(`<h2>Still forming — that's normal</h2><div class="muted">Score ${sc.toFixed(1)}/5. Most habits take around two months of repetition to feel automatic, and many take longer. Keep the cue the same and the version small; the repetitions are doing the work.</div><div class="btns"><button class="btn primary" data-action="close-sheet">GOT IT</button></div><div class="small faint" style="margin-top:8px">I'll ask again in about 2 weeks.</div>`);
        break;
      }
      case 'habit-levelup': {
        const h = hab(f.dataset.id), name = (v.name || '').trim(); if (!h || !name) return;
        commit(() => putRec('habits', Object.assign({}, h, { name, level: (h.level || 1) + 1, levelSince: T(), previousNames: (h.previousNames || []).concat(h.name) })));
        toast('Levelled up. Same habit, slightly bigger.'); break;
      }
      case 'inbox-quick': {
        const p = parseCapture(v.title || ''); if (!p.title) return;
        commit(() => putRec('inbox', { id: C.uid(), title: p.title, category: p.category, priority: p.priority, link: p.link, notes: '', status: 'open', createdAt: T() }));
        setTimeout(() => { const i = document.querySelector('form[data-form="inbox-quick"] input'); if (i) i.focus(); }, 30);
        toast('Captured'); break;
      }
      case 'inbox-item': {
        const i = state.inbox[f.dataset.id];
        commit(() => putRec('inbox', Object.assign({}, i, { title: v.title.trim() || i.title, category: v.category || null, priority: v.priority || null, link: v.link.trim(), notes: v.notes.trim() })));
        toast('Saved'); closeSheet(); break;
      }
      case 'settings': {
        const wasWrite = state.settings.writeBack;
        const kw = v.keywords.split(',').map(x => x.trim()).filter(Boolean);
        commit(() => setSettings({
          name: (v.name || '').trim(), keywords: kw, categories: (state.settings.categories || []).map((c, i) => ({ ...c, label: (v['cat_label_' + i] || c.label).trim() || c.label, color: v['cat_color_' + i] || c.color, keywords: String(v['cat_kw_' + i] ?? '').split(',').map(x => x.trim()).filter(Boolean) })),
          fallbackCategory: v.fallbackCategory || state.settings.fallbackCategory,
          hourlyRate: Math.max(0, parseFloat(String(v.hourlyRate || '').replace(',', '.')) || 0), autoCreateSubjects: !!v.autoCreateSubjects, weeklyTargetHours: Math.max(0, +v.weeklyTargetHours || 0),
          weekStartsOn: +v.weekStartsOn, writeBack: !!v.writeBack, authMode: v.authMode
        }));
        if (state.settings.autoCreateSubjects) commit(s => C.autoCreateSubjects(s, T()));
        ui.taskWeek = ws(ui.taskWeek); ui.statWeek = ws(ui.statWeek);
        toast('Settings saved');
        if (!wasWrite && state.settings.writeBack && Auth.configured() && !Auth.has(SCOPE_WRITE)) {
          connectGoogle(true); // explicit, user-initiated permission upgrade
        }
        break;
      }
    }
  });

  async function gcalMark(key) {
    const e = state.calEvents[key];
    if (!e) return;
    if (!confirm('Change this event in Google Calendar? Its title will become “✓ ' + e.summary + '”.')) return;
    try {
      if (!Auth.valid() || !Auth.has(SCOPE_WRITE)) await Auth.request(true);
      const summary = e.summary.startsWith('✓ ') ? e.summary : '✓ ' + e.summary;
      await gfetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(e.calendarId)}/events/${encodeURIComponent(e.eventId)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ summary })
      });
      commit(() => setMeta(key, { gcalMarked: true }));
      toast('Updated in Google Calendar');
      runSync({ calendar: true });
    } catch (err) { if (err.message !== 'not configured') toast('Could not update calendar: ' + err.message); }
  }

  function importFile(file) {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        if (!data || typeof data !== 'object' || !data.settings) throw new Error('Not an Orbit/StudyDash backup');
        commit(() => { state = C.mergeState(state, data); });
        save(); render();
        toast('Backup imported & merged');
      } catch (e) { toast('Import failed: ' + e.message); }
    };
    r.readAsText(file);
  }

  /* ================= Lifecycle ================= */
  document.getElementById('syncStatus').addEventListener('click', () => { if (!Auth.valid() && Auth.everConnected()) connectGoogle(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const latest = load(); // another tab may have written
      state = C.mergeState(state, latest);
      render();
      runSync({});
    }
  });
  window.addEventListener('online', () => { renderStatus(); runSync({}); });
  window.addEventListener('offline', renderStatus);
  window.addEventListener('storage', e => { if (e.key === STORE_KEY) { state = C.mergeState(state, load()); render(); } });
  // Poll other devices' changes while open (cheap: only fetches file version unless it changed).
  setInterval(() => { if (document.visibilityState === 'visible') runSync({}); }, 30000);
  // Re-render periodically so "upcoming", "today" and countdowns stay current.
  setInterval(() => { if (document.visibilityState === 'visible' && $('#sheetRoot').classList.contains('hidden')) render(); }, 60000);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw && nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Update installed — reopen the app to use it'); });
      });
    }).catch(() => {});
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  importRulesFromHash(); importHabitsFromHash();
  Auth.init();
  { const hasData = C.liveHabits(state, { all: true }).length || Object.keys(state.tasks || {}).length || Object.keys(state.calEvents || {}).length;
    if (!Auth.everConnected() && !hasData && !localStorage.getItem('orbit:welcomed') && !localStorage.getItem('pl:connected')) $('#welcome').classList.remove('hidden'); }
  render();
  if (Auth.valid()) runSync({ calendar: Auth.justRedirected ? true : undefined, force: true, manual: !!Auth.justRedirected });

  window.StudyDash = { get state() { return state; }, runSync, Auth }; // for debugging
})();
