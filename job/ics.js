// Trainingstermine aus dem offiziellen SpielerPlus-Kalender-Abo (iCal/ICS).
// Der Link steht im GitHub-Secret SP_ICS_URL (persönlicher Link, nicht ins Repo!).
// Das Abo enthält nur Termine (Datum, Uhrzeit, Ort, SpielerPlus-ID),
// keine Zusagen oder Teilnehmerzahlen.

/** ICS-Text in Ereignisse zerlegen (mit Zeilen-Entfaltung nach RFC 5545). */
function parseIcs(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).split(';')[0].toUpperCase();
    const val = line.slice(i + 1).replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ').replace(/\\\\/g, '\\');
    if (key === 'DTSTART' || key === 'DTEND') cur[key] = { raw: val, utc: /Z$/.test(val) };
    else cur[key] = val;
  }
  return events;
}

/** ICS-Zeit -> "naive" Berliner Zeit (ms wie Date.UTC mit Berliner Wanduhrzeit). */
function icsToNaive(t, utcToNaive) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(t.raw);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  return t.utc ? utcToNaive(ms) : ms; // TZID=Europe/Berlin oder ohne Zone = Wanduhrzeit
}

const hhmm = (n) => { const d = new Date(n); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };

// Sonstige Termine (UID "event.<id>"), die mit reinsollen: Zusatzzeit, Eiszeit, Sondertrainings
const EXTRA_RE = /zusatzzeit|eiszeit|training/i;

/** Art des Termins: 'training' (normales SpielerPlus-Training), 'extra' (Zusatzzeit & Co.) oder null. */
function kindOf(e) {
  if (/^training\.\d+$/.test(e.UID || '')) return 'training';
  if (/^event\.\d+$/.test(e.UID || '') && EXTRA_RE.test(e.SUMMARY || '')) return 'extra';
  return null;
}

/**
 * SpielerPlus-Trainings und Zusatztermine, nicht abgesagt,
 * Beginn nach `nowN`, sortiert. Spiele bleiben außen vor.
 */
function trainingsFromIcs(text, nowN, utcToNaive) {
  return parseIcs(text)
    .filter((e) => kindOf(e) && e.DTSTART && (e.STATUS || '').toUpperCase() !== 'CANCELLED')
    .map((e) => {
      const startN = icsToNaive(e.DTSTART, utcToNaive);
      const endN = e.DTEND ? icsToNaive(e.DTEND, utcToNaive) : null;
      return {
        spId: e.UID.split('.')[1],
        kind: kindOf(e),
        title: e.SUMMARY || 'Training',
        location: e.LOCATION || '',
        startN, endN, start: hhmm(startN), end: endN ? hhmm(endN) : '',
      };
    })
    .filter((t) => t.startN && t.startN > nowN)
    .sort((a, b) => a.startN - b.startN);
}

/** Team-Kennung des Kalenders (X-WR-RELCALID "team.<id>.spielerplus.de") und Name. */
function calendarTeam(text) {
  const t = String(text).replace(/\r\n/g, '\n');
  const id = /^X-WR-RELCALID:team\.(\d+)\./m.exec(t);
  const name = /^X-WR-CALNAME:(.*)$/m.exec(t);
  return { id: id ? id[1] : null, name: name ? name[1].trim() : '' };
}

async function fetchIcs(url) {
  if (url.startsWith('file:')) return require('fs').readFileSync(new URL(url), 'utf8'); // nur für Tests
  const res = await fetch(url, { headers: { 'User-Agent': 'AlbatrosseFriends/1.4 (Kalender-Abo)' }, signal: AbortSignal.timeout(20000) });
  const body = await res.text();
  if (!res.ok || !/BEGIN:VCALENDAR/.test(body)) {
    throw new Error(`Kalender nicht lesbar (HTTP ${res.status}${/cloudflare/i.test(body) ? ', Cloudflare' : ''})`);
  }
  return body;
}

module.exports = { parseIcs, trainingsFromIcs, fetchIcs, kindOf, calendarTeam };
