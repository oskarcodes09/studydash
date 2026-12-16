const test = require('node:test');
const assert = require('node:assert');
const C = require('../core.js');

const CAL = 'primary';
function gev(id, summary, start, end, extra) {
  return Object.assign({ id, summary, start: { dateTime: start }, end: { dateTime: end }, status: 'confirmed' }, extra || {});
}
function base() {
  const s = C.emptyState();
  s.settings.calendars[CAL] = { name: 'Me', sync: true, allStudy: false };
  return s;
}
const W0 = Date.parse('2026-11-30T00:00:00'), W1 = Date.parse('2027-01-30T00:00:00');

test('starts empty', () => {
  const s = C.emptyState();
  for (const c of C.COLLECTIONS) assert.deepStrictEqual(s[c], {});
});

test('import: no duplicates on repeated sync', () => {
  const s = base();
  const items = [gev('a1', 'Study Mathematics', '2026-12-07T16:00:00', '2026-12-07T18:00:00')];
  assert.strictEqual(C.reconcileCalendar(s, CAL, items, W0, W1, 1).added, 1);
  const r2 = C.reconcileCalendar(s, CAL, items, W0, W1, 2);
  assert.deepStrictEqual(r2, { added: 0, updated: 0, removed: 0 });
  assert.strictEqual(Object.keys(s.calEvents).length, 1);
  assert.strictEqual(C.studyBlocks(s).length, 1);
  assert.strictEqual(s.calEvents['primary|a1'].updatedAt, 1, 'unchanged event must not churn updatedAt');
});

test('import: changed event updates in place; completion survives', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [gev('a1', 'Study Physics', '2026-12-07T19:00:00', '2026-12-07T20:30:00')], W0, W1, 1);
  s.eventMeta['primary|a1'] = { completed: true, completedAt: 5, updatedAt: 5 };
  const r = C.reconcileCalendar(s, CAL, [gev('a1', 'Study Physics', '2026-12-07T19:00:00', '2026-12-07T21:00:00')], W0, W1, 6);
  assert.strictEqual(r.updated, 1);
  const b = C.studyBlocks(s)[0];
  assert.strictEqual(b.plannedMs, 2 * 3600000);
  assert.strictEqual(b.completed, true);
});

test('deleted event: incomplete hidden, completed kept as history', () => {
  const s = base();
  const a = gev('a', 'Study Maths', '2026-12-07T16:00:00', '2026-12-07T18:00:00');
  const b = gev('b', 'Study Physics', '2026-12-08T16:00:00', '2026-12-08T18:00:00');
  C.reconcileCalendar(s, CAL, [a, b], W0, W1, 1);
  s.eventMeta['primary|a'] = { completed: true, completedAt: 2, updatedAt: 2 };
  const r = C.reconcileCalendar(s, CAL, [], W0, W1, 3); // both gone from Google
  assert.strictEqual(r.removed, 2);
  assert.strictEqual(Object.keys(s.calEvents).length, 2, 'records never hard-deleted');
  const blocks = C.studyBlocks(s);
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].key, 'primary|a');
  assert.strictEqual(blocks[0].removed, true);
});

test('event outside sync window is not marked removed', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [gev('old', 'Study', '2026-01-05T10:00:00', '2026-01-05T11:00:00')], 0, W1, 1);
  C.reconcileCalendar(s, CAL, [], W0, W1, 2);
  assert.strictEqual(s.calEvents['primary|old'].status, 'active');
});

test('cancelled status marks removed; reappearing event restores', () => {
  const s = base();
  const e = gev('x', 'Study', '2026-12-07T10:00:00', '2026-12-07T11:00:00');
  C.reconcileCalendar(s, CAL, [e], W0, W1, 1);
  C.reconcileCalendar(s, CAL, [{ id: 'x', status: 'cancelled' }], W0, W1, 2);
  assert.strictEqual(s.calEvents['primary|x'].status, 'removed');
  C.reconcileCalendar(s, CAL, [e], W0, W1, 3);
  assert.strictEqual(s.calEvents['primary|x'].status, 'active');
});

test('detection: keywords, subjects, overrides, calendar-wide, word boundaries', () => {
  const s = base();
  s.subjects.m = { id: 'm', name: 'Mathematics', aliases: 'Wiskunde, Math', color: '#fff', updatedAt: 1 };
  C.reconcileCalendar(s, CAL, [
    gev('1', 'Wiskunde', '2026-12-07T16:00:00', '2026-12-07T18:00:00'),
    gev('2', 'Dentist', '2026-12-07T09:00:00', '2026-12-07T10:00:00'),
    gev('3', 'Studiekeuze open dag', '2026-12-07T11:00:00', '2026-12-07T12:00:00'),
    gev('4', 'Leren: Physics', '2026-12-07T19:00:00', '2026-12-07T20:30:00'),
  ], W0, W1, 1);
  const ev = k => s.calEvents['primary|' + k];
  assert.strictEqual(C.isStudyEvent(s, ev('1')), true);
  assert.strictEqual(C.subjectIdForEvent(s, ev('1')), 'm');
  assert.strictEqual(C.isStudyEvent(s, ev('2')), false);
  assert.strictEqual(C.isStudyEvent(s, ev('3')), false, '"studie" must not match inside "Studiekeuze"');
  assert.strictEqual(C.isStudyEvent(s, ev('4')), true);
  s.eventMeta['primary|2'] = { studyOverride: 'study', updatedAt: 2 };
  assert.strictEqual(C.isStudyEvent(s, ev('2')), true);
  s.eventMeta['primary|1'] = { studyOverride: 'notstudy', updatedAt: 2 };
  assert.strictEqual(C.isStudyEvent(s, ev('1')), false);
  s.settings.calendars[CAL].allStudy = true;
  assert.strictEqual(C.isStudyEvent(s, ev('3')), true);
});

