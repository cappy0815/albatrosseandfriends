#!/usr/bin/env node
// ALBATROSSE & Friends – Automatik-Job
// Läuft alle 15 Minuten (GitHub Actions). Ablauf:
//  1. Admin-Aktionen an Benutzerkonten ausführen (sperren, entsperren, löschen)
//  2. Bei Bedarf in SpielerPlus einloggen und die Trainings lesen
//  3. Pro Training: Austragungen abarbeiten, Abgleich mit SpielerPlus,
//     im Nachrück-Zeitraum freie Feldplätze mit Gästen von der Warteliste füllen
//  4. Status für den Admin-Bereich speichern
//
// Umgebungsvariablen (als GitHub-Secrets):
//  FIREBASE_SERVICE_ACCOUNT  JSON des Firebase-Dienstkontos
//  SP_EMAIL, SP_PASSWORD     SpielerPlus-Zugang mit Admin-Rechten
//  SP_TEAM                   Teamname (nur nötig, wenn der Zugang mehrere Teams hat)
//  MAIL_USER, MAIL_PASS      Gmail-Adresse + App-Passwort für Benachrichtigungen
//  DRY_RUN=1                 Testlauf: nichts in SpielerPlus ändern, keine Mails
//  FORCE=1                   SpielerPlus auch außerhalb der Nachrückzeit lesen

const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const T = require('./timeutil');
const L = require('./logic');
const { SpielerPlus } = require('./spielerplus');
const { createMailer } = require('./mail');
const { runManual } = require('./manual');
const { mailNewWaiting, mailNewUsers } = require('./notify');

const DRY = process.env.DRY_RUN === '1';
const FORCE = process.env.FORCE === '1';

const DEFAULTS = {
  fieldPlayers: 20,
  memberCloseDay: 0, memberCloseTime: '20:00',
  fillDay: 0, fillTime: '22:00',
  suffix: '(A&F)',
  // Modus: 'manual' = halbautomatisch (ohne SpielerPlus), 'auto' = SpielerPlus wird gesteuert
  mode: 'manual',
  trainingDay: 2, trainingStart: '22:30', trainingEnd: '23:30', trainingTitle: 'Albatrosse - Training',
};

const logLines = [];
function log(...a) {
  const line = `${new Date().toISOString().slice(11, 19)} ${a.join(' ')}`;
  logLines.push(line);
  console.log(line);
}

function initFirebase() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('Secret FIREBASE_SERVICE_ACCOUNT fehlt.');
  let sa;
  try { sa = JSON.parse(raw); } catch { throw new Error('Secret FIREBASE_SERVICE_ACCOUNT ist kein gültiges JSON (kompletten Dateiinhalt einfügen).'); }
  initializeApp({ credential: cert(sa) });
  return getFirestore();
}

const ts = (date) => Timestamp.fromDate(date);
const naiveToUtc = (n) => {
  const x = new Date(n);
  return T.berlinToUtc(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate(), x.getUTCHours(), x.getUTCMinutes());
};

async function getEmail(uid) {
  try { return (await getAuth().getUser(uid)).email || null; } catch { return null; }
}

// ---------------------------------------------------------------- Benutzer
async function processUserActions(db, regsAll) {
  const snap = await db.collection('users').where('adminAction', 'in', ['disable', 'enable', 'delete', 'verify']).get();
  for (const doc of snap.docs) {
    const uid = doc.id;
    const action = doc.get('adminAction');
    log(`Benutzer ${uid}: ${action}`);
    if (DRY) continue;
    try {
      if (action === 'verify') {
        await getAuth().updateUser(uid, { emailVerified: true });
        await doc.ref.update({ emailVerified: true, adminAction: FieldValue.delete() });
      } else if (action === 'disable' || action === 'enable') {
        await getAuth().updateUser(uid, { disabled: action === 'disable' });
        await doc.ref.update({ disabled: action === 'disable', adminAction: FieldValue.delete() });
      } else if (action === 'delete') {
        await removeUserData(db, uid, regsAll);
        await getAuth().deleteUser(uid).catch((e) => { if (e.code !== 'auth/user-not-found') throw e; });
        await doc.ref.delete();
      }
    } catch (e) {
      log(`  Fehler: ${e.message}`);
    }
  }
}

