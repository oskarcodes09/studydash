/* StudyDash core logic — pure functions, no DOM. Used by app.js and by tests (Node). */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const COLLECTIONS = ['subjects', 'calEvents', 'eventMeta', 'tasks', 'sessions', 'exams', 'habits', 'habitLogs', 'inbox'];
  const PALETTE = ['#818cf8', '#2dd4bf', '#f472b6', '#fbbf24', '#60a5fa', '#a78bfa', '#34d399', '#fb7185', '#f97316', '#22d3ee'];
  const TOPIC_STATUSES = ['not_started', 'in_progress', 'revised', 'needs_revision'];

  const STUDY_COLOR = '#22d3ee';
  function defaultCategories() {
    return [
      { id: 'school', label: 'School', color: '#60a5fa', keywords: ['school', 'les', 'lessen', 'class', 'college', 'klas', 'schule', 'unterricht'] },
      { id: 'work', label: 'Work', color: '#ffab00', keywords: ['work', 'werk', 'werken', 'shift', 'dienst', 'job', 'arbeit'] },
      { id: 'life', label: 'Life', color: '#f472b6', keywords: ['sleep', 'slapen', 'slaap', 'routine', 'gym', 'workout', 'sport', 'breakfast', 'ontbijt', 'dinner', 'avondeten', 'shower', 'douche'] },
      { id: 'private', label: 'Private', color: '#a78bfa', keywords: ['private', 'privé', 'self-study', 'zelfstudie', 'reading', 'lezen', 'project', 'side project', 'coding'] }
    ];
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }

  function emptyState() {
    return {
      schema: 1,
      settings: {
        weeklyTargetHours: 0,
        weekStartsOn: 1, // Monday
        // Detection rules, not data. Editable in Settings.
        keywords: ['study', 'studie', 'studeren', 'leren', 'lernen', 'revision', 'huiswerk', 'homework', '#study'],
        categories: defaultCategories(),   // user-editable; 'study' is built in (keywords above)
        fallbackCategory: 'life',          // for events that match nothing
        hourlyRate: 0,       // optional, for estimated gross earnings (work category)
        calendars: {},       // calendarId -> { name, color, sync, category: 'auto'|categoryId }
        autoCreateSubjects: false,
        writeBack: false,    // allow explicit "mark done in Google Calendar"
        authMode: 'popup',   // 'popup' | 'redirect'
        updatedAt: 0
      },
      subjects: {},  // id -> {id,name,color,aliases,updatedAt,deleted}
      calEvents: {}, // key -> Google event cache (written only by calendar sync)
      eventMeta: {}, // key -> user data about an event: completion, override, subject, notes
      tasks: {},     // id -> manual tasks
      sessions: {},  // id -> actual study sessions
      exams: {},     // id -> exams
      habits: {},    // id -> habit definition
      habitLogs: {}, // 'habitId|YYYY-MM-DD' -> completion (deleted:true = unchecked)
      inbox: {},     // id -> someday / personal reminder
      timer: null,   // {subjectId, taskRef, startedAt} or null
      timerUpdatedAt: 0,
      meta: { lastCalendarSync: 0 }
    };
  }

  /* ---------- Merge (per-record last-writer-wins with tombstones) ---------- */
  function newer(a, b) {
    const ta = (a && a.updatedAt) || 0, tb = (b && b.updatedAt) || 0;
    if (tb !== ta) return tb > ta ? b : a;
    // deterministic tie-break so every device converges to the same value
    return JSON.stringify(b) > JSON.stringify(a) ? b : a;
  }
  function mergeMap(a, b) {
    const out = Object.assign({}, a || {});
    for (const k of Object.keys(b || {})) out[k] = out[k] ? newer(out[k], b[k]) : b[k];
    return out;
  }
  function normalize(s) {
    const base = emptyState();
    if (!s || typeof s !== 'object') return base;
    const out = Object.assign(base, s);
    out.settings = Object.assign(emptyState().settings, s.settings || {});
    if (!(s.settings && Array.isArray(s.settings.categories))) {   // migrate from fixed study/work/personal
      const cats = defaultCategories();
      if (s.settings && Array.isArray(s.settings.workKeywords)) cats.find(c => c.id === 'work').keywords = s.settings.workKeywords.slice();
      out.settings.categories = cats;
    }
    for (const c of COLLECTIONS) out[c] = Object.assign({}, s[c] || {});
    out.meta = Object.assign({ lastCalendarSync: 0 }, s.meta || {});
    return out;
  }
  function mergeState(local, remote) {
    local = normalize(local);
    if (!remote) return local;
    remote = normalize(remote);
    const out = normalize(local);
    for (const c of COLLECTIONS) out[c] = mergeMap(local[c], remote[c]);
    out.settings = (remote.settings.updatedAt || 0) > (local.settings.updatedAt || 0) ? remote.settings : local.settings;
    if ((remote.timerUpdatedAt || 0) > (local.timerUpdatedAt || 0)) { out.timer = remote.timer; out.timerUpdatedAt = remote.timerUpdatedAt; }
    out.meta.lastCalendarSync = Math.max(local.meta.lastCalendarSync || 0, remote.meta.lastCalendarSync || 0);
    return out;
  }

  /* ---------- Dates ---------- */
  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }
  function startOfWeek(t, weekStartsOn) {
    const d = new Date(startOfDay(t));
    const diff = (d.getDay() - (weekStartsOn == null ? 1 : weekStartsOn) + 7) % 7;
    d.setDate(d.getDate() - diff);
    return d.getTime();
  }
  function startOfMonth(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); }
  function overlap(s, e, rs, re) { return Math.max(0, Math.min(e, re) - Math.max(s, rs)); }
  function daysUntil(t, from) { return Math.round((startOfDay(t) - startOfDay(from == null ? Date.now() : from)) / DAY); }

  /* ---------- Calendar import ---------- */
  function eventKey(calendarId, eventId) { return calendarId + '|' + eventId; }

  function parseGEvent(calendarId, ev) {
    const allDay = !ev.start.dateTime;
    const start = allDay ? new Date(ev.start.date + 'T00:00:00').getTime() : Date.parse(ev.start.dateTime);
    const end = allDay ? new Date(ev.end.date + 'T00:00:00').getTime() : Date.parse(ev.end.dateTime);
    return {
      key: eventKey(calendarId, ev.id), calendarId, eventId: ev.id,
      summary: ev.summary || '(no title)',
      description: (ev.description || '').slice(0, 600),
      start, end, allDay,
      htmlLink: ev.htmlLink || '',
      recurringEventId: ev.recurringEventId || ''
    };
  }
  function hashEvent(r) { return [r.summary, r.description, r.start, r.end, r.allDay, r.htmlLink].join('\u0001'); }

  /**
   * Reconcile one calendar's fetched events for the window [winStart, winEnd).
   * - New events are added; changed events updated (keyed by calendar+event ID => no duplicates).
   * - Cancelled events, or known events missing from the window, are marked 'removed' (never hard-deleted),
   *   so completion history in eventMeta survives.
   */
  function reconcileCalendar(state, calendarId, items, winStart, winEnd, t) {
    t = t || Date.now();
    const res = { added: 0, updated: 0, removed: 0 };
    const seen = new Set();
    for (const ev of items || []) {
      if (!ev || !ev.id) continue;
      const key = eventKey(calendarId, ev.id);
      const existing = state.calEvents[key];
      if (ev.status === 'cancelled') {
        if (existing && existing.status !== 'removed') {
          state.calEvents[key] = Object.assign({}, existing, { status: 'removed', removedAt: t, updatedAt: t });
          res.removed++;
        }
        seen.add(key);
        continue;
      }
      if (!ev.start || !ev.end) continue;
      const rec = parseGEvent(calendarId, ev);
      rec.hash = hashEvent(rec);
      rec.status = 'active';
      seen.add(key);
      if (!existing) { rec.updatedAt = t; state.calEvents[key] = rec; res.added++; }
      else if (existing.hash !== rec.hash || existing.status !== 'active') {
        rec.updatedAt = t; state.calEvents[key] = rec; res.updated++;
      }
    }
    for (const key of Object.keys(state.calEvents)) {
      const e = state.calEvents[key];
      if (e.calendarId !== calendarId || e.status !== 'active' || seen.has(key)) continue;
      if (e.end > winStart && e.start < winEnd) {
        state.calEvents[key] = Object.assign({}, e, { status: 'removed', removedAt: t, updatedAt: t });
        res.removed++;
      }
    }
    return res;
  }

  /* ---------- Detection & subjects ---------- */
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function containsWord(text, word) {
    word = (word || '').trim().toLowerCase();
    if (!word) return false;
    if (!/^[\p{L}\p{N}]/u.test(word) || !/[\p{L}\p{N}]$/u.test(word)) return text.toLowerCase().includes(word);
    return new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRe(word) + '($|[^\\p{L}\\p{N}])', 'iu').test(text);
  }
  function liveSubjects(state) { return Object.values(state.subjects).filter(s => !s.deleted); }
  function subjectNames(s) {
    return [s.name].concat((s.aliases || '').split(',')).map(x => x.trim()).filter(Boolean);
  }
  function matchSubject(state, text) {
    let best = null, bestLen = 0;
    for (const s of liveSubjects(state)) {
      for (const n of subjectNames(s)) {
        if (n.length > bestLen && containsWord(text || '', n)) { best = s; bestLen = n.length; }
      }
    }
    return best;
  }
  /** Category definitions incl. built-in study: [{id,label,color,keywords}] */
  function categoryList(state) {
    return [{ id: 'study', label: 'Study', color: STUDY_COLOR, keywords: state.settings.keywords || [] }].concat(state.settings.categories || []);
  }
  function knownCategory(state, id) { return id === 'study' || id === 'ignore' || (state.settings.categories || []).some(c => c.id === id); }
  function fallbackOf(state) { const f = state.settings.fallbackCategory; return knownCategory(state, f) && f !== 'ignore' ? f : ((state.settings.categories || [])[0] || {}).id || 'study'; }
  const resolve = (state, id) => knownCategory(state, id) ? id : fallbackOf(state);   // e.g. legacy 'personal'
  /**
   * Category of a calendar event, checked in order:
   * 1. manual override on the event  2. calendar-wide category  3. all-day events -> 'allday' (not counted as hours)
   * 4. study keyword  5. work keyword  6. title matches a subject  7. otherwise 'personal'.
   * Returns 'ignore' when the user excluded the event.
   */
  function eventCategory(state, ev) {
    const m = state.eventMeta[ev.key];
    if (m && m.category) return resolve(state, m.category);
    if (m && m.studyOverride === 'study') return 'study';            // legacy override
    const cal = state.settings.calendars[ev.calendarId] || {};
    const legacyNot = m && m.studyOverride === 'notstudy';
    const calCat = cal.category || (cal.allStudy ? 'study' : 'auto');
    if (calCat !== 'auto' && !(legacyNot && calCat === 'study')) return resolve(state, calCat);
    if (ev.allDay) return 'allday';
    // keyword match across all categories: the longest (most specific) keyword wins; ties go to list order (study first)
    const title = ev.summary || '', text = title + ' ' + (ev.description || '');
    let best = null, bestLen = 0;
    for (const c of categoryList(state)) {
      if (legacyNot && c.id === 'study') continue;
      for (const k of c.keywords || []) {
        const kk = (k || '').trim();
        if (kk.length > bestLen && containsWord(text, kk)) { best = c.id; bestLen = kk.length; }
      }
    }
    if (best) return best;
    if (!legacyNot && matchSubject(state, title)) return 'study';
    return fallbackOf(state);
  }
  function isStudyEvent(state, ev) { return eventCategory(state, ev) === 'study'; }
  function subjectIdForEvent(state, ev) {
    const m = state.eventMeta[ev.key];
    if (m && m.subjectId && state.subjects[m.subjectId] && !state.subjects[m.subjectId].deleted) return m.subjectId;
    const s = matchSubject(state, ev.summary) || matchSubject(state, ev.description || '');
    return s ? s.id : null;
  }
  /** "Study: Mathematics" -> "Mathematics" (strips detection keywords and separators). */
  function guessSubjectName(summary, keywords) {
    let s = ' ' + (summary || '') + ' ';
    for (const k of keywords || []) {
      if (!k) continue;
      s = s.replace(new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRe(k.trim()) + '(?=$|[^\\p{L}\\p{N}])', 'giu'), '$1');
    }
    s = s.replace(/[#:\-–—|•·()[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length >= 2 && s.length <= 40 ? s : '';
  }
  function autoCreateSubjects(state, t) {
    if (!state.settings.autoCreateSubjects) return 0;
    let n = 0;
    for (const ev of Object.values(state.calEvents)) {
      if (ev.status !== 'active' || !calendarSynced(state, ev.calendarId) || !isStudyEvent(state, ev)) continue;
      if (subjectIdForEvent(state, ev)) continue;
      const name = guessSubjectName(ev.summary, state.settings.keywords);
      if (!name) continue;
      if (liveSubjects(state).some(s => s.name.toLowerCase() === name.toLowerCase())) continue;
      const id = uid();
      state.subjects[id] = { id, name, color: PALETTE[liveSubjects(state).length % PALETTE.length], aliases: '', updatedAt: t || Date.now() };
      n++;
    }
    return n;
  }
  function calendarSynced(state, calendarId) {
    const c = state.settings.calendars[calendarId];
    return !!(c && c.sync);
  }

  /* ---------- Derived views ---------- */
  /** Study blocks from Google Calendar as tasks. Removed events stay only if completed (history). */
  function studyBlocks(state, opts) {
    opts = opts || {};
    const out = [];
    for (const ev of Object.values(state.calEvents)) {
      if (!calendarSynced(state, ev.calendarId)) continue;
      if (!isStudyEvent(state, ev)) continue;
      const m = state.eventMeta[ev.key] || {};
      if (ev.status === 'removed' && !m.completed && !opts.includeRemoved) continue;
      if (m.dismissed && ev.status === 'removed') continue;
      out.push({
        ref: 'cal:' + ev.key, key: ev.key, kind: 'calendar', title: ev.summary,
        subjectId: subjectIdForEvent(state, ev), start: ev.start, end: ev.end,
        plannedMs: Math.max(0, ev.end - ev.start), completed: !!m.completed, completedAt: m.completedAt || 0,
        notes: m.notes || '', removed: ev.status === 'removed', htmlLink: ev.htmlLink, gcalMarked: !!m.gcalMarked
      });
    }
    return out.sort((a, b) => a.start - b.start);
  }
  /** All active, synced events overlapping [from,to) with their category (for agenda / calendar views). */
  function agenda(state, from, to) {
    return Object.values(state.calEvents).filter(ev => ev.status === 'active' && calendarSynced(state, ev.calendarId) && ev.end > from && ev.start < to)
      .map(ev => {
        const m = state.eventMeta[ev.key] || {};
        return { key: ev.key, title: ev.summary, start: ev.start, end: ev.end, allDay: ev.allDay, category: eventCategory(state, ev),
          subjectId: subjectIdForEvent(state, ev), completed: !!m.completed, notes: m.notes || '', htmlLink: ev.htmlLink, calendarId: ev.calendarId };
      }).filter(e => e.category !== 'ignore').sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start));
  }
  /** Scheduled hours of a category in [from,to) from the calendar (all-day and ignored events excluded). */
  function scheduledMs(state, from, to, category) {
    let ms = 0;
    for (const ev of Object.values(state.calEvents)) {
      if (ev.status !== 'active' || ev.allDay || !calendarSynced(state, ev.calendarId)) continue;
      if (eventCategory(state, ev) !== category) continue;
      ms += overlap(ev.start, ev.end, from, to);
    }
    return ms;
  }
  function nonStudyEvents(state, from, to) {
    return Object.values(state.calEvents).filter(ev =>
      ev.status === 'active' && calendarSynced(state, ev.calendarId) && !isStudyEvent(state, ev) && ev.end > from && ev.start < to
    ).sort((a, b) => a.start - b.start);
  }
  function manualTasks(state) {
    return Object.values(state.tasks).filter(t => !t.deleted).map(t => ({
      ref: 'task:' + t.id, id: t.id, kind: t.type || 'other', title: t.title, subjectId: t.subjectId || null,
      due: t.due || 0, completed: !!t.completed, completedAt: t.completedAt || 0, notes: t.notes || '',
      steps: (t.steps || []).filter(x => x && x.title), progress: taskProgress(t)
    }));
  }
  /** Share of steps done (null when the task has no steps); a completed task counts as 100%. */
  function taskProgress(t) {
    const st = (t.steps || []).filter(x => x && x.title);
    if (!st.length) return t.completed ? 1 : null;
    return t.completed ? 1 : st.filter(x => x.done).length / st.length;
  }
  /** Tasks for Home: overdue, due today, in progress, then the next ones; plus today's done count. */
  function todayTasks(state, nowT) {
    nowT = nowT || Date.now();
    const d0 = startOfDay(nowT), d1 = addDays(d0, 1), all = manualTasks(state);
    const doneToday = all.filter(t => t.completed && t.completedAt >= d0 && t.completedAt < d1);
    const open = all.filter(t => !t.completed);
    const dueToday = open.filter(t => t.due && t.due < d1);
    const rank = t => t.due && t.due < d0 ? 0 : t.due && t.due < d1 ? 1 : (t.progress > 0 ? 2 : t.due ? 3 : 4);
    const list = open.slice().sort((a, b) => (rank(a) - rank(b)) || ((a.due || 9e15) - (b.due || 9e15)) || ((b.progress || 0) - (a.progress || 0)));
    const doneDue = doneToday.length, total = dueToday.length + doneDue;
    return { list, dueToday, doneToday, total, done: doneDue, pct: total ? doneDue / total : null, overdue: open.filter(t => t.due && t.due < d0).length };
  }
  function liveSessions(state) {
    return Object.values(state.sessions).filter(s => !s.deleted && s.end > s.start).sort((a, b) => b.start - a.start);
  }
  /** Tasks belonging to week [ws, ws+7d). Manual tasks without deadline belong to the current week. */
  function weekTasks(state, ws, nowT) {
    const we = addDays(ws, 7);
    nowT = nowT || Date.now();
    const cal = studyBlocks(state).filter(b => b.start >= ws && b.start < we);
    const isCurrent = nowT >= ws && nowT < we;
    const man = manualTasks(state).filter(t => t.due ? (t.due >= ws && t.due < we) :
      (isCurrent ? (!t.completed || (t.completedAt >= ws && t.completedAt < we)) : (t.completed && t.completedAt >= ws && t.completedAt < we)));
    const all = cal.concat(man);
    const done = all.filter(x => x.completed).length;
    return { items: all, done, total: all.length, pct: all.length ? Math.round(done / all.length * 100) : 0 };
  }
  function actualMs(state, from, to, subjectId) {
    let ms = 0;
    for (const s of liveSessions(state)) {
      if (subjectId !== undefined && (s.subjectId || null) !== subjectId) continue;
      ms += overlap(s.start, s.end, from, to);
    }
    return ms;
  }
  function plannedMs(state, from, to, subjectId) {
    let ms = 0;
    for (const b of studyBlocks(state)) {
      if (subjectId !== undefined && b.subjectId !== subjectId) continue;
      ms += overlap(b.start, b.end, from, to);
    }
    return ms;
  }
  function efficiency(state, from, to, nowT) {
    nowT = nowT || Date.now();
    const blocks = studyBlocks(state).filter(b => b.start >= from && b.start < to);
    const completed = blocks.filter(b => b.completed).length;
    const missed = blocks.filter(b => !b.completed && b.end <= nowT).length;
    const upcoming = blocks.filter(b => !b.completed && b.end > nowT).length;
    const planned = plannedMs(state, from, to);
    const actual = actualMs(state, from, to);
    return { planned, actual, completed, missed, upcoming, total: blocks.length, ratio: planned ? actual / planned : null };
  }
  function bySubject(state, from, to) {
    const map = new Map();
    for (const s of liveSessions(state)) {
      const ms = overlap(s.start, s.end, from, to);
      if (!ms) continue;
      const k = s.subjectId || null;
      map.set(k, (map.get(k) || 0) + ms);
    }
    return [...map.entries()].map(([subjectId, ms]) => ({ subjectId, ms })).sort((a, b) => b.ms - a.ms);
  }
  function upcomingExams(state, nowT) {
    const today = startOfDay(nowT || Date.now());
    return Object.values(state.exams).filter(e => !e.deleted && e.date && e.date >= today).sort((a, b) => a.date - b.date);
  }
  function examProgress(exam) {
    const topics = exam.topics || [];
    if (!topics.length) return { pct: Math.round(exam.progress || 0), counts: null };
    const counts = { not_started: 0, in_progress: 0, revised: 0, needs_revision: 0 };
    for (const t of topics) counts[t.status in counts ? t.status : 'not_started']++;
    return { pct: Math.round(counts.revised / topics.length * 100), counts, total: topics.length };
  }

  /* ---------- Habits ---------- */
  const pad2 = n => String(n).padStart(2, '0');
  function dayKey(t) { const d = new Date(t); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function fromDayKey(k) { return new Date(k + 'T00:00:00').getTime(); }
  const POINTS = { full: 10, tiny: 6 };   // the minimum version still counts: consistency over perfection
  const STAGES = [[0, 'Dust'], [5, 'Spark'], [20, 'Protostar'], [60, 'Star'], [150, 'System'], [350, 'Constellation'], [800, 'Galaxy']];
  const MOONS = [10, 30, 75, 150, 300, 600];

  function liveHabits(state, opts) {
    opts = opts || {};
    return Object.values(state.habits || {}).filter(h => !h.deleted && (opts.all || h.status !== 'archived'))
      .sort((a, b) => (a.order || a.createdAt || 0) - (b.order || b.createdAt || 0));
  }
  function habitLog(state, hid, key) { const l = (state.habitLogs || {})[hid + '|' + key]; return l && !l.deleted ? l : null; }
  function habitLogs(state, hid) { return Object.values(state.habitLogs || {}).filter(l => !l.deleted && l.habitId === hid); }
  function habitStart(h) { return startOfDay(h.startDate ? fromDayKey(h.startDate) : (h.createdAt || 0)); }
  /** Is this habit expected on this day? Weekly and one-time habits are flexible (any day). */
  function habitScheduledOn(state, h, t, weekStartsOn) {
    if (h.status !== 'active' || startOfDay(t) < habitStart(h)) return false;
    const dow = new Date(t).getDay();
    if (h.type === 'weekdays') return (h.days || []).includes(dow);
    if (h.type === 'weekly') return weekCount(state, h, t, weekStartsOn) < (h.perWeek || 1) || !!habitLog(state, h.id, dayKey(t));
    if (h.type === 'once') return habitLogs(state, h.id).length === 0 || !!habitLog(state, h.id, dayKey(t));
    return true; // daily
  }
  function weekCount(state, h, t, weekStartsOn) {
    const ws = startOfWeek(t, weekStartsOn); let n = 0;
    for (let i = 0; i < 7; i++) if (habitLog(state, h.id, dayKey(addDays(ws, i)))) n++;
    return n;
  }
  /**
   * Consistency over the last `days` days (default 28), as a share of opportunities.
   * Today only counts once done, so an unfinished today never lowers the number.
   * Weekly habits count per week against their weekly target (capped).
   */
  function habitConsistency(state, h, nowT, days, weekStartsOn) {
    nowT = nowT || Date.now(); days = days || 28;
    const today = startOfDay(nowT), from = Math.max(habitStart(h), addDays(today, -(days - 1)));
    if (from > today) return { done: 0, of: 0, pct: null };
    let done = 0, of = 0;
    if (h.type === 'weekly') {
      const per = h.perWeek || 1;
      for (let w = startOfWeek(from, weekStartsOn); w <= today; w = addDays(w, 7)) {
        let n = 0; for (let i = 0; i < 7; i++) { const d = addDays(w, i); if (d >= from && d <= today && habitLog(state, h.id, dayKey(d))) n++; }
        const current = addDays(w, 7) > today;
        done += Math.min(n, per); of += current ? Math.min(n, per) : per;
      }
    } else if (h.type === 'once') {
      const n = habitLogs(state, h.id).length ? 1 : 0; return { done: n, of: 1, pct: n ? 1 : null };
    } else {
      for (let d = from; d <= today; d = addDays(d, 1)) {
        const dow = new Date(d).getDay();
        if (h.type === 'weekdays' && !(h.days || []).includes(dow)) continue;
        const isDone = !!habitLog(state, h.id, dayKey(d));
        if (d === today && !isDone) continue;
        of++; if (isDone) done++;
      }
    }
    return { done, of, pct: of ? done / of : null };
  }
  /** Gentle progressive-difficulty prompt: consistent for 2+ weeks at the current version. */
  function levelUpReady(state, h, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    if (h.status !== 'active' || h.type === 'once' || h.levelUpDismissedAt && nowT - h.levelUpDismissedAt < 14 * DAY) return false;
    if (nowT - Math.max(h.levelSince || 0, habitStart(h)) < 14 * DAY) return false;
    const c = habitConsistency(state, h, nowT, 14, weekStartsOn);
    return c.of >= 6 && c.pct >= 0.85;
  }
  /** Growth of the personal system: points and completions per category; never decreases with missed days. */
  function growth(state) {
    const byCat = {}; let total = 0, points = 0;
    for (const l of Object.values(state.habitLogs || {})) {
      if (l.deleted) continue;
      const h = (state.habits || {})[l.habitId];
      if (!h || h.deleted) continue;
      const c = h.category || 'life', p = l.tiny ? POINTS.tiny : POINTS.full;
      byCat[c] = byCat[c] || { id: c, points: 0, completions: 0 };
      byCat[c].points += p; byCat[c].completions++;
      total++; points += p;
    }
    let stage = STAGES[0], next = null;
    for (let i = 0; i < STAGES.length; i++) if (total >= STAGES[i][0]) { stage = STAGES[i]; next = STAGES[i + 1] || null; }
    for (const c of Object.values(byCat)) {
      c.moons = MOONS.filter(m => c.completions >= m).length;
      c.nextMoon = MOONS.find(m => c.completions < m) || null;
    }
    return { byCat, total, points, stage: stage[1], stageAt: stage[0], next: next ? { name: next[1], at: next[0] } : null, stars: Math.min(360, Math.floor(total / 2)) };
  }
  /* ---------- Habit formation (Lally et al. 2010; SRBAI, Gardner et al. 2012) ----------
   Automaticity grows asymptotically with repetitions; the median plateau (95% of max) was ~66 days of
   daily repetition. We model est. automaticity = 1 - exp(-k * repetitions) with k = ln(20)/66, so
   missed days slow progress but never reset it. A self-check with the 4 SRBAI items (1–5) overrides the estimate. */
  const AUTO_K = Math.log(20) / 66;
  const SRBAI = ['I do it automatically', 'I do it without having to consciously remember', 'I do it without thinking', 'I start doing it before I realise I’m doing it'];
  const MAX_FORMING = 2;   // heuristic: build at most two new habits at the same time
  function estAutomaticity(state, h) { return 1 - Math.exp(-AUTO_K * habitLogs(state, h.id).length); }
  function habitPhase(state, h) {
    if (h.automaticAt) return 'formed';
    if (h.type === 'once') return 'once';
    return 'forming';
  }
  /** Ready for an automaticity self-check: 3+ weeks old, consistent for the last 3 weeks, not asked recently. */
  function autoCheckDue(state, h, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    if (h.status !== 'active' || h.deleted || h.automaticAt || h.type === 'once') return false;
    if (nowT - habitStart(h) < 21 * DAY) return false;
    if (h.autoCheckedAt && nowT - h.autoCheckedAt < 14 * DAY) return false;
    const c = habitConsistency(state, h, nowT, 21, weekStartsOn);
    return c.of >= (h.type === 'weekly' ? 6 : 10) && c.pct >= 0.8;
  }
  function srbaiScore(answers) { const a = (answers || []).map(Number).filter(x => x >= 1 && x <= 5); return a.length === 4 ? a.reduce((x, y) => x + y, 0) / 4 : null; }
  /** Should you start a new habit now? Based on how many habits are still forming and how far along they are. */
  function newHabitReadiness(state, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    const forming = liveHabits(state).filter(h => h.status === 'active' && habitPhase(state, h) === 'forming')
      .map(h => ({ h, est: estAutomaticity(state, h), c: habitConsistency(state, h, nowT, 21, weekStartsOn) }));
    const settled = x => x.est >= 0.6 || (x.c.pct != null && x.c.pct >= 0.8 && nowT - habitStart(x.h) >= 21 * DAY);
    const busy = forming.filter(x => !settled(x));
    const ready = busy.length < MAX_FORMING && !busy.some(x => nowT - habitStart(x.h) < 14 * DAY);
    // estimate when the slot frees up if you keep doing the busy habits as planned:
    // whichever comes first of ~60% estimated automaticity or 3 consistent weeks (and at least 2 weeks old)
    let waitDays = null;
    if (!ready && busy.length) {
      const est = x => {
        const freq = x.h.type === 'weekly' ? (x.h.perWeek || 1) / 7 : x.h.type === 'weekdays' ? (x.h.days || []).length / 7 : 1;
        const repsNeeded = Math.max(0, Math.ceil(Math.log(1 / 0.4) / AUTO_K) - habitLogs(state, x.h.id).length);
        const age = Math.floor((nowT - habitStart(x.h)) / DAY);
        return Math.max(14 - age, Math.min(Math.ceil(repsNeeded / Math.max(0.1, freq)), Math.max(0, 21 - age)), 0);
      };
      const waits = busy.map(est).sort((a, b) => a - b);
      // too many forming: the slot opens once enough of them settle; otherwise wait for the young one(s) to pass 2 weeks
      waitDays = busy.length >= MAX_FORMING ? waits[busy.length - MAX_FORMING] : waits[waits.length - 1];
    }
    return { ready, forming, busy: busy.map(x => x.h), waitDays, max: MAX_FORMING };
  }

  /* ---------- Inbox (someday) ---------- */
  function liveInbox(state, status) {
    return Object.values(state.inbox || {}).filter(i => !i.deleted && (!status || (i.status || 'open') === status));
  }
  function inboxReviewDue(state, nowT) {
    nowT = nowT || Date.now();
    const open = liveInbox(state, 'open'); const st = state.settings;
    if (open.length < 3) return false;
    if (nowT < (st.inboxSnoozeUntil || 0)) return false;
    if (nowT - (st.lastInboxReview || 0) < 7 * DAY) return false;
    return open.some(i => nowT - (i.reviewedAt || i.createdAt || 0) > 7 * DAY);
  }

  /* ---------- Export ---------- */
  function sessionsCsv(state) {
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['start', 'end', 'minutes', 'subject', 'notes']];
    for (const s of liveSessions(state).slice().reverse()) {
      const sub = s.subjectId && state.subjects[s.subjectId] ? state.subjects[s.subjectId].name : '';
      rows.push([new Date(s.start).toISOString(), new Date(s.end).toISOString(), Math.round((s.end - s.start) / 60000), sub, s.notes || '']);
    }
    return rows.map(r => r.map(q).join(',')).join('\n');
  }

  const api = {
    DAY, COLLECTIONS, PALETTE, TOPIC_STATUSES, uid, emptyState, normalize, mergeState, mergeMap,
    startOfDay, addDays, startOfWeek, startOfMonth, overlap, daysUntil,
    defaultCategories, categoryList, eventCategory, agenda, scheduledMs, STUDY_COLOR,
    eventKey, parseGEvent, reconcileCalendar, containsWord, matchSubject, isStudyEvent, subjectIdForEvent,
    guessSubjectName, autoCreateSubjects, calendarSynced, liveSubjects,
    studyBlocks, nonStudyEvents, manualTasks, liveSessions, weekTasks, actualMs, plannedMs, efficiency, bySubject,
    upcomingExams, examProgress, sessionsCsv, taskProgress, todayTasks,
    habitStartDay: habitStart, dayKey, fromDayKey, POINTS, STAGES, MOONS, liveHabits, habitLog, habitLogs, habitScheduledOn, weekCount, habitConsistency, levelUpReady, growth,
    liveInbox, inboxReviewDue, AUTO_K, SRBAI, MAX_FORMING, estAutomaticity, habitPhase, autoCheckDue, srbaiScore, newHabitReadiness
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