test('unselected calendar is hidden but kept', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [gev('1', 'Study', '2026-12-07T16:00:00', '2026-12-07T18:00:00')], W0, W1, 1);
  s.settings.calendars[CAL].sync = false;
  assert.strictEqual(C.studyBlocks(s).length, 0);
  assert.strictEqual(Object.keys(s.calEvents).length, 1);
});

test('guess subject name and auto-create (deduped)', () => {
  assert.strictEqual(C.guessSubjectName('Study: Mathematics', ['study']), 'Mathematics');
  assert.strictEqual(C.guessSubjectName('Leren – Physics', ['leren']), 'Physics');
  assert.strictEqual(C.guessSubjectName('Study', ['study']), '');
  const s = base();
  s.settings.autoCreateSubjects = true;
  C.reconcileCalendar(s, CAL, [
    gev('1', 'Study: Mathematics', '2026-12-07T16:00:00', '2026-12-07T18:00:00'),
    gev('2', 'Study - mathematics', '2026-12-08T16:00:00', '2026-12-08T18:00:00'),
  ], W0, W1, 1);
  assert.strictEqual(C.autoCreateSubjects(s, 1), 1);
  assert.strictEqual(C.studyBlocks(s).every(b => b.subjectId), true);
});

test('planned vs actual never double counted', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [gev('1', 'Study', '2026-12-07T16:00:00', '2026-12-07T18:00:00')], W0, W1, 1);
  s.eventMeta['primary|1'] = { completed: true, completedAt: 9, updatedAt: 9 };
  s.sessions.s1 = { id: 's1', start: Date.parse('2026-12-07T16:00:00'), end: Date.parse('2026-12-07T17:30:00'), taskRef: 'cal:primary|1', updatedAt: 9 };
  const ws = C.startOfWeek(Date.parse('2026-12-07T12:00:00'), 1);
  const e = C.efficiency(s, ws, C.addDays(ws, 7), Date.parse('2026-12-10T00:00:00'));
  assert.strictEqual(e.planned, 2 * 3600000);
  assert.strictEqual(e.actual, 1.5 * 3600000);
  assert.strictEqual(e.completed, 1);
  assert.strictEqual(e.missed, 0);
});

test('missed = past and not completed', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [gev('1', 'Study', '2026-12-07T16:00:00', '2026-12-07T18:00:00')], W0, W1, 1);
  const ws = C.startOfWeek(Date.parse('2026-12-07T12:00:00'), 1);
  assert.strictEqual(C.efficiency(s, ws, C.addDays(ws, 7), Date.parse('2026-12-09T00:00:00')).missed, 1);
});

test('merge: per-record LWW, tombstones, settings, convergence', () => {
  const a = C.emptyState(), b = C.emptyState();
  a.tasks.t1 = { id: 't1', title: 'A', updatedAt: 10 };
  b.tasks.t1 = { id: 't1', title: 'B', updatedAt: 20 };
  a.tasks.t2 = { id: 't2', title: 'only A', updatedAt: 5 };
  b.sessions.s1 = { id: 's1', start: 1, end: 2, updatedAt: 3 };
  a.sessions.s1 = { id: 's1', start: 1, end: 2, deleted: true, updatedAt: 4 };
  b.settings.weeklyTargetHours = 20; b.settings.updatedAt = 7;
  const ab = C.mergeState(a, b), ba = C.mergeState(b, a);
  assert.strictEqual(ab.tasks.t1.title, 'B');
  assert.strictEqual(ab.tasks.t2.title, 'only A');
  assert.strictEqual(ab.sessions.s1.deleted, true);
  assert.strictEqual(ab.settings.weeklyTargetHours, 20);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ab)), JSON.parse(JSON.stringify(ba)), 'merge is commutative');
});

test('merge: override on device A survives calendar sync on device B', () => {
  const a = base(), b = base();
  const items = [gev('1', 'Dentist', '2026-12-07T09:00:00', '2026-12-07T10:00:00')];
  C.reconcileCalendar(a, CAL, items, W0, W1, 1);
  a.eventMeta['primary|1'] = { studyOverride: 'study', updatedAt: 2 };
  C.reconcileCalendar(b, CAL, [Object.assign({}, items[0], { summary: 'Dentist!' })], W0, W1, 3);
  const m = C.mergeState(a, b);
  assert.strictEqual(m.calEvents['primary|1'].summary, 'Dentist!');
  assert.strictEqual(C.isStudyEvent(m, m.calEvents['primary|1']), true);
});

