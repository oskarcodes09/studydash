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

test('habits: growth accumulates, tiny version still counts, unlocks moons and stages', () => {
  const s = C.emptyState();
  s.habits.a = hab('a', { category: 'study' }); s.habits.b = hab('b', { category: 'life' });
  for (let i = 0; i < 12; i++) logOn(s, 'a', C.addDays(D0, -i), i % 2 === 0);
  for (let i = 0; i < 9; i++) logOn(s, 'b', C.addDays(D0, -i));
  const g = C.growth(s);
  assert.strictEqual(g.total, 21);
  assert.strictEqual(g.byCat.study.points, 6 * 6 + 6 * 10);
  assert.strictEqual(g.byCat.study.moons, 1);   // >= 10 completions
  assert.strictEqual(g.byCat.life.moons, 0);
  assert.strictEqual(g.stage, 'Protostar');     // >= 20
  assert.strictEqual(g.next.name, 'Star');
  // unchecking removes only that completion; archiving keeps progress
  s.habitLogs['b|' + C.dayKey(D0)].deleted = true;
  s.habits.b.status = 'archived';
  assert.strictEqual(C.growth(s).total, 20);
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
