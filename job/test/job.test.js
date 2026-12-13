const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { parseEventList, parseParticipation } = require('../parse');
const L = require('../logic');
const T = require('../timeutil');
const F = require('./fixtures');

const doc = (html) => new JSDOM(`<body>${html}</body>`).window.document;

test('Terminliste: nur Trainings, Datum, Zeiten, Zusagen', () => {
  const list = parseEventList(doc(F.eventList));
  assert.equal(list.length, 2);
  assert.deepEqual(
    { id: list[0].id, dm: list[0].dayMonth, s: list[0].start, e: list[0].end, z: list[0].zugesagt, m: list[0].max },
    { id: '79849565', dm: '01.12', s: '22:30', e: '23:30', z: 18, m: 22 },
  );
  assert.equal(list[1].id, '79849567');
  assert.equal(list[1].zugesagt, 19);
});

test('Teilnehmerliste: Mitglieder, Gäste, Torhüter', () => {
  const p = parseParticipation(doc(F.modal({
    members: ['A Eins', 'B Zwei', 'C Drei'], guests: ['Platzhalter Goalie #2', 'Max Muster (A&F)'], goalies: 1,
  })));
  assert.ok(p.ok);
  assert.equal(p.members.length, 3);
  assert.equal(p.guests.length, 2);
  assert.equal(p.guests[1].name, 'Max Muster (A&F)');
  assert.equal(p.guests[1].guestId, '5001');
  assert.equal(p.goalies, 1);
  assert.equal(p.zugesagt, 5);
  assert.equal(p.max, 22);
  assert.ok(p.canAddGuest);
});

test('Belegung: Torhüter und Platzhalter zählen nicht als Feldspieler', () => {
  const part = {
    members: Array.from({ length: 17 }, (_, i) => ({ name: `M${i}` })),
    goalies: 2,
    guests: [{ name: 'Platzhalter Goalie #2' }, { name: 'Max Muster (A&F)' }],
  };
  const o = L.occupancy(part, 20);
  assert.equal(o.fieldMembers, 15);
  assert.equal(o.guests, 1);
  assert.equal(o.placeholders, 1);
  assert.equal(o.used, 16);
  assert.equal(o.free, 4);
  assert.equal(o.cappedBySp, false);
  assert.equal(L.occupancy({ ...part, members: part.members.concat(Array(10).fill({})) }, 20).free, 0);
  // Höchstzahl in SpielerPlus begrenzt zusätzlich
  assert.equal(L.occupancy({ ...part, max: 20 }, 20).free, 1);
});

test('Name mit Kürzel, max. 50 Zeichen, Vergleich unabhängig von Leerzeichen', () => {
  assert.equal(L.spName('Max  Muster', '(A&F)'), 'Max Muster (A&F)');
  const long = L.spName('X'.repeat(80), '(A&F)');
  assert.equal(long.length, 50);
  assert.ok(long.endsWith(' (A&F)'));
  const part = { guests: [{ guestId: '1', name: 'Max Muster  (A&F)' }] };
  assert.equal(L.findGuest(part, 'max muster (a&f)').guestId, '1');
});

test('Warteliste in Anmeldereihenfolge', () => {
  const q = L.waitingInOrder([
    { uid: 'c', status: 'waiting', createdAt: new Date('2026-11-29T10:00:00Z') },
    { uid: 'a', status: 'in', createdAt: new Date('2026-11-28T10:00:00Z') },
    { uid: 'b', status: 'waiting', createdAt: new Date('2026-11-28T11:00:00Z') },
  ]);
  assert.deepEqual(q.map((r) => r.uid), ['b', 'c']);
});

test('Nachrück-Zeitpunkt: Sonntag 22:00 vor Dienstag 22:30', () => {
  const start = T.naive(2026, 12, 1, 22, 30); // Di 01.12.2026
  const fill = T.lastWeekdayTimeBefore(start, 0, '22:00');
  assert.equal(T.fmtNaive(fill), 'So, 29.11. 22:00 Uhr');
  const close = T.lastWeekdayTimeBefore(start, 0, '20:00');
  assert.equal(T.fmtNaive(close), 'So, 29.11. 20:00 Uhr');
  // Gleicher Wochentag, Uhrzeit vor Beginn -> selber Tag
  assert.equal(T.fmtNaive(T.lastWeekdayTimeBefore(start, 2, '12:00')), 'Di, 01.12. 12:00 Uhr');
  // Gleicher Wochentag, Uhrzeit nach Beginn -> Vorwoche
  assert.equal(T.fmtNaive(T.lastWeekdayTimeBefore(start, 2, '23:00')), 'Di, 24.11. 23:00 Uhr');
});