test('week tasks + completion percentage', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [
    gev('1', 'Study', '2026-12-07T16:00:00', '2026-12-07T18:00:00'),
    gev('2', 'Study', '2026-12-08T16:00:00', '2026-12-08T18:00:00'),
  ], W0, W1, 1);
  s.eventMeta['primary|1'] = { completed: true, completedAt: 1, updatedAt: 1 };
  s.tasks.t = { id: 't', title: 'Essay', type: 'assignment', due: Date.parse('2026-12-09T12:00:00'), updatedAt: 1 };
  const ws = C.startOfWeek(Date.parse('2026-12-07T12:00:00'), 1);
  const w = C.weekTasks(s, ws, Date.parse('2026-12-08T00:00:00'));
  assert.strictEqual(w.total, 3);
  assert.strictEqual(w.done, 1);
  assert.strictEqual(w.pct, 33);
});

test('exam progress', () => {
  assert.strictEqual(C.examProgress({ topics: [], progress: 40 }).pct, 40);
  const p = C.examProgress({ topics: [{ status: 'revised' }, { status: 'in_progress' }, { status: 'needs_revision' }, { status: 'revised' }] });
  assert.strictEqual(p.pct, 50);
  assert.strictEqual(p.counts.needs_revision, 1);
});

test('all-day events are not auto-detected', () => {
  const s = base();
  C.reconcileCalendar(s, CAL, [{ id: 'd', summary: 'Study week', start: { date: '2026-12-07' }, end: { date: '2026-12-08' } }], W0, W1, 1);
  assert.strictEqual(C.studyBlocks(s).length, 0);
});

test('categories: study / school / work / life / private / all-day / overrides / longest keyword', () => {
  const s = base();
  s.subjects.m = { id: 'm', name: 'Mathematics', aliases: '', color: '#fff', updatedAt: 1 };
  C.reconcileCalendar(s, CAL, [
    gev('a', 'Study physics', '2026-12-07T10:00:00', '2026-12-07T12:00:00'),
    gev('b', 'Werk', '2026-12-07T13:00:00', '2026-12-07T18:00:00'),
    gev('c', 'Driving lesson', '2026-12-07T19:00:00', '2026-12-07T20:00:00'),
    gev('d', 'Mathematics', '2026-12-08T10:00:00', '2026-12-08T11:00:00'),
    { id: 'e', summary: 'Birthday', start: { date: '2026-12-09' }, end: { date: '2026-12-10' } },
    gev('f', 'School', '2026-12-08T08:30:00', '2026-12-08T15:00:00'),
    gev('g', 'Sleep', '2026-12-08T23:00:00', '2026-12-09T07:00:00'),
    gev('h', 'Self-study German', '2026-12-09T19:00:00', '2026-12-09T20:00:00'),
    gev('i', 'Dentist', '2026-12-10T09:00:00', '2026-12-10T10:00:00'),
  ], W0, W1, 1);
  const cat = k => C.eventCategory(s, s.calEvents['primary|' + k]);
  assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(cat),
    ['study', 'work', 'life', 'study', 'allday', 'school', 'life', 'private', 'life']);
  const ws = Date.parse('2026-12-07T00:00:00'), we = Date.parse('2026-12-14T00:00:00');
  assert.strictEqual(C.scheduledMs(s, ws, we, 'work'), 5 * 3600000);
  assert.strictEqual(C.scheduledMs(s, ws, we, 'school'), 6.5 * 3600000);
  s.eventMeta['primary|c'] = { category: 'work', updatedAt: 2 };
  assert.strictEqual(cat('c'), 'work');
  s.eventMeta['primary|c'] = { category: 'personal', updatedAt: 2 };   // legacy id -> fallback
  assert.strictEqual(cat('c'), 'life');
  s.eventMeta['primary|a'] = { category: 'ignore', updatedAt: 2 };
  assert.strictEqual(C.agenda(s, ws, we).some(e => e.key === 'primary|a'), false);
  s.settings.calendars[CAL].category = 'work';
  assert.strictEqual(cat('d'), 'work');
  // custom category
  s.settings.calendars[CAL].category = 'auto';
  s.settings.categories = s.settings.categories.concat({ id: 'driving', label: 'Driving', color: '#fff', keywords: ['driving lesson'] });
  delete s.eventMeta['primary|c'];
  assert.strictEqual(cat('c'), 'driving');
  // migration keeps old work keywords
  const n = C.normalize({ settings: { workKeywords: ['trefcenter'] } });
  assert.deepStrictEqual(n.settings.categories.find(c => c.id === 'work').keywords, ['trefcenter']);
});

const D0 = Date.parse('2026-12-07T09:00:00'); // Monday
function hab(id, extra) { return Object.assign({ id, name: id, type: 'daily', status: 'active', category: 'life', createdAt: Date.parse('2026-11-01T08:00:00'), updatedAt: 1 }, extra || {}); }
function logOn(s, hid, t, tiny) { const k = C.dayKey(t); s.habitLogs[hid + '|' + k] = { key: hid + '|' + k, habitId: hid, date: k, tiny: !!tiny, updatedAt: 1 }; }

