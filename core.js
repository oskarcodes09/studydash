/* StudyDash core logic — pure functions, no DOM. Used by app.js and by tests (Node). */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const COLLECTIONS = ['subjects', 'calEvents', 'eventMeta', 'tasks', 'sessions', 'exams', 'habits', 'habitLogs', 'inbox', 'quits', 'rules', 'goals'];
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
      quits: {}, rules: {}, goals: {},     // id -> things you're quitting: {name, since, goalDays, slips[], longestMs}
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
  /* ---------- Sessions: one tracking system, two kinds ----------
     'study' = time on a subject (timer, logged, or a confirmed calendar block)
     'task'  = time spent working on a task (timer started from a task). Never mixed in study hours. */
  function sessionKind(s) { return s.kind || (s.taskRef && String(s.taskRef).startsWith('task:') ? 'task' : 'study'); }
  function taskCategory(state, t) {
    const ids = (state.settings.categories || []).map(c => c.id);
    if (!t) return fallbackOf(state);
    if (ids.includes(t.type)) return t.type;
    if (t.type === 'assignment' || t.type === 'revision') return ids.includes('school') ? 'school' : 'study';
    return fallbackOf(state);
  }
  function sessionCategory(state, s) {
    if (sessionKind(s) === 'study') return 'study';
    const t = state.tasks[String(s.taskRef || '').slice(5)];
    return t ? taskCategory(state, t) : (s.category || fallbackOf(state));
  }
  function actualMs(state, from, to, subjectId) {
    let ms = 0;
    for (const s of liveSessions(state)) {
      if (sessionKind(s) !== 'study') continue;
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
    for (const s of liveSessions(state).filter(x => sessionKind(x) === 'study')) {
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
  const STAGES = [[0, 'Level 1'], [5, 'Level 2'], [20, 'Level 3'], [60, 'Level 4'], [150, 'Level 5'], [350, 'Level 6'], [800, 'Level 7']];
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
  /* ---------- Statistics (real data only) ---------- */
  function taskMs(state, from, to, cat) {
    let ms = 0;
    for (const x of liveSessions(state)) {
      if (sessionKind(x) !== 'task') continue;
      if (cat && sessionCategory(state, x) !== cat) continue;
      ms += overlap(x.start, x.end, from, to);
    }
    return ms;
  }
  function taskTimeById(state, id) { return liveSessions(state).filter(x => x.taskRef === 'task:' + id).reduce((a, x) => a + x.end - x.start, 0); }
  function tasksDoneIn(state, from, to, cat) {
    return Object.values(state.tasks).filter(t => !t.deleted && t.completed && t.completedAt >= from && t.completedAt < to && (!cat || taskCategory(state, t) === cat));
  }
  function hasCat(state, id) { return (state.settings.categories || []).some(c => c.id === id); }
  /** Day statistics. cat filters to one category ('study' = study only). School = school hours from the calendar that have already passed. */
  function dayStats(state, day, cat, nowT) {
    nowT = nowT || Date.now();
    const d0 = startOfDay(day), d1 = addDays(d0, 1), upTo = Math.min(d1, Math.max(d0, nowT));
    const study = !cat || cat === 'study' ? actualMs(state, d0, d1) : 0;
    const task = cat === 'study' ? 0 : taskMs(state, d0, d1, cat || undefined);
    const school = (!cat || cat === 'school') && hasCat(state, 'school') ? scheduledMs(state, d0, upTo, 'school') : 0;
    const done = cat === 'study' ? [] : tasksDoneIn(state, d0, d1, cat || undefined);
    const open = cat === 'study' ? [] : manualTasks(state).filter(t => !t.completed && t.due && t.due < d1 && (!cat || taskCategory(state, state.tasks[t.id]) === cat));
    return { day: d0, study, task, school, productive: study + task + school, focus: study + task, done: done.length, remaining: open.length };
  }
  function sumDays(days) {
    const o = { study: 0, task: 0, school: 0, productive: 0, focus: 0, done: 0 };
    for (const d of days) for (const k in o) o[k] += d[k];
    return o;
  }
  function weekStats(state, ws, cat, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    const days = []; for (let i = 0; i < 7; i++) days.push(dayStats(state, addDays(ws, i), cat, nowT));
    const prevDays = []; for (let i = 0; i < 7; i++) prevDays.push(dayStats(state, addDays(ws, i - 7), cat, nowT));
    const total = sumDays(days), prev = sumDays(prevDays);
    const elapsed = nowT < ws ? 0 : Math.min(7, Math.floor((startOfDay(nowT) - ws) / DAY) + 1);
    let avg4 = 0; for (let w = 1; w <= 4; w++) { const wd = []; for (let i = 0; i < 7; i++) wd.push(dayStats(state, addDays(ws, i - 7 * w), cat, nowT)); avg4 += sumDays(wd).productive / 4; }
    return { days, total, prev, elapsed, avgStudy: elapsed ? total.study / elapsed : 0, avg4Productive: avg4 };
  }
  /** Active day = at least 15 focused minutes, a completed task, or a habit done. */
  function activeDaySet(state) {
    const set = new Set(), focus = new Map();
    for (const x of liveSessions(state)) { const k = dayKey(x.start); focus.set(k, (focus.get(k) || 0) + (x.end - x.start)); }
    for (const [k, ms] of focus) if (ms >= 15 * 60000) set.add(k);
    for (const t of Object.values(state.tasks)) if (!t.deleted && t.completed && t.completedAt) set.add(dayKey(t.completedAt));
    for (const l of Object.values(state.habitLogs || {})) if (!l.deleted && state.habits[l.habitId] && !state.habits[l.habitId].deleted) set.add(l.date);
    return set;
  }
  function monthStats(state, monthStart, cat, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    const m0 = startOfMonth(monthStart), mEnd = (() => { const d = new Date(m0); d.setMonth(d.getMonth() + 1); return d.getTime(); })();
    const days = []; for (let d = m0; d < mEnd && d <= nowT; d = addDays(d, 1)) days.push(dayStats(state, d, cat, nowT));
    const total = sumDays(days), act = activeDaySet(state);
    const activeN = days.filter(d => act.has(dayKey(d.day))).length;
    const weeks = []; const cw = startOfWeek(nowT, weekStartsOn);
    for (let i = 11; i >= 0; i--) { const w0 = addDays(cw, -7 * i); const wd = []; for (let j = 0; j < 7; j++) wd.push(dayStats(state, addDays(w0, j), cat, nowT)); const t = sumDays(wd); weeks.push({ ws: w0, study: t.study, task: t.task, school: t.school, productive: t.productive }); }
    return { total, days, elapsed: days.length, active: activeN, consistency: days.length ? activeN / days.length : null, weeks };
  }

  /* ---------- Progression: energy from real work (never from plans or bare clicks) ----------
     1 energy per tracked focused minute (study + task time), completed tasks 20 (+5 per step, max 4 steps,
     at most 6 tasks per day count), habits 10 (minimum version 6). Nothing decays: missed days pause growth. */
  const ENERGY = { task: 20, step: 5, maxSteps: 4, tasksPerDay: 6 };
  const STAGE_E = [[0, 'Level 1'], [60, 'Level 2'], [600, 'Level 3'], [3000, 'Level 4'], [9000, 'Level 5'], [24000, 'Level 6'], [60000, 'Level 7']];
  const MOON_E = [300, 1200, 3000, 6000, 12000, 24000];
  function workEvents(state) {
    const ev = [];   // {t, cat, e, kind}
    for (const x of liveSessions(state)) ev.push({ t: x.start, cat: sessionCategory(state, x), e: Math.round((x.end - x.start) / 60000), kind: sessionKind(x) });
    const perDay = new Map();
    for (const t of Object.values(state.tasks).filter(t => !t.deleted && t.completed && t.completedAt).sort((a, b) => a.completedAt - b.completedAt)) {
      const k = dayKey(t.completedAt), n = perDay.get(k) || 0; if (n >= ENERGY.tasksPerDay) continue; perDay.set(k, n + 1);
      const steps = Math.min(ENERGY.maxSteps, (t.steps || []).filter(x => x && x.title).length);
      ev.push({ t: t.completedAt, cat: taskCategory(state, t), e: ENERGY.task + ENERGY.step * steps, kind: 'taskdone' });
    }
    for (const l of Object.values(state.habitLogs || {})) {
      if (l.deleted) continue; const h = state.habits[l.habitId]; if (!h || h.deleted) continue;
      ev.push({ t: l.at || fromDayKey(l.date) + 12 * 3600e3, cat: h.category || fallbackOf(state), e: l.tiny ? POINTS.tiny : POINTS.full, kind: 'habit' });
    }
    return ev;
  }
  function growth(state, nowT) {
    nowT = nowT || Date.now();
    const byCat = {}; let energy = 0, actions = 0, today = 0, week = 0;
    const d0 = startOfDay(nowT), w0 = startOfWeek(nowT, state.settings.weekStartsOn);
    for (const e of workEvents(state)) {
      const c = byCat[e.cat] = byCat[e.cat] || { id: e.cat, energy: 0, points: 0, completions: 0 };
      c.energy += e.e; c.points += e.e; c.completions++; energy += e.e; actions++;
      if (e.t >= d0) today += e.e; if (e.t >= w0) week += e.e;
    }
    let stage = STAGE_E[0], next = null, idx = 0;
    for (let i = 0; i < STAGE_E.length; i++) if (energy >= STAGE_E[i][0]) { stage = STAGE_E[i]; next = STAGE_E[i + 1] || null; idx = i; }
    for (const c of Object.values(byCat)) { c.moons = MOON_E.filter(m => c.energy >= m).length; c.nextMoon = MOON_E.find(m => c.energy < m) || null; }
    const days = activeDaySet(state);
    return { byCat, energy, total: actions, actions, points: energy, today, week, stage: stage[1], stageIndex: idx, stageAt: stage[0],
      next: next ? { name: next[1], at: next[0] } : null, progress: next ? (energy - stage[0]) / (next[0] - stage[0]) : 1,
      activeDays: days.size, stars: Math.min(400, days.size) };
  }
  function milestones(state, nowT) {
    const focusMin = liveSessions(state).reduce((a, x) => a + (x.end - x.start), 0) / 60000;
    const tasks = Object.values(state.tasks).filter(t => !t.deleted && t.completed).length;
    const days = activeDaySet(state).size;
    const formed = Object.values(state.habits || {}).filter(h => !h.deleted && h.automaticAt).length;
    const list = [];
    for (const h of [1, 10, 50, 100, 250, 500]) list.push({ id: 'h' + h, group: 'FOCUS', label: `${h} focused hour${h > 1 ? 's' : ''}`, value: focusMin / 60, goal: h });
    for (const n of [1, 10, 50, 100, 250]) list.push({ id: 't' + n, group: 'TASKS', label: `${n} task${n > 1 ? 's' : ''} completed`, value: tasks, goal: n });
    for (const n of [7, 30, 100, 200]) list.push({ id: 'd' + n, group: 'DAYS', label: `${n} active days`, value: days, goal: n });
    for (const n of [1, 3]) list.push({ id: 'f' + n, group: 'HABITS', label: `${n} habit${n > 1 ? 's' : ''} formed`, value: formed, goal: n });
    for (const m of list) { m.done = m.value >= m.goal; m.progress = Math.min(1, m.value / m.goal); }
    return list;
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

  /* ---------- Quitting ----------
     Relapse-prevention informed (Marlatt): a slip (lapse) is logged, not a wipe-out. The streak restarts,
     but clean days, money/time saved and urges beaten are kept, so one slip stays one data point. */
  const QUIT_STEPS = [1, 3, 7, 14, 30, 60, 90, 180, 365];
  function liveRules(state) { return Object.values(state.rules || {}).filter(r => !r.deleted && (r.text || '').trim()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || 0) - (b.createdAt || 0)); }
  function liveQuits(state) { return Object.values(state.quits || {}).filter(q => !q.deleted).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)); }
  const slipTimes = q => (q.slips || []).map(x => typeof x === 'number' ? x : x.at).filter(Boolean).sort((a, b) => a - b);
  function quitStart(q) { return q.startedAt || Math.min(q.since || Date.now(), ...slipTimes(q).map(t => t - 1), q.createdAt || Infinity); }
  function quitStats(q, nowT) {
    nowT = nowT || Date.now();
    const elapsed = Math.max(0, nowT - (q.since || nowT)), goalMs = (q.goalDays || 0) * DAY, slips = slipTimes(q);
    const start = quitStart(q), startDay = startOfDay(start), today = startOfDay(nowT);
    const slipDays = new Set(slips.map(t => dayKey(t)));
    // whole days since the quit started (the start day counts from the quit moment)
    const totalDays = Math.max(0, Math.round((today - startDay) / DAY));
    let cleanDays = 0; for (let d = startDay; d < today; d = addDays(d, 1)) if (!slipDays.has(dayKey(d))) cleanDays++;
    const window = Math.min(30, totalDays); let clean30 = 0;
    for (let i = 1; i <= window; i++) if (!slipDays.has(dayKey(addDays(today, -i)))) clean30++;
    const streakDays = elapsed / DAY, next = QUIT_STEPS.find(x => x > streakDays) || null, prev = [...QUIT_STEPS].reverse().find(x => x <= streakDays) || 0;
    const urges = (q.urges || []), beaten = urges.filter(u => u.outcome === 'passed').length;
    const trig = {}; for (const t of [...urges.map(u => u.trigger), ...(q.slips || []).map(x => x && x.trigger)]) { const k = (t || '').trim().toLowerCase(); if (k) trig[k] = (trig[k] || 0) + 1; }
    return { elapsed, days: Math.floor(streakDays), longest: Math.max(q.longestMs || 0, elapsed), slips: slips.length,
      goalMs, left: goalMs ? Math.max(0, goalMs - elapsed) : null, pct: goalMs ? Math.min(1, elapsed / goalMs) : null, reached: goalMs ? elapsed >= goalMs : false,
      totalDays, cleanDays, clean30, window, nextStep: next, prevStep: prev, toNext: next ? next * DAY - elapsed : 0, stepPct: next ? (streakDays - prev) / (next - prev) : 1,
      reachedSteps: QUIT_STEPS.filter(x => x <= Math.max(streakDays, (q.longestMs || 0) / DAY)),
      saved: (q.costPerDay || 0) * cleanDays, minutesBack: (q.minPerDay || 0) * cleanDays, urgesBeaten: beaten, urgesTotal: urges.length,
      triggers: Object.entries(trig).sort((a, b) => b[1] - a[1]).slice(0, 4) };
  }
  /* Urge mountain: each urge ridden out is a mastery experience (self-efficacy). Height only goes up. */
  const URGE_CAMPS = [1, 3, 5, 10, 20, 35, 50, 75, 100];
  function urgeClimb(n) {
    n = Math.max(0, n || 0); const L = URGE_CAMPS.length;
    const camp = URGE_CAMPS.filter(c => n >= c).length;
    if (camp >= L) return { n, camp, next: null, toNext: 0, frac: 1, summit: true };
    const lo = camp ? URGE_CAMPS[camp - 1] : 0, hi = URGE_CAMPS[camp];
    return { n, camp, next: hi, toNext: hi - n, frac: (camp + (n - lo) / (hi - lo)) / L, summit: false };
  }
  /** Log a slip: the streak restarts, everything else is kept. */
  function quitReset(q, nowT, trigger) {
    nowT = nowT || Date.now();
    const st = quitStats(q, nowT);
    return Object.assign({}, q, { startedAt: quitStart(q), since: nowT, longestMs: st.longest, slips: (q.slips || []).concat({ at: nowT, trigger: trigger || '' }) });
  }
  function quitUrge(q, outcome, durMs, trigger, nowT) {
    nowT = nowT || Date.now();
    const u = { at: nowT, outcome, durMs: durMs || 0, trigger: trigger || '' };
    const out = Object.assign({}, q, { urges: (q.urges || []).concat(u) });
    return outcome === 'slipped' ? quitReset(out, nowT, trigger) : out;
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

  /* ---------- Goals → Habits ----------
     A goal is the outcome; habits are the daily/weekly inputs. A habit can feed several goals.
     Goal progress = average consistency of its active linked habits (each habit weighs the same),
     so one daily habit can't drown out a 3×/week one. */
  function liveGoals(state) { return Object.values(state.goals || {}).filter(g => !g.deleted).sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0)); }
  function goalIdsOf(state, h) { return (h.goalIds || []).filter(id => state.goals && state.goals[id] && !state.goals[id].deleted); }
  function goalHabits(state, gid, opts) { return liveHabits(state, opts).filter(h => (h.goalIds || []).includes(gid)); }
  function goalProgress(state, g, nowT, weekStartsOn) {
    nowT = nowT || Date.now();
    const hs = goalHabits(state, g.id).filter(h => h.status === 'active'), k = dayKey(nowT);
    const per = hs.map(h => ({ h, c28: habitConsistency(state, h, nowT, 28, weekStartsOn), c7: habitConsistency(state, h, nowT, 7, weekStartsOn),
      today: habitScheduledOn(state, h, nowT, weekStartsOn), done: !!habitLog(state, h.id, k) }));
    const avg = key => { const v = per.filter(x => x.h.type !== 'once' && x[key].pct != null).map(x => x[key].pct); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const st = habitStreaks(state, hs, nowT);
    return { habits: per, count: hs.length, pct: avg('c28'), pct7: avg('c7'),
      todayOf: per.filter(x => x.today).length, todayDone: per.filter(x => x.today && x.done).length, streak: st.current, total: st.total };
  }
  /** Last n days for one habit: 'done' | 'tiny' | 'miss' (expected, not done) | 'off' (not expected) | 'pre' (before start). Oldest first. */
  function habitRecent(state, h, nowT, n) {
    const today = startOfDay(nowT || Date.now()), out = [];
    for (let i = (n || 7) - 1; i >= 0; i--) {
      const t = addDays(today, -i), l = habitLog(state, h.id, dayKey(t));
      out.push({ t, s: l ? (l.tiny ? 'tiny' : 'done') : t < habitStart(h) ? 'pre' : habitExpected(h, t) && t < today ? 'miss' : 'off' });
    }
    return out;
  }

  /* ---------- Habit heatmap (GitHub / LeetCode style) ---------- */
  /** Daily and weekday habits are "expected" on their scheduled days while active; weekly and one-time habits never are (only completions count). */
  function habitExpected(h, t) {
    if (h.deleted || h.status !== 'active' || startOfDay(t) < habitStart(h)) return false;
    if (h.type === 'weekdays') return (h.days || []).includes(new Date(t).getDay());
    return !h.type || h.type === 'daily';
  }
  /** One day for a set of habits: how many were done, and out of how many that counted (expected or done). */
  function habitDay(state, habits, t) {
    const k = dayKey(t), ids = []; let of = 0;
    for (const h of habits) { const l = habitLog(state, h.id, k); if (l) ids.push(h.id); if (l || habitExpected(h, t)) of++; }
    return { k, t, done: ids.length, ids, of };
  }
  /** 0 = nothing done; 1–4 = share of that day's habits done (4 = all of them). */
  function heatLevel(done, of) {
    if (!done) return 0; const r = of ? done / of : 1;
    return r >= 1 ? 4 : r >= 0.6 ? 3 : r >= 0.3 ? 2 : 1;
  }
  /** Columns of weeks (oldest first), each 7 days starting on weekStartsOn, ending with the current week. */
  function habitHeatmap(state, habits, nowT, weeks, weekStartsOn) {
    const today = startOfDay(nowT || Date.now()), start = addDays(startOfWeek(today, weekStartsOn), -7 * ((weeks || 53) - 1)), cols = [];
    for (let w = 0; w < (weeks || 53); w++) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const t = addDays(start, w * 7 + d);
        if (t > today) { col.push({ k: dayKey(t), t, future: true, done: 0, of: 0, ids: [], level: 0 }); continue; }
        const x = habitDay(state, habits, t); x.level = heatLevel(x.done, x.of); col.push(x);
      }
      cols.push(col);
    }
    return cols;
  }
  /**
   * Streaks over a set of habits. A day with ≥1 completion extends the streak; a day breaks it only
   * when something was expected and nothing was done. Days with nothing expected (rest days of a
   * weekday habit, weekly habits) are neutral, and an unfinished today never breaks it.
   */
  function habitStreaks(state, habits, nowT) {
    const today = startOfDay(nowT || Date.now()), logs = habits.flatMap(h => habitLogs(state, h.id));
    const yearFrom = dayKey(addDays(today, -364));
    const out = { current: 0, max: 0, activeDays: 0, total: logs.length, yearTotal: logs.filter(l => l.date >= yearFrom && l.date <= dayKey(today)).length };
    if (!habits.length) return out;
    let first = Math.min(...habits.map(habitStart)); for (const l of logs) first = Math.min(first, startOfDay(fromDayKey(l.date)));
    let run = 0;
    for (let t = first; t <= today; t = addDays(t, 1)) {
      const x = habitDay(state, habits, t);
      if (x.done) { run++; out.activeDays++; if (run > out.max) out.max = run; }
      else if (x.of && t < today) run = 0;
    }
    out.current = run;
    return out;
  }

  const api = {
    DAY, COLLECTIONS, PALETTE, TOPIC_STATUSES, uid, emptyState, normalize, mergeState, mergeMap,
    startOfDay, addDays, startOfWeek, startOfMonth, overlap, daysUntil,
    defaultCategories, categoryList, eventCategory, agenda, scheduledMs, STUDY_COLOR,
    eventKey, parseGEvent, reconcileCalendar, containsWord, matchSubject, isStudyEvent, subjectIdForEvent,
    guessSubjectName, autoCreateSubjects, calendarSynced, liveSubjects,
    studyBlocks, nonStudyEvents, manualTasks, liveSessions, weekTasks, actualMs, plannedMs, efficiency, bySubject,
    upcomingExams, examProgress, sessionsCsv, taskProgress, todayTasks,
    sessionKind, taskCategory, sessionCategory, taskMs, taskTimeById, tasksDoneIn, dayStats, weekStats, monthStats, activeDaySet, ENERGY, STAGE_E, MOON_E, milestones,
    habitStartDay: habitStart, dayKey, fromDayKey, POINTS, STAGES, MOONS, liveHabits, habitLog, habitLogs, habitScheduledOn, weekCount, habitConsistency, levelUpReady, growth,
    habitExpected, habitDay, heatLevel, habitHeatmap, habitStreaks, liveGoals, goalIdsOf, goalHabits, goalProgress, habitRecent,
    liveRules, QUIT_STEPS, URGE_CAMPS, urgeClimb, liveQuits, quitStats, quitReset, quitUrge, quitStart,
    liveInbox, inboxReviewDue, AUTO_K, SRBAI, MAX_FORMING, estAutomaticity, habitPhase, autoCheckDue, srbaiScore, newHabitReadiness
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
