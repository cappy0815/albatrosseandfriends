// Bestätigungsmail, sobald ein Gast auf der Warteliste landet: an den Gast und an alle Admins.
// Jede Meldung bekommt die Mail nur einmal (Feld waitMailAt). Ältere Meldungen
// (vor Einführung dieser Funktion) werden nur markiert, nicht nachträglich angeschrieben.

const L = require('./logic');

const MAX_AGE_MS = 2 * 24 * 3600 * 1000;

async function mailNewWaiting({ regs, termin, fillLabel, mail, getEmail, adminEmails, db, DRY, FieldValue, log, nowMs = Date.now() }) {
  const queue = L.waitingInOrder(regs);
  let errors = 0;
  for (const [i, r] of queue.entries()) {
    if (r.waitMailAt) continue;
    const created = r.createdAt && r.createdAt.toMillis ? r.createdAt.toMillis() : nowMs;
    const pos = i + 1;
    if (nowMs - created <= MAX_AGE_MS) {
      const email = await getEmail(r.uid);
      await mail.warteliste(email, r.name, termin, pos, fillLabel, r.addedBy === 'admin').catch((e) => { errors++; log(`Mailfehler Gast: ${e.message}`); });
      for (const to of adminEmails) {
        await mail.neueMeldung(to, r.name, email, termin, pos, r.addedBy === 'admin').catch((e) => { errors++; log(`Mailfehler Admin: ${e.message}`); });
      }
      log(`${r.name}: Wartelisten-Mail (Platz ${pos})`);
    }
    if (!DRY) await db.doc(`registrations/${r.id}`).update({ waitMailAt: FieldValue.serverTimestamp() });
    r.waitMailAt = true;
  }
  return errors;
}

/** Admins informieren, wenn sich ein neuer Gast registriert hat (einmal pro Konto). */
async function mailNewUsers({ db, mail, adminEmails, adminUids, DRY, FieldValue, log, nowMs = Date.now() }) {
  const snap = await db.collection('users').get();
  let errors = 0;
  for (const d of snap.docs) {
    const u = d.data();
    if (u.adminNotifiedAt || adminUids.has(d.id)) continue;
    const created = u.createdAt && u.createdAt.toMillis ? u.createdAt.toMillis() : nowMs;
    if (nowMs - created <= MAX_AGE_MS) {
      for (const to of adminEmails) {
        await mail.neuerGast(to, u.name || '?', u.email || '').catch((e) => { errors++; log(`Mailfehler Admin: ${e.message}`); });
      }
      log(`Neuer Gast registriert: ${u.name || d.id}`);
    }
    if (!DRY) await d.ref.update({ adminNotifiedAt: FieldValue.serverTimestamp() });
  }
  return errors;
}

module.exports = { mailNewWaiting, mailNewUsers };