test('habits: scheduling for daily / weekdays / weekly / once / paused', () => {
  const s = C.emptyState();
  s.habits.d = hab('d'); s.habits.w = hab('w', { type: 'weekdays', days: [1, 3, 5] });
  s.habits.k = hab('k', { type: 'weekly', perWeek: 2 }); s.habits.o = hab('o', { type: 'once' }); s.habits.p = hab('p', { status: 'paused' });
  assert.strictEqual(C.habitScheduledOn(s, s.habits.d, D0, 1), true);
  assert.strictEqual(C.habitScheduledOn(s, s.habits.w, D0, 1), true);                 // Monday
  assert.strictEqual(C.habitScheduledOn(s, s.habits.w, C.addDays(D0, 1), 1), false);  // Tuesday
  assert.strictEqual(C.habitScheduledOn(s, s.habits.p, D0, 1), false);
  logOn(s, 'k', D0); logOn(s, 'k', C.addDays(D0, 1));
  assert.strictEqual(C.habitScheduledOn(s, s.habits.k, C.addDays(D0, 2), 1), false, 'weekly target met -> not due');
  assert.strictEqual(C.habitScheduledOn(s, s.habits.o, D0, 1), true);
  logOn(s, 'o', C.addDays(D0, -3));
  assert.strictEqual(C.habitScheduledOn(s, s.habits.o, D0, 1), false, 'one-time habit done');
});

test('habits: consistency ignores unfinished today and never goes negative', () => {
  const s = C.emptyState();
  s.habits.d = hab('d', { createdAt: C.addDays(D0, -6) });   // 7 days incl. today
  for (let i = 6; i >= 1; i -= 2) logOn(s, 'd', C.addDays(D0, -i)); // days -6,-4,-2 done; -5,-3,-1 missed
  const c = C.habitConsistency(s, s.habits.d, D0, 28, 1);
  assert.deepStrictEqual([c.done, c.of], [3, 6], 'today not yet done is not counted');
  logOn(s, 'd', D0);
  assert.deepStrictEqual([C.habitConsistency(s, s.habits.d, D0, 28, 1).done, C.habitConsistency(s, s.habits.d, D0, 28, 1).of], [4, 7]);
  // weekly: 2 per week target
  s.habits.k = hab('k', { type: 'weekly', perWeek: 2, createdAt: Date.parse('2026-11-23T08:00:00') }); // two full weeks + current
  logOn(s, 'k', Date.parse('2026-11-24T10:00:00')); logOn(s, 'k', Date.parse('2026-11-25T10:00:00')); logOn(s, 'k', Date.parse('2026-11-26T10:00:00')); // 3 (capped to 2)
  logOn(s, 'k', Date.parse('2026-12-01T10:00:00'));                                                                                                // 1 of 2
  const k = C.habitConsistency(s, s.habits.k, D0, 28, 1);
  assert.deepStrictEqual([k.done, k.of], [3, 4], 'current week with 0 done adds nothing');
});

test('progression: energy from habits, tasks and tracked minutes; caps; nothing from plans', () => {
  const s = C.emptyState();
  s.habits.a = hab('a', { category: 'study' }); s.habits.b = hab('b', { category: 'life' });
  for (let i = 0; i < 12; i++) logOn(s, 'a', C.addDays(D0, -i), i % 2 === 0);   // 6 tiny + 6 full
  for (let i = 0; i < 9; i++) logOn(s, 'b', C.addDays(D0, -i));
  let g = C.growth(s, D0);
  assert.strictEqual(g.energy, 6 * 6 + 6 * 10 + 9 * 10);
  assert.strictEqual(g.stage, 'Level 2');
  // tracked study minutes count 1:1, calendar plans do not
  s.sessions.x = { id: 'x', subjectId: null, start: D0 - 3 * 3600e3, end: D0 - 3600e3, updatedAt: 1 };       // 120 min study
  s.tasks.t = { id: 't', title: 'Essay', type: 'assignment', updatedAt: 1, steps: [{ id: 1, title: 'a', done: true }, { id: 2, title: 'b', done: true }] };
  s.sessions.y = { id: 'y', taskRef: 'task:t', kind: 'task', start: D0 - 5 * 3600e3, end: D0 - 4.5 * 3600e3, updatedAt: 1 };   // 30 min task time
  s.tasks.t.completed = true; s.tasks.t.completedAt = D0 - 3600e3;
  g = C.growth(s, D0);
  assert.strictEqual(g.energy, 186 + 120 + 30 + 20 + 10);
  // at most 6 tasks per day count
  for (let i = 0; i < 10; i++) s.tasks['q' + i] = { id: 'q' + i, title: 'q', type: 'other', completed: true, completedAt: D0 + i, updatedAt: 1 };
  assert.strictEqual(C.growth(s, D0).energy - g.energy, 5 * 20, '6 per day incl. the essay');
  // unchecking a task removes its energy (real work only)
  s.tasks.q0.completed = false;
  assert.strictEqual(C.growth(s, D0).energy - g.energy, 5 * 20, 'next task slides into the cap');
  assert.strictEqual(C.milestones(s, D0).find(m => m.id === 'h1').done, true, '150 tracked minutes -> first focused hour');
  assert.strictEqual(C.milestones(s, D0).find(m => m.id === 'h10').done, false);
});

