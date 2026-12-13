// Halbautomatischer Modus: kein Zugriff auf SpielerPlus.
// - Trainings werden aus den Einstellungen erzeugt (Wochentag + Uhrzeit)
// - Der Admin trägt pro Training die Zahl der Gastplätze ein
// - Ab dem Nachrück-Zeitpunkt rücken Gäste in Anmeldereihenfolge nach
// - Der Admin bekommt eine Mail, wen er in SpielerPlus ein- oder austragen muss

const T = require('./timeutil');
const L = require('./logic');
const ICS = require('./ics');
const { mailNewWaiting } = require('./notify');

const DAY = T.DAY;

/** Die nächsten `count` Trainingstermine nach jetzt (naive Berliner Zeit). */
function nextTrainings(nowN, settings, count = 2) {
  const st = T.parseHHMM(settings.trainingStart) || { h: 22, mi: 30 };
  const out = [];
  const today = new Date(nowN);
  for (let k = 0; k < 7 * count + 7 && out.length < count; k++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + k));
    if (d.getUTCDay() !== +settings.trainingDay) continue;
    const startN = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), st.h, st.mi);
    if (startN <= nowN) continue;
    const iso = T.isoDate(startN);
    out.push({ id: `m${iso.replace(/-/g, '')}`, startN, iso });
  }
  return out;
}