/** Meldungen eines gelöschten Kontos aufräumen: "dabei" -> austragen (SpielerPlus), sonst löschen. */
async function removeUserData(db, uid, regsAll) {
  for (const r of regsAll.filter((x) => x.uid === uid)) {
    if (r.status === 'in') {
      await db.doc(`registrations/${r.id}`).update({ status: 'cancel', cancelledBy: 'admin', notify: false });
      r.status = 'cancel'; r.cancelledBy = 'admin'; r.notify = false;
    } else if (r.status !== 'cancel' && r.status !== 'deleted') {
      await db.doc(`registrations/${r.id}`).delete();
      r.status = 'deleted';
    }
  }
}

/**
 * Abgleich mit Firebase Auth: E-Mail-Bestätigung ins Profil übernehmen und Profile
 * löschen, deren Konto es nicht mehr gibt (z. B. in der Firebase-Konsole gelöscht).
 */
async function syncUsers(db, regsAll) {
  if (DRY) return;
  const docs = (await db.collection('users').get()).docs;
  const byId = new Map(docs.map((d) => [d.id, d]));
  const authIds = new Set();
  let token;
  do {
    const res = await getAuth().listUsers(1000, token);
    for (const u of res.users) {
      authIds.add(u.uid);
      const d = byId.get(u.uid);
      if (d && d.get('emailVerified') !== u.emailVerified) await d.ref.update({ emailVerified: u.emailVerified });
    }
    token = res.pageToken;
  } while (token);
  for (const d of docs) {
    if (authIds.has(d.id)) continue;
    log(`Profil ${d.get('name') || d.id}: Konto existiert nicht mehr, wird gelöscht`);
    await removeUserData(db, d.id, regsAll);
    await d.ref.delete();
  }
}