test('habits: level-up suggestion after two consistent weeks', () => {
  const s = C.emptyState();
  s.habits.d = hab('d', { createdAt: C.addDays(D0, -20) });
  for (let i = 1; i <= 14; i++) logOn(s, 'd', C.addDays(D0, -i));
  assert.strictEqual(C.levelUpReady(s, s.habits.d, D0, 1), true);
  s.habits.d.levelSince = C.addDays(D0, -3);
  assert.strictEqual(C.levelUpReady(s, s.habits.d, D0, 1), false, 'just levelled up');
});

test('inbox: review only when items have waited and not reviewed this week', () => {
  const s = C.emptyState();
  const old = C.addDays(D0, -10);
  for (const id of ['a', 'b', 'c']) s.inbox[id] = { id, title: id, status: 'open', createdAt: old, updatedAt: 1 };
  assert.strictEqual(C.inboxReviewDue(s, D0), true);
  s.settings.lastInboxReview = C.addDays(D0, -2);
  assert.strictEqual(C.inboxReviewDue(s, D0), false);
  s.settings.lastInboxReview = 0; s.settings.inboxSnoozeUntil = C.addDays(D0, 1);
  assert.strictEqual(C.inboxReviewDue(s, D0), false);
  s.settings.inboxSnoozeUntil = 0; s.inbox.c.status = 'done';
  assert.strictEqual(C.inboxReviewDue(s, D0), false, 'fewer than 3 open items');
});

test('merge: habits, logs and inbox sync per record', () => {
  const a = C.emptyState(), b = C.emptyState();
  a.habits.h = hab('h', { updatedAt: 5 }); logOn(a, 'h', D0);
  b.inbox.i = { id: 'i', title: 'monitor', status: 'open', createdAt: 1, updatedAt: 2 };
  b.habitLogs['h|' + C.dayKey(D0)] = { key: 'h|' + C.dayKey(D0), habitId: 'h', date: C.dayKey(D0), deleted: true, updatedAt: 9 };
  const m = C.mergeState(a, b);
  assert.ok(m.habits.h && m.inbox.i);
  assert.strictEqual(C.habitLog(m, 'h', C.dayKey(D0)), null, 'later uncheck wins');
});

test('habit formation: estimated automaticity follows repetitions (66-day plateau), missed days do not reset', () => {
  const s = C.emptyState(); s.habits.d = hab('d');
  assert.strictEqual(C.estAutomaticity(s, s.habits.d), 0);
  for (let i = 0; i < 66; i++) logOn(s, 'd', C.addDays(D0, -i * 2));   // 66 reps spread over 132 days
  assert.ok(Math.abs(C.estAutomaticity(s, s.habits.d) - 0.95) < 1e-9);
  assert.strictEqual(C.srbaiScore([5, 4, 4, 3]), 4);
  assert.strictEqual(C.srbaiScore([5, 4]), null);
});

test('habit formation: self-check due after 3 consistent weeks, not before, not twice in 2 weeks', () => {
  const s = C.emptyState();
  s.habits.d = hab('d', { createdAt: C.addDays(D0, -25) });
  for (let i = 1; i <= 21; i++) if (i % 7) logOn(s, 'd', C.addDays(D0, -i));
  assert.strictEqual(C.autoCheckDue(s, s.habits.d, D0, 1), true);
  s.habits.d.autoCheckedAt = C.addDays(D0, -3);
  assert.strictEqual(C.autoCheckDue(s, s.habits.d, D0, 1), false);
  s.habits.n = hab('n', { createdAt: C.addDays(D0, -10) });
  for (let i = 1; i <= 10; i++) logOn(s, 'n', C.addDays(D0, -i));
  assert.strictEqual(C.autoCheckDue(s, s.habits.n, D0, 1), false, 'too new');
  s.habits.d.automaticAt = D0; s.habits.d.autoCheckedAt = 0;
  assert.strictEqual(C.autoCheckDue(s, s.habits.d, D0, 1), false, 'already formed');
});

test('new habit readiness: max two forming, wait while a new one is < 2 weeks old', () => {
  const s = C.emptyState();
  assert.strictEqual(C.newHabitReadiness(s, D0, 1).ready, true, 'no habits -> ready');
  s.habits.a = hab('a', { createdAt: C.addDays(D0, -5) });
  let r = C.newHabitReadiness(s, D0, 1);
  assert.strictEqual(r.ready, false, 'a 5-day-old habit needs attention first');
  assert.ok(r.waitDays >= 9);
  s.habits.a.createdAt = C.addDays(D0, -30);
  for (let i = 1; i <= 28; i++) logOn(s, 'a', C.addDays(D0, -i));
  assert.strictEqual(C.newHabitReadiness(s, D0, 1).ready, true, 'settled habit frees a slot');
  s.habits.b = hab('b', { createdAt: C.addDays(D0, -20) }); s.habits.c = hab('c', { createdAt: C.addDays(D0, -20) });
  logOn(s, 'b', C.addDays(D0, -1)); logOn(s, 'c', C.addDays(D0, -2));
  assert.strictEqual(C.newHabitReadiness(s, D0, 1).ready, false, 'two inconsistent forming habits -> not ready');
  s.habits.b.automaticAt = D0; s.habits.c.automaticAt = D0;
  assert.strictEqual(C.newHabitReadiness(s, D0, 1).ready, true, 'formed habits do not count');
});

