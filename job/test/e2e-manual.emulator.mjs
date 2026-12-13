import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
initializeApp({ projectId: 'demo-af' });
const db = getFirestore(); const auth = getAuth();
const mk = async (email, name) => { const u = await auth.createUser({ email, password: 'geheim1', emailVerified: true }); await db.doc(`users/${u.uid}`).set({ name, email }); return u.uid; };
const a = await mk('anna@test.de', 'Anna Erste'), b = await mk('ben@test.de', 'Ben Zweiter'), c = await mk('carl@test.de', 'Carl Dritter'), d = await mk('dora@test.de', 'Dora Weg');
const boss = await mk('orga@test.de', 'Orga Konto');
await db.doc(`admins/${boss}`).set({ name: 'Orga' });
const dow = new Date().getDay();
await db.doc('settings/main').set({ mode: 'manual', fieldPlayers: 20, fillDay: dow, fillTime: '00:00', memberCloseDay: 0, memberCloseTime: '20:00', suffix: '(A&F)', trainingDay: 2, trainingStart: '22:30', trainingEnd: '23:30' });
// Nächsten Dienstag bestimmen wie der Job
const run = () => new Promise((res) => { const p = spawn('node', ['run.js'], { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ type: 'service_account', project_id: 'demo-af', private_key: fs.readFileSync(process.env.FAKE_PEM, 'utf8'), client_email: 'x@demo-af.iam.gserviceaccount.com' }) }, stdio: 'inherit' }); p.on('exit', res); });
const ok = (cnd, m) => { console.log(cnd ? '✓' : '✗', m); if (!cnd) process.exitCode = 1; };

ok(await run() === 0, 'Lauf 1 (Trainings anlegen)');
const tr = (await db.collection('trainings').orderBy('startAt').get()).docs;
ok(tr.length >= 2 && tr[0].get('mode') === 'manual' && tr[0].get('isNext') === true, `2 Trainings: ${tr.map((x) => x.id).join(', ')}`);
const tid = tr[0].id;
if (process.env.SP_ICS_URL) ok(tr[0].get('source') === 'kalender' && tr[0].get('spId') === '900' && tr[0].get('start') === '22:30', `Termin aus Kalender: ${tr[0].get('source')} ${tr[0].get('spId')} ${tr[0].get('title')}`);
ok(tr[0].get('occupancy').guestSlots === null, 'Gastplätze noch offen');
ok(!!(await db.doc(`users/${a}`).get()).get('adminNotifiedAt') && !(await db.doc(`users/${boss}`).get()).get('adminNotifiedAt'), 'Admin über neue Gäste informiert (nicht über sich selbst)');
ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(tr[0].get('fillDefault') || '') && !!tr[0].get('fillOpenLabel'), `Standard-Öffnung eingetragen: ${tr[0].get('fillDefault')} / ${tr[0].get('fillOpenLabel')}`);
const t0 = Date.now() - 100000;
const reg = (uid, name, i, extra = {}) => db.doc(`registrations/${tid}_${uid}`).set({ trainingId: tid, uid, name, status: 'waiting', createdAt: Timestamp.fromMillis(t0 + i * 1000), ...extra });
await reg(a, 'Anna Erste', 1); await reg(b, 'Ben Zweiter', 2); await reg(c, 'Carl Dritter', 3);
await reg(d, 'Dora Weg', 0, { status: 'cancel', cancelledBy: 'self', notify: false, spName: 'Dora Weg (A&F)' });
await db.doc(`trainings/${tid}`).update({ guestSlots: 2 });
ok(await run() === 0, 'Lauf 2 (Nachrücken)');
const st = async (uid) => (await db.doc(`registrations/${tid}_${uid}`).get()).get('status');
ok(await st(a) === 'in' && await st(b) === 'in', 'Anna und Ben nachgerückt');
ok(await st(c) === 'waiting', 'Carl wartet');
ok(!!(await db.doc(`registrations/${tid}_${c}`).get()).get('waitMailAt') && !(await db.doc(`registrations/${tid}_${a}`).get()).get('waitMailAt'), 'Wartelisten-Mail nur an Carl (Anna ist direkt nachgerückt)');
ok(!(await db.doc(`registrations/${tid}_${d}`).get()).exists, 'Dora ausgetragen und gelöscht');
const occ = (await db.doc(`trainings/${tid}`).get()).get('occupancy');
ok(occ.guestSlots === 2 && occ.free === 0 && occ.guestsIn === 2, `Belegung ${JSON.stringify(occ)}`);
const td = (await db.doc(`trainings/${tid}`).get()).data();
ok(JSON.stringify(td.queue) === JSON.stringify([c]) && td.inCount === 2 && td.waitingCount === 1, `Anonyme Warteliste: ${JSON.stringify({ q: td.queue?.length, in: td.inCount, w: td.waitingCount })}`);
await db.doc(`trainings/${tid}`).update({ guestSlots: 3 });
ok(await run() === 0, 'Lauf 3 (Platz mehr)');
ok(await st(c) === 'in', 'Carl rückt nach, nachdem ein Platz dazukam');
ok((await db.doc(`trainings/${tid}`).get()).get('guestSlots') === 3, 'Gastplätze vom Admin bleiben erhalten');

if (process.env.SP_ICS_URL) {
  const x = await db.doc('trainings/x2600001').get();
  ok(x.exists && x.get('kind') === 'extra' && x.get('active') === false && x.get('fillOpenLabel') === '' && x.get('fillDefault') === null && x.get('title') === 'Albatrosse Zusatzzeit', `Zusatzzeit angelegt, Öffnung offen: ${x.get('kind')} ${x.get('active')} '${x.get('fillOpenLabel')}'`);
  const e = await mk('emil@test.de', 'Emil Extra');
  await db.doc(`registrations/x2600001_${e}`).set({ trainingId: 'x2600001', uid: e, name: 'Emil Extra', status: 'waiting', createdAt: Timestamp.fromMillis(Date.now() - 5000), addedBy: 'admin' });
  await db.doc('trainings/x2600001').update({ guestSlots: 1 });
  ok(await run() === 0, 'Lauf (Zusatzzeit ohne Öffnung)');
  ok((await db.doc(`registrations/x2600001_${e}`).get()).get('status') === 'waiting', 'Emil wartet, weil keine Öffnung gesetzt');
  await db.doc('trainings/x2600001').update({ fillAt: '2026-01-01T00:00' });
  ok(await run() === 0, 'Lauf (Öffnung gesetzt)');
  ok((await db.doc(`registrations/x2600001_${e}`).get()).get('status') === 'in', 'Emil rückt nach Öffnung nach');
  const x2 = await db.doc('trainings/x2600001').get();
  ok(x2.get('fillCustom') === true && x2.get('active') === true, `Zusatzzeit aktiv: ${x2.get('fillOpenLabel')}`);
}

// Profil ohne Konto (in der Firebase-Konsole gelöscht) wird aufgeräumt
{
  const ghost = await mk('geist@test.de', 'Gerd Geist');
  await db.doc(`registrations/m20261215_${ghost}`).set({ trainingId: 'm20261215', uid: ghost, name: 'Gerd Geist', status: 'waiting', createdAt: Timestamp.fromMillis(Date.now() - 1000) });
  await auth.deleteUser(ghost);
  ok(await run() === 0, 'Lauf (Konto gelöscht)');
  ok(!(await db.doc(`users/${ghost}`).get()).exists && !(await db.doc(`registrations/m20261215_${ghost}`).get()).exists, 'Profil und Meldung des gelöschten Kontos entfernt');
}
