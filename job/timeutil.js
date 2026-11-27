// Zeit-Hilfsfunktionen. Alles, was SpielerPlus anzeigt, ist deutsche Ortszeit
// (Europe/Berlin). Intern rechnen wir mit "naiven" Zeitstempeln: Date.UTC() mit
// den Berliner Ortszeit-Feldern. So spielen Sommer-/Winterzeit beim Vergleichen
// keine Rolle. Echte UTC-Zeitpunkte (für Firestore) erzeugt berlinToUtc().

const TZ = 'Europe/Berlin';
const DAY = 24 * 60 * 60 * 1000;
const WOCHENTAGE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** Berliner Ortszeit-Felder eines echten Zeitpunkts. */
function berlinParts(date = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}

/** Naiver Zeitstempel (ms) aus Ortszeit-Feldern. */
function naive(y, mo, d, h = 0, mi = 0) {
  return Date.UTC(y, mo - 1, d, h, mi);
}

/** Jetzt als naiver Berliner Zeitstempel. */
function nowNaive(date = new Date()) {
  const p = berlinParts(date);
  return naive(p.y, p.mo, p.d, p.h, p.mi);
}

/** Berliner Ortszeit -> echtes Date (UTC). */
function berlinToUtc(y, mo, d, h, mi) {
  const guess = naive(y, mo, d, h, mi);
  // Versatz Berlin<->UTC an diesem Zeitpunkt bestimmen (1 oder 2 Stunden)
  let utc = guess;
  for (let i = 0; i < 2; i++) {
    const p = berlinParts(new Date(utc));
    const shown = naive(p.y, p.mo, p.d, p.h, p.mi);
    utc += guess - shown;
  }
  return new Date(utc);
}

function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  return { h: +m[1], mi: +m[2] };
}

/**
 * Jahr zu "TT.MM" ergänzen: Termine liegen in der Zukunft, also das Jahr
 * wählen, bei dem das Datum nicht mehr als ~2 Monate in der Vergangenheit liegt.
 */
function inferDate(dayMonth, nowN) {
  const m = /(\d{1,2})\.(\d{1,2})/.exec(dayMonth || '');
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  const y0 = new Date(nowN).getUTCFullYear();
  for (const y of [y0 - 1, y0, y0 + 1]) {
    const t = naive(y, mo, d);
    if (t >= nowN - 60 * DAY) return { y, mo, d };
  }
  return { y: y0 + 1, mo, d };
}

/**
 * Letzter Zeitpunkt "Wochentag + Uhrzeit" strikt vor dem Trainingsbeginn.
 * dow: 0 = Sonntag ... 6 = Samstag (wie Date.getDay()).
 */
function lastWeekdayTimeBefore(trainingNaive, dow, hhmm) {
  const t = parseHHMM(hhmm) || { h: 22, mi: 0 };
  const start = new Date(trainingNaive);
  for (let back = 0; back <= 7; back++) {
    const day = new Date(trainingNaive - back * DAY);
    if (day.getUTCDay() !== dow) continue;
    const cand = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), t.h, t.mi);
    if (cand < start.getTime()) return cand;
  }
  // Wochentag = Trainingstag, Uhrzeit nach Beginn -> eine Woche vorher
  const day = new Date(trainingNaive - 7 * DAY);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), t.h, t.mi);
}

function fmtNaive(n) {
  const x = new Date(n);
  const dd = String(x.getUTCDate()).padStart(2, '0');
  const mm = String(x.getUTCMonth() + 1).padStart(2, '0');
  const hh = String(x.getUTCHours()).padStart(2, '0');
  const mi = String(x.getUTCMinutes()).padStart(2, '0');
  return `${WOCHENTAGE[x.getUTCDay()]}, ${dd}.${mm}. ${hh}:${mi} Uhr`;
}

function isoDate(n) {
  return new Date(n).toISOString().slice(0, 10);
}

module.exports = {
  DAY, WOCHENTAGE, berlinParts, naive, nowNaive, berlinToUtc, parseHHMM,
  inferDate, lastWeekdayTimeBefore, fmtNaive, isoDate,
};