test('tasks: step progress and today list', () => {
  const s = C.emptyState(), now = Date.parse('2026-12-08T09:00:00');
  s.tasks.a = { id: 'a', title: 'Problem set', due: Date.parse('2026-12-08T18:00:00'), steps: [{ id: 1, title: 'Q1-4', done: true }, { id: 2, title: 'Q5-8', done: true }, { id: 3, title: 'Q9-12', done: false }], updatedAt: 1 };
  s.tasks.b = { id: 'b', title: 'Old', due: Date.parse('2026-12-06T12:00:00'), updatedAt: 1 };
  s.tasks.c = { id: 'c', title: 'Done today', due: Date.parse('2026-12-08T12:00:00'), completed: true, completedAt: now - 3600e3, updatedAt: 1 };
  s.tasks.d = { id: 'd', title: 'Someday', updatedAt: 1 };
  assert.ok(Math.abs(C.taskProgress(s.tasks.a) - 2 / 3) < 1e-9);
  assert.strictEqual(C.taskProgress(s.tasks.d), null);
  const t = C.todayTasks(s, now);
  assert.deepStrictEqual(t.list.map(x => x.id), ['b', 'a', 'd'], 'overdue first, then due today, then no-deadline');
  assert.deepStrictEqual([t.done, t.total, t.overdue], [1, 3, 1]);
});


test('stats: study vs task time never mixed; categories; school elapsed only; week/month', () => {
  const s = base();
  const day = Date.parse('2026-12-08T00:00:00'), now = Date.parse('2026-12-08T14:00:00');
  s.subjects.m = { id: 'm', name: 'Mathematics', color: '#fff', updatedAt: 1 };
  s.sessions.a = { id: 'a', subjectId: 'm', start: Date.parse('2026-12-08T07:00:00'), end: Date.parse('2026-12-08T08:30:00'), updatedAt: 1 };            // 1.5h study
  s.tasks.w = { id: 'w', title: 'Report', type: 'work', updatedAt: 1 };
  s.tasks.h = { id: 'h', title: 'Homework', type: 'assignment', due: Date.parse('2026-12-08T20:00:00'), updatedAt: 1 };
  s.sessions.b = { id: 'b', taskRef: 'task:w', kind: 'task', start: Date.parse('2026-12-08T12:00:00'), end: Date.parse('2026-12-08T12:45:00'), updatedAt: 1 }; // 45m work task
  s.sessions.c = { id: 'c', taskRef: 'task:h', start: Date.parse('2026-12-08T13:00:00'), end: Date.parse('2026-12-08T13:30:00'), updatedAt: 1 };              // 30m school task (kind inferred)
  s.tasks.w.completed = true; s.tasks.w.completedAt = Date.parse('2026-12-08T12:50:00');
  C.reconcileCalendar(s, CAL, [gev('s1', 'School', '2026-12-08T09:00:00', '2026-12-08T16:00:00')], W0, W1, 1);   // 7h school, 5h elapsed at 14:00
  const d = C.dayStats(s, day, null, now);
  assert.strictEqual(d.study, 1.5 * 3600e3, 'study = study sessions only');
  assert.strictEqual(d.task, 75 * 60e3, 'task time separate');
  assert.strictEqual(d.school, 5 * 3600e3, 'only elapsed school hours');
  assert.strictEqual(d.productive, d.study + d.task + d.school);
  assert.deepStrictEqual([d.done, d.remaining], [1, 1]);
  assert.strictEqual(C.actualMs(s, day, C.addDays(day, 1)), 1.5 * 3600e3, 'analytics study hours unchanged by task sessions');
  const sc = C.dayStats(s, day, 'school', now);
  assert.deepStrictEqual([sc.study, sc.task, sc.school, sc.done, sc.remaining], [0, 30 * 60e3, 5 * 3600e3, 0, 1]);
  const st = C.dayStats(s, day, 'study', now);
  assert.deepStrictEqual([st.study, st.task, st.school], [1.5 * 3600e3, 0, 0]);
  const wk = C.weekStats(s, C.startOfWeek(day, 1), null, now, 1);
  assert.strictEqual(wk.elapsed, 2);
  assert.strictEqual(wk.total.study, 1.5 * 3600e3);
  assert.strictEqual(wk.avgStudy, 0.75 * 3600e3);
  const mo = C.monthStats(s, day, null, now, 1);
  assert.strictEqual(mo.elapsed, 8);
  assert.strictEqual(mo.active, 1);
  assert.strictEqual(mo.weeks.length, 12);
});