/** Vom Admin gesetzter Nachrück-Zeitpunkt "JJJJ-MM-TTTHH:MM" (Berliner Zeit) -> naive ms. */
function parseFillAt(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

/** naive ms -> "JJJJ-MM-TTTHH:MM" (Format des Admin-Felds). */
function toFillAt(n) {
  return new Date(n).toISOString().slice(0, 16);
}

/** Freie Gastplätze im halbautomatischen Modus. */
function manualFree(guestSlots, regs) {
  const inCount = regs.filter((r) => r.status === 'in').length;
  const slots = Number.isInteger(guestSlots) ? guestSlots : null;
  return { guestSlots: slots, guestsIn: inCount, free: slots === null ? null : Math.max(0, slots - inCount) };
}

/**
 * Termine aus dem Kalender-Abo. IDs: normale Trainings "mJJJJMMTT" (eins pro Tag),
 * Zusatztermine "x<SpielerPlus-ID>".
 */
function fromIcsList(items, count) {
  const out = [];
  const seen = new Set();
  for (const t of items) {
    const iso = T.isoDate(t.startN);
    const id = t.kind === 'extra' ? `x${t.spId}` : `m${iso.replace(/-/g, '')}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...t, id, iso });
    if (out.length >= count) break;
  }
  return out;
}

/** Notlösung, wenn der Kalender nicht lesbar ist: zuletzt gespeicherte Termine weiterverwenden. */
function fromStored(stored, nowN) {
  return stored
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date || '') && T.parseHHMM(s.start))
    .map((s) => {
      const [y, mo, d] = s.date.split('-').map(Number);
      const st = T.parseHHMM(s.start);
      return {
        id: s.id, iso: s.date, startN: Date.UTC(y, mo - 1, d, st.h, st.mi),
        start: s.start, end: s.end || '', title: s.title, spId: s.spId || null, location: s.location || '',
        kind: s.kind || 'training',
      };
    })
    .filter((t) => t.startN > nowN)
    .sort((a, b) => a.startN - b.startN)
    .slice(0, 6);
}

async function runManual(ctx) {
  const { db, settings, regsAll, stored, nowN, mail, log, DRY, ts, naiveToUtc, getEmail, FieldValue, adminEmails } = ctx;
  let errors = 0;
  let list;
  let source;
  if (ctx.icsUrl) {
    try {
      const text = await (ctx.fetchIcs || ICS.fetchIcs)(ctx.icsUrl);
      const team = ICS.calendarTeam(text);
      const wantTeam = String(settings.spTeamId || '172961'); // ALBATROSSE Neuss
      if (team.id !== wantTeam) throw new Error(`Kalender gehört zu Team ${team.id || '?'} (${team.name}), erwartet ${wantTeam}`);
      const items = ICS.trainingsFromIcs(text, nowN, (ms) => T.nowNaive(new Date(ms)));
      list = fromIcsList(items, 6);
      source = 'kalender';
      log(`SpielerPlus-Kalender: ${items.length} kommende Trainings, nächstes ${list[0] ? T.fmtNaive(list[0].startN) : '–'}`);
    } catch (e) {
      errors++;
      log(`FEHLER Kalender: ${e.message} – verwende gespeicherte Termine`);
      list = fromStored(stored, nowN);
      source = 'gespeichert';
    }
  } else {
    list = nextTrainings(nowN, settings, 4).map((t) => ({ ...t, start: settings.trainingStart, end: settings.trainingEnd }));
    source = 'einstellungen';
  }
  const ids = new Set(list.map((t) => t.id));
  const storedById = new Map(stored.map((t) => [t.id, t]));

  for (const [i, t] of list.entries()) {
    const old = storedById.get(t.id) || {};
    const kind = t.kind || 'training';
    // Nachrücken: Admin-Zeitpunkt pro Termin hat Vorrang; normale Trainings sonst nach Standardregel,
    // Zusatztermine erst, wenn der Admin einen Zeitpunkt eingetragen hat.
    const customFill = parseFillAt(old.fillAt);
    const defaultFill = kind === 'training' ? T.lastWeekdayTimeBefore(t.startN, +settings.fillDay, settings.fillTime) : null;
    const fillN = customFill ?? defaultFill;
    const closeN = kind === 'training' ? T.lastWeekdayTimeBefore(t.startN, +settings.memberCloseDay, settings.memberCloseTime) : null;
    const cancelled = old.cancelled === true;
    const active = fillN !== null && nowN >= fillN && !cancelled;
    if (fillN === null && !cancelled) log(`Termin ${t.iso} (${t.title}): Nachrück-Zeitpunkt noch nicht festgelegt`);
    const wd = T.WOCHENTAGE[new Date(t.startN).getUTCDay()];
    const [y, mo, d] = t.iso.split('-');
    const termin = `${wd}, ${d}.${mo}.${y} um ${t.start} Uhr`;
    const regs = regsAll.filter((r) => r.trainingId === t.id && r.status !== 'deleted');
    const todo = [];

    // 1) Austragungen
    for (const r of regs.filter((x) => x.status === 'cancel')) {
      if (r.spName) todo.push(`AUSTRAGEN: ${r.spName}`);
      if (r.cancelledBy === 'admin' && r.notify) {
        await mail.ausgetragenDurchAdmin(await getEmail(r.uid), r.name, termin).catch((e) => log(`Mailfehler: ${e.message}`));
      }
      if (!DRY) await db.doc(`registrations/${r.id}`).delete();
      r.status = 'deleted';
      log(`Training ${t.iso}: ${r.name} ausgetragen`);
    }

    // 2) Nachrücken
    let occ = manualFree(old.guestSlots, regs.filter((r) => r.status !== 'deleted'));
    if (active && occ.guestSlots === null) log(`Training ${t.iso}: Gastplätze noch nicht eingetragen`);
    if (active && occ.free > 0) {
      for (const r of L.waitingInOrder(regs)) {
        if (occ.free <= 0) break;
        const name = L.spName(r.name, settings.suffix);
        log(`Training ${t.iso}: ${name} rückt nach`);
        if (!DRY) {
          await db.doc(`registrations/${r.id}`).update({ status: 'in', spName: name, inAt: FieldValue.serverTimestamp() });
          await mail.nachgerueckt(await getEmail(r.uid), r.name, termin).catch((e) => log(`Mailfehler: ${e.message}`));
        }
        r.status = 'in';
        todo.push(`EINTRAGEN: ${name}`);
        occ = manualFree(old.guestSlots, regs.filter((x) => x.status !== 'deleted'));
      }
    }

    // 2b) Bestätigung an neue Wartelisten-Gäste und Admins
    errors += await mailNewWaiting({
      regs: regs.filter((r) => r.status !== 'deleted'), termin, fillLabel: fillN === null ? '' : T.fmtNaive(fillN),
      mail, getEmail, adminEmails, db, DRY, FieldValue, log,
    });

    // 3) Admin informieren
    if (todo.length && adminEmails.length) {
      for (const to of adminEmails) {
        await mail.adminTodo(to, termin, todo).catch((e) => { errors++; log(`Mailfehler Admin: ${e.message}`); });
      }
    }

    const doc = {
      mode: 'manual',
      title: t.title || settings.trainingTitle || 'Training',
      date: t.iso, weekday: wd,
      start: t.start, end: t.end,
      source,
      spId: t.spId || null,
      location: t.location || '',
      startAt: ts(naiveToUtc(t.startN)),
      kind,
      fillOpenAt: fillN === null ? null : ts(naiveToUtc(fillN)),
      fillOpenLabel: fillN === null ? '' : T.fmtNaive(fillN),
      fillCustom: customFill !== null,
      fillDefault: defaultFill === null ? null : toFillAt(defaultFill),
      memberCloseLabel: closeN === null ? '' : T.fmtNaive(closeN),
      active, isNext: i === 0,
      fieldPlayers: settings.fieldPlayers,
      occupancy: occ,
      ...L.queueInfo(regs),
      zugesagt: FieldValue.delete(), max: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!DRY) await db.doc(`trainings/${t.id}`).set(doc, { merge: true });
  }

  // Aufräumen: vergangene Trainings und fremde Einträge ohne Meldungen
  if (!DRY) {
    const now = Date.now();
    for (const s of stored) {
      if (ids.has(s.id)) continue;
      const regs = regsAll.filter((r) => r.trainingId === s.id);
      const over = s.startAt && s.startAt.toMillis() < now - 6 * 3600 * 1000;
      if (!over && regs.length) continue;
      for (const r of regs) await db.doc(`registrations/${r.id}`).delete().catch(() => {});
      await db.doc(`trainings/${s.id}`).delete();
      log(`Training ${s.id} aufgeräumt`);
    }
  }
  return errors;
}

module.exports = { runManual, nextTrainings, manualFree, fromIcsList, fromStored, parseFillAt, toFillAt, DAY };