// ---------------------------------------------------------------- Haupt
async function main() {
  const db = initFirebase();
  const mail = createMailer({ user: process.env.MAIL_USER, pass: process.env.MAIL_PASS, dry: DRY, log });
  const nowN = T.nowNaive();
  log(`Start ${T.fmtNaive(nowN)}${DRY ? ' – TESTLAUF' : ''}`);

  const settings = { ...DEFAULTS, ...((await db.doc('settings/main').get()).data() || {}) };
  settings.fieldPlayers = Math.max(0, parseInt(settings.fieldPlayers, 10) || 0);

  const regSnap = await db.collection('registrations').get();
  const regsAll = regSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  await processUserActions(db, regsAll);
  await syncUsers(db, regsAll).catch((e) => log(`Benutzerabgleich: ${e.message}`));

  const stored = (await db.collection('trainings').get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  const adminEmails = [];
  const adminUids = new Set();
  for (const a of (await db.collection('admins').get()).docs) {
    adminUids.add(a.id);
    const e = await getEmail(a.id);
    if (e) adminEmails.push(e);
  }
  const userMailErrors = await mailNewUsers({ db, mail, adminEmails, adminUids, DRY, FieldValue, log })
    .catch((e) => { log(`Neue Gäste: ${e.message}`); return 1; });

  if (settings.mode !== 'auto') {
    log(`Halbautomatischer Modus (ohne SpielerPlus), ${adminEmails.length} Admin(s)`);
    const errors = userMailErrors + await runManual({
      db, settings, regsAll, stored, nowN, mail, log, DRY, ts, naiveToUtc, getEmail, FieldValue, adminEmails,
      icsUrl: (process.env.SP_ICS_URL || '').trim() || null,
    });
    await saveStatus(db, errors === 0, errors ? `${errors} Fehler – siehe Protokoll` : 'OK');
    if (errors) process.exitCode = 1;
    return;
  }

  // Vollautomatisch: Muss SpielerPlus gelesen werden?
  const now = new Date();
  const anyActive = stored.some((t) => t.fillOpenAt && t.startAt
    && t.fillOpenAt.toDate() <= now && now < t.startAt.toDate());
  const pendingCancel = regsAll.some((r) => r.status === 'cancel');
  // Außerhalb der Nachrückzeit alle 30 Minuten aktualisieren (freie Plätze anzeigen)
  const halfHourly = new Date(nowN).getUTCMinutes() % 30 < 15;
  if (!(FORCE || anyActive || pendingCancel || halfHourly || stored.length === 0)) {
    log('Nichts zu tun (keine Nachrückzeit, keine Austragungen).');
    await saveStatus(db, true, 'Nichts zu tun');
    return;
  }

  const sp = new SpielerPlus({
    email: process.env.SP_EMAIL, password: process.env.SP_PASSWORD, team: process.env.SP_TEAM, log,
  });
  let errors = 0;
  try {
    await sp.start();
    await sp.login();
    const list = await sp.listTrainings();
    log(`${list.length} Trainings in SpielerPlus gefunden`);
    const seen = new Set();
    let nextFound = false;

    for (const ev of list) {
      const dt = T.inferDate(ev.dayMonth, nowN);
      const st = T.parseHHMM(ev.start);
      if (!dt || !st) { log(`Training ${ev.id}: Datum/Zeit unlesbar, übersprungen`); continue; }
      const startN = T.naive(dt.y, dt.mo, dt.d, st.h, st.mi);
      if (startN <= nowN) continue; // läuft schon / vorbei
      seen.add(ev.id);
      const fillN = T.lastWeekdayTimeBefore(startN, +settings.fillDay, settings.fillTime);
      const closeN = T.lastWeekdayTimeBefore(startN, +settings.memberCloseDay, settings.memberCloseTime);
      const active = nowN >= fillN;
      const termin = `${T.WOCHENTAGE[new Date(startN).getUTCDay()]}, ${String(dt.d).padStart(2, '0')}.${String(dt.mo).padStart(2, '0')}.${dt.y} um ${ev.start} Uhr`;

      const tDoc = {
        spId: ev.id,
        title: ev.title || 'Training',
        date: T.isoDate(startN),
        weekday: T.WOCHENTAGE[new Date(startN).getUTCDay()],
        start: ev.start, end: ev.end,
        startAt: ts(naiveToUtc(startN)),
        fillOpenAt: ts(naiveToUtc(fillN)),
        fillOpenLabel: T.fmtNaive(fillN),
        memberCloseLabel: T.fmtNaive(closeN),
        active,
        zugesagt: ev.zugesagt, max: ev.max,
        fieldPlayers: settings.fieldPlayers,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const regs = regsAll.filter((r) => r.trainingId === ev.id && r.status !== 'deleted');
      const cancels = regs.filter((r) => r.status === 'cancel');
      // Das nächste Training immer genau lesen (freie Plätze auch vor der Freigabe anzeigen)
      const isNext = !nextFound;
      nextFound = true;
      tDoc.isNext = isNext;
      const needDetail = isNext || active || cancels.length > 0;

      if (!needDetail) {
        Object.assign(tDoc, L.queueInfo(regs));
        await db.doc(`trainings/${ev.id}`).set(tDoc, { merge: true });
        continue;
      }

      try {
        let part = await sp.openParticipation(ev.id);

        // 1) Austragungen (Gast selbst oder Admin)
        for (const r of cancels) {
          const name = r.spName || L.spName(r.name, settings.suffix);
          const g = L.findGuest(part, name);
          if (g) {
            log(`Training ${ev.id}: entferne Gast "${name}"`);
            if (!DRY) {
              const res = await sp.removeGuest(ev.id, g.guestId, name);
              part = res.part;
              if (!res.ok) { errors++; log('  -> Entfernen fehlgeschlagen'); continue; }
            }
          }
          if (r.cancelledBy === 'admin' && r.notify) {
            await mail.ausgetragenDurchAdmin(await getEmail(r.uid), r.name, termin).catch((e) => log(`  Mailfehler: ${e.message}`));
          }
          if (!DRY) await db.doc(`registrations/${r.id}`).delete();
          r.status = 'deleted';
        }

        // 2) Abgleich: Gast "dabei", aber in SpielerPlus nicht mehr vorhanden
        for (const r of regs.filter((x) => x.status === 'in')) {
          const name = r.spName || L.spName(r.name, settings.suffix);
          if (!L.findGuest(part, name)) {
            log(`Training ${ev.id}: "${name}" wurde in SpielerPlus entfernt`);
            if (!DRY) {
              await db.doc(`registrations/${r.id}`).update({ status: 'removed', removedAt: FieldValue.serverTimestamp() });
              await mail.entferntDurchTrainer(await getEmail(r.uid), r.name, termin).catch((e) => log(`  Mailfehler: ${e.message}`));
            }
            r.status = 'removed';
          }
        }

        // 3) Nachrücken
        let occ = L.occupancy(part, settings.fieldPlayers);
        if (active) {
          const queue = L.waitingInOrder(regs);
          log(`Training ${ev.id}: ${occ.used}/${settings.fieldPlayers} Feldplätze belegt, ${occ.free} frei, ${queue.length} wartend`);
          for (const r of queue) {
            if (occ.free <= 0) break;
            const name = L.spName(r.name, settings.suffix);
            if (L.findGuest(part, name)) {
              // schon drin (z. B. nach abgebrochenem Lauf) -> nur Status setzen
              if (!DRY) await db.doc(`registrations/${r.id}`).update({ status: 'in', spName: name, inAt: FieldValue.serverTimestamp() });
              continue;
            }
            log(`  -> trage "${name}" ein`);
            if (DRY) { occ = { ...occ, free: occ.free - 1 }; continue; }
            const res = await sp.addGuest(ev.id, name);
            part = res.part;
            if (!res.ok) { errors++; log('  -> Eintragen fehlgeschlagen, breche für dieses Training ab'); break; }
            await db.doc(`registrations/${r.id}`).update({ status: 'in', spName: name, inAt: FieldValue.serverTimestamp() });
            r.status = 'in';
            await mail.nachgerueckt(await getEmail(r.uid), r.name, termin).catch((e) => log(`  Mailfehler: ${e.message}`));
            occ = L.occupancy(part, settings.fieldPlayers);
          }
        }

        errors += await mailNewWaiting({
          regs, termin, fillLabel: tDoc.fillOpenLabel || '', mail, getEmail, adminEmails, db, DRY, FieldValue, log,
        });

        tDoc.zugesagt = part.zugesagt;
        tDoc.max = part.max;
        tDoc.occupancy = occ;
        Object.assign(tDoc, L.queueInfo(regs));
        tDoc.detailAt = FieldValue.serverTimestamp();
        await db.doc(`trainings/${ev.id}`).set(tDoc, { merge: true });
      } catch (e) {
        errors++;
        log(`Training ${ev.id}: Fehler ${e.message}`);
        await sp.shot(`fehler-${ev.id}`);
        await db.doc(`trainings/${ev.id}`).set(tDoc, { merge: true });
      }
    }

    // Vergangene oder nicht mehr gelistete Trainings aufräumen
    if (!DRY) {
      for (const t of stored) {
        const over = t.startAt && t.startAt.toDate() < new Date(Date.now() - 6 * 3600 * 1000);
        if (seen.has(t.id) || !over) continue;
        for (const r of regsAll.filter((x) => x.trainingId === t.id)) {
          await db.doc(`registrations/${r.id}`).delete().catch(() => {});
        }
        await db.doc(`trainings/${t.id}`).delete();
        log(`Training ${t.id} aufgeräumt`);
      }
    }
  } finally {
    await sp.stop();
  }
  await saveStatus(db, errors === 0, errors ? `${errors} Fehler – siehe Protokoll` : 'OK');
  if (errors) process.exitCode = 1;
}

async function saveStatus(db, ok, message) {
  try {
    await db.doc('meta/job').set({
      lastRun: FieldValue.serverTimestamp(),
      ok, message, dryRun: DRY,
      log: logLines.slice(-60).join('\n'),
    });
  } catch (e) { console.error('Status nicht gespeichert:', e.message); }
}

main().catch(async (e) => {
  log(`ABBRUCH: ${e.message}`);
  try { if (getApps().length) await saveStatus(getFirestore(), false, e.message); } catch { /* egal */ }
  process.exit(1);
});