/* ---------- habit heatmap + streaks ---------- */
function habitState() {
  const s = C.emptyState();
  const created = Date.parse('2026-11-01T09:00:00');
  s.habits.a = { id: 'a', name: 'Shower', type: 'daily', status: 'active', createdAt: created };
  s.habits.b = { id: 'b', name: 'Gym', type: 'weekdays', days: [1, 3, 5], status: 'active', createdAt: created };
  const log = (hid, k) => { s.habitLogs[hid + '|' + k] = { key: hid + '|' + k, habitId: hid, date: k, at: 1, deleted: false }; };
  return { s, log };
}
test('heatmap: level reflects share of the day\'s habits done', () => {
  const { s, log } = habitState();
  log('a', '2026-12-07'); log('b', '2026-12-07'); // Mon: both expected, both done
  log('a', '2026-12-08');                         // Tue: only a expected, done
  const hs = C.liveHabits(s, { all: true });
  const day = k => C.habitDay(s, hs, Date.parse(k + 'T12:00:00'));
  assert.deepStrictEqual([day('2026-12-07').done, day('2026-12-07').of], [2, 2]);
  assert.deepStrictEqual([day('2026-12-08').done, day('2026-12-08').of], [1, 1]);
  assert.strictEqual(C.heatLevel(2, 2), 4); assert.strictEqual(C.heatLevel(1, 2), 2); assert.strictEqual(C.heatLevel(0, 2), 0);
  const cols = C.habitHeatmap(s, hs, Date.parse('2026-12-09T20:00:00'), 53, 1);
  assert.strictEqual(cols.length, 53); assert.ok(cols.every(c => c.length === 7));
  const last = cols.at(-1); // week of Mon 7 Dec
  assert.strictEqual(last[0].k, '2026-12-07'); assert.strictEqual(last[0].level, 4);
  assert.ok(last[3].future && last[6].future, 'Thu–Sun after Wed 9 Dec are future');
});
test('streaks: rest days are neutral, missed expected days break, today never breaks', () => {
  const { s, log } = habitState();
  const g = { id: 'g', name: 'Gym', type: 'weekdays', days: [1, 3, 5], status: 'active', createdAt: Date.parse('2026-11-30T09:00:00') };
  s.habits = { g };
  ['2026-11-30', '2026-12-02', '2026-12-04', '2026-12-07'].forEach(k => log('g', k)); // Mon Wed Fri Mon
  let r = C.habitStreaks(s, [g], Date.parse('2026-12-09T08:00:00')); // Wed 9 Dec, not done yet
  assert.strictEqual(r.current, 4, 'Tue/Thu/weekend are neutral; unfinished Wednesday does not break');
  assert.strictEqual(r.max, 4); assert.strictEqual(r.activeDays, 4); assert.strictEqual(r.total, 4);
  r = C.habitStreaks(s, [g], Date.parse('2026-12-10T08:00:00')); // Thu: Wed was missed
  assert.strictEqual(r.current, 0); assert.strictEqual(r.max, 4);
  const w = { id: 'w', name: 'Long walk', type: 'weekly', perWeek: 2, status: 'active', createdAt: Date.parse('2026-12-01T09:00:00') };
  s.habits = { w }; log('w', '2026-12-02');
  r = C.habitStreaks(s, [w], Date.parse('2026-12-09T08:00:00'));
  assert.strictEqual(r.current, 1, 'weekly habits are never "expected", so gaps do not break them');
});

test('quit counters: elapsed, goal countdown, reset keeps longest, syncs', () => {
  const s = C.emptyState(), now = Date.parse('2026-12-11T22:00:00');
  s.quits.v = { id: 'v', name: 'Vaping', since: now - 12.5 * 864e5, goalDays: 30, createdAt: 1, updatedAt: 1 };
  let st = C.quitStats(s.quits.v, now);
  assert.strictEqual(st.days, 12);
  assert.strictEqual(Math.round(st.left / 864e5 * 10) / 10, 17.5);
  assert.ok(!st.reached);
  const r = C.quitReset(s.quits.v, now);
  assert.strictEqual(r.since, now);
  assert.strictEqual(r.slips.length, 1);
  assert.strictEqual(C.quitStats(r, now + 864e5).longest, 12.5 * 864e5, 'longest stretch kept after a slip');
  assert.strictEqual(C.quitStats({ since: now - 40 * 864e5, goalDays: 30 }, now).reached, true);
  const b = C.emptyState(); b.quits.v = Object.assign({}, r, { updatedAt: 5 });
  assert.strictEqual(C.mergeState(s, b).quits.v.slips.length, 1);
});