test('Jahreswechsel beim Datum ohne Jahr', () => {
  const now = T.naive(2026, 12, 20, 12, 0);
  assert.deepEqual(T.inferDate('05.01', now), { y: 2027, mo: 1, d: 5 });
  assert.deepEqual(T.inferDate('22.12', now), { y: 2026, mo: 12, d: 22 });
});

test('Berliner Zeit -> UTC (Winter- und Sommerzeit)', () => {
  assert.equal(T.berlinToUtc(2026, 12, 1, 22, 30).toISOString(), '2026-12-01T21:30:00.000Z');
  assert.equal(T.berlinToUtc(2026, 7, 1, 22, 30).toISOString(), '2026-07-01T20:30:00.000Z');
});

// Optional: echte, lokal gespeicherte SpielerPlus-Teilnehmerliste (nicht im Repo)
const real = path.join(__dirname, '../../../testdata/modal.html');
test('Echte Teilnehmerliste (lokal)', { skip: !fs.existsSync(real) }, () => {
  const p = parseParticipation(doc(fs.readFileSync(real, 'utf8')));
  assert.ok(p.ok);
  assert.equal(p.zugesagt, 18);
  assert.equal(p.max, 22);
  assert.equal(p.members.length + p.guests.length, 18);
  assert.equal(p.guests.length, 1);
  assert.ok(L.isPlaceholder(p.guests[0].name));
  assert.equal(p.goalies, 2);
  const o = L.occupancy(p, 20);
  // 15 Feldspieler, aber SpielerPlus erlaubt nur noch 22-18 = 4
  assert.equal(o.fieldMembers, 15);
  assert.equal(o.free, 4);
  assert.ok(o.cappedBySp);
});

// --- Kalender-Abo (ICS) ---
const ICS = require('../ics');
const M = require('../manual');
const ICS_SAMPLE = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:training.111', 'SUMMARY:Albatrosse - Training',
  'DTSTART;TZID=Europe/Berlin:20270105T223000', 'DTEND;TZID=Europe/Berlin:20270105T233000',
  'LOCATION:Jakob-Koch-Straße 1\\, 4146', ' 6 Neuss', 'STATUS:CONFIRMED', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:training.110', 'SUMMARY:Albatrosse - Training',
  'DTSTART;TZID=Europe/Berlin:20261229T223000', 'DTEND;TZID=Europe/Berlin:20261229T233000', 'STATUS:CONFIRMED', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:training.109', 'SUMMARY:Abgesagt',
  'DTSTART;TZID=Europe/Berlin:20261222T223000', 'STATUS:CANCELLED', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:game.5', 'SUMMARY:Spiel', 'DTSTART;TZID=Europe/Berlin:20261220T200000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:event.7', 'SUMMARY:Zusatzzeit', 'DTSTART;TZID=Europe/Berlin:20261221T221500', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:training.100', 'SUMMARY:Vergangen', 'DTSTART;TZID=Europe/Berlin:20261201T223000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:training.112', 'SUMMARY:UTC', 'DTSTART:20270112T213000Z', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('ICS: nur kommende, nicht abgesagte SpielerPlus-Trainings in Reihenfolge', () => {
  const nowN = Date.UTC(2026, 11, 13, 19, 0);
  const T2 = require('../timeutil');
  const items = ICS.trainingsFromIcs(ICS_SAMPLE, nowN, (ms) => T2.nowNaive(new Date(ms)));
  assert.deepEqual(items.map((t) => t.spId), ['7', '110', '111', '112']); // Spiel und Abgesagtes fehlen
  assert.deepEqual(items.map((t) => t.kind), ['extra', 'training', 'training', 'training']);
  assert.equal(items[2].start, '22:30');
  assert.equal(items[2].end, '23:30');
  assert.equal(items[2].location, 'Jakob-Koch-Straße 1, 41466 Neuss');
  assert.equal(items[3].start, '22:30'); // 21:30 UTC = 22:30 Winterzeit
  const list = M.fromIcsList(items, 3);
  assert.deepEqual(list.map((t) => t.id), ['x7', 'm20261229', 'm20270105']);
  assert.equal(M.parseFillAt('2026-12-21T18:00'), Date.UTC(2026, 11, 21, 18, 0));
  assert.equal(M.parseFillAt('quatsch'), null);
});