test('quit psychology: slip keeps clean days/savings, urges beaten, milestones, triggers', () => {
  const now = Date.parse('2026-12-12T08:00:00');
  let q = { id: 'v', name: 'Vaping', since: Date.parse('2026-11-12T08:00:00'), startedAt: Date.parse('2026-11-12T08:00:00'), costPerDay: 2, minPerDay: 20, createdAt: 1 };
  let st = C.quitStats(q, now);
  assert.deepStrictEqual([st.totalDays, st.cleanDays, st.clean30, st.days], [30, 30, 30, 30]);
  assert.strictEqual(st.saved, 60);
  assert.strictEqual(st.nextStep, 60);
  q = C.quitUrge(q, 'passed', 6 * 60e3, 'after school', now - 3 * 864e5);
  q = C.quitUrge(q, 'passed', 4 * 60e3, 'After school', now - 2 * 864e5);
  q = C.quitReset(q, Date.parse('2026-12-09T20:00:00'), 'party');
  st = C.quitStats(q, now);
  assert.strictEqual(st.days, 2, 'streak restarted after slip');
  assert.deepStrictEqual([st.cleanDays, st.clean30], [29, 29], 'one slip day removes one clean day, not all');
  assert.strictEqual(st.saved, 58);
  assert.strictEqual(st.urgesBeaten, 2);
  assert.deepStrictEqual(st.triggers[0], ['after school', 2]);
  assert.ok(st.reachedSteps.includes(14), 'longest stretch keeps earlier milestones');
  assert.strictEqual(st.nextStep, 3);
  // legacy numeric slips still work
  const legacy = C.quitStats({ since: now - 864e5, slips: [now - 864e5], createdAt: now - 5 * 864e5 }, now);
  assert.strictEqual(legacy.slips, 1);
});


test('urge mountain climbs per urge and reaches summit', () => {
  assert.deepStrictEqual([C.urgeClimb(0).camp, C.urgeClimb(0).frac, C.urgeClimb(0).next], [0, 0, 1]);
  const c = C.urgeClimb(4); assert.strictEqual(c.camp, 2); assert.strictEqual(c.toNext, 1); assert.ok(Math.abs(c.frac - 2.5 / 9) < 1e-9);
  assert.ok(C.urgeClimb(10).frac > C.urgeClimb(9).frac);
  const s = C.urgeClimb(120); assert.ok(s.summit && s.frac === 1 && s.camp === 9);
});


test('rules: sync with other collections, ordered, deleted hidden', () => {
  const a = C.emptyState(), b = C.emptyState();
  a.rules.r1 = { id: 'r1', text: 'Gym, consistently', order: 1, createdAt: 1, updatedAt: 5 };
  b.rules.r2 = { id: 'r2', text: 'Be a better person', order: 0, createdAt: 2, updatedAt: 5 };
  b.rules.r1 = { id: 'r1', text: 'old', order: 1, createdAt: 1, updatedAt: 2 };
  const m = C.mergeState(a, b);
  assert.deepStrictEqual(C.liveRules(m).map(r => r.text), ['Be a better person', 'Gym, consistently']);
  m.rules.r2 = Object.assign({}, m.rules.r2, { deleted: true, updatedAt: 9 });
  assert.deepStrictEqual(C.liveRules(m).map(r => r.id), ['r1']);
});


test('goals: habits link to one or more goals; progress = mean habit consistency', () => {
  const now = Date.parse('2026-12-16T20:00:00'), st = C.emptyState(), D = C.DAY;
  st.goals.g1 = { id: 'g1', name: 'Strong body', createdAt: 1 };
  st.goals.g2 = { id: 'g2', name: 'Discipline', createdAt: 2 };
  const start = C.dayKey(now - 9 * D);
  st.habits.a = { id: 'a', name: 'Gym', type: 'daily', status: 'active', startDate: start, createdAt: 1, goalIds: ['g1', 'g2'] };
  st.habits.b = { id: 'b', name: 'Stretch', type: 'daily', status: 'active', startDate: start, createdAt: 2, goalIds: ['g1'] };
  st.habits.c = { id: 'c', name: 'Old', type: 'daily', status: 'archived', startDate: start, createdAt: 3, goalIds: ['g1'] };
  // a: done all 10 days (incl. today); b: done 5 of the 9 past days, not today
  for (let i = 0; i < 10; i++) { const k = C.dayKey(now - i * D); st.habitLogs['a|' + k] = { id: 'a|' + k, habitId: 'a', date: k }; }
  for (let i = 1; i <= 5; i++) { const k = C.dayKey(now - i * D); st.habitLogs['b|' + k] = { id: 'b|' + k, habitId: 'b', date: k }; }
  const p = C.goalProgress(st, st.goals.g1, now, 1);
  assert.strictEqual(p.count, 2, 'archived habit not counted');
  assert.ok(Math.abs(p.pct - (1 + 5 / 9) / 2) < 1e-9, 'mean of per-habit consistency');
  assert.deepStrictEqual([p.todayDone, p.todayOf], [1, 2]);
  assert.strictEqual(C.goalProgress(st, st.goals.g2, now, 1).pct, 1);
  assert.deepStrictEqual(C.goalHabits(st, 'g2').map(h => h.id), ['a']);
  st.goals.g2.deleted = true;
  assert.deepStrictEqual(C.goalIdsOf(st, st.habits.a), ['g1'], 'deleted goal hidden');
  assert.deepStrictEqual(C.liveGoals(st).map(g => g.id), ['g1']);
  const r = C.habitRecent(st, st.habits.b, now, 3).map(x => x.s);
  assert.deepStrictEqual(r, ['done', 'done', 'off'], 'today not done yet is neutral');
});
