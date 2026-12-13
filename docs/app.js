// ALBATROSSE & Friends – Webseite für Gastspieler und Admins
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, deleteUser,
  reauthenticateWithCredential, EmailAuthProvider,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot,
  query, orderBy, where, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig, LANDING_URL, VERSION } from './config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = 'de';
const db = getFirestore(app);

const WT = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const DEFAULTS = {
  fieldPlayers: 20, memberCloseDay: 0, memberCloseTime: '20:00', fillDay: 0, fillTime: '22:00', suffix: '(A&F)',
  mode: 'manual', trainingDay: 2, trainingStart: '22:30', trainingEnd: '23:30',
};

const S = {
  user: null, profile: null, isAdmin: false, authReady: false,
  settings: { ...DEFAULTS }, trainings: [], regs: [], users: [], meta: null,
  view: 'termine', authMode: 'login', busy: false,
};
const unsub = { regs: null, users: null, meta: null };

// ------------------------------------------------------------------ Helfer
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => String(n || '?').trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const ms = (t) => (t && t.toMillis ? t.toMillis() : (t ? +new Date(t) : Date.now()));
const fmtDate = (iso) => { const [y, m, d] = String(iso).split('-'); return { dm: `${d}.${m}.`, full: `${d}.${m}.${y}` }; };
const fmtTs = (t) => (t ? new Date(ms(t)).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

function authError(e) {
  const map = {
    'auth/invalid-credential': 'E-Mail oder Passwort falsch.',
    'auth/wrong-password': 'E-Mail oder Passwort falsch.',
    'auth/user-not-found': 'E-Mail oder Passwort falsch.',
    'auth/invalid-email': 'Die E-Mail-Adresse ist ungültig.',
    'auth/email-already-in-use': 'Für diese E-Mail gibt es schon ein Konto. Bitte einloggen.',
    'auth/weak-password': 'Das Passwort muss mindestens 6 Zeichen haben.',
    'auth/user-disabled': 'Dieses Konto wurde gesperrt. Bitte melde dich beim Trainerteam.',
    'auth/too-many-requests': 'Zu viele Versuche. Bitte warte kurz.',
    'auth/network-request-failed': 'Keine Verbindung. Bitte Internet prüfen.',
    'auth/requires-recent-login': 'Bitte gib dein Passwort zur Bestätigung ein.',
    'permission-denied': 'Keine Berechtigung für diese Aktion.',
  };
  return map[e?.code] || `Fehler: ${e?.message || e}`;
}

async function run(fn, okMsg) {
  if (S.busy) return;
  S.busy = true;
  try { await fn(); if (okMsg) toast(okMsg); } catch (e) { console.error(e); toast(authError(e)); } finally { S.busy = false; render(); }
}

// ------------------------------------------------------------------ Daten
onSnapshot(doc(db, 'settings', 'main'), (d) => { S.settings = { ...DEFAULTS, ...(d.data() || {}) }; render(); }, () => {});
onSnapshot(query(collection(db, 'trainings'), orderBy('startAt')), (snap) => {
  S.trainings = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  render();
}, (e) => console.error(e));

function subscribeSignedIn() {
  unsub.regs?.(); unsub.users?.(); unsub.meta?.();
  unsub.regs = unsub.users = unsub.meta = null;
  if (!S.user) { S.regs = []; S.users = []; S.meta = null; return; }
  // Gäste lesen nur ihre eigenen Meldungen, Admins alle
  const regQuery = S.isAdmin ? collection(db, 'registrations') : query(collection(db, 'registrations'), where('uid', '==', S.user.uid));
  unsub.regs = onSnapshot(regQuery, (snap) => {
    S.regs = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
    render();
  }, (e) => console.error(e));
  if (S.isAdmin) {
    unsub.users = onSnapshot(query(collection(db, 'users'), orderBy('name')), (snap) => {
      S.users = snap.docs.map((d) => ({ id: d.id, ...d.data() })); render();
    }, (e) => console.error(e));
    unsub.meta = onSnapshot(doc(db, 'meta', 'job'), (d) => { S.meta = d.data() || null; render(); }, () => {});
  }
}

onAuthStateChanged(auth, async (user) => {
  S.user = user; S.profile = null; S.isAdmin = false;
  if (user) {
    try {
      const p = await getDoc(doc(db, 'users', user.uid));
      S.profile = p.exists() ? p.data() : null;
      S.isAdmin = (await getDoc(doc(db, 'admins', user.uid))).exists();
    } catch (e) { console.error(e); }
  }
  S.authReady = true;
  subscribeSignedIn();
  render();
});

window.addEventListener('hashchange', () => { S.view = (location.hash || '#termine').slice(1); render(); });
S.view = (location.hash || '#termine').slice(1);

// ------------------------------------------------------------------ Berechnungen
function upcoming() {
  const now = Date.now();
  return S.trainings.filter((t) => ms(t.startAt) > now);
}
function regsFor(tid) {
  return S.regs.filter((r) => r.trainingId === tid);
}
function waitingSorted(tid) {
  return regsFor(tid).filter((r) => r.status === 'waiting').sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || a.uid.localeCompare(b.uid));
}
function myReg(tid) {
  return S.user ? S.regs.find((r) => r.trainingId === tid && r.uid === S.user.uid) : null;
}

// ------------------------------------------------------------------ Render
function render() {
  const tabs = $('#tabs');
  tabs.hidden = !S.user;
  $('#tab-admin').hidden = !S.isAdmin;
  tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.view === S.view));
  const el = $('#app');
  if (!S.authReady) { el.innerHTML = '<p class="loading">Lade …</p>'; return; }

  let html = '';
  if (S.view === 'hilfe') html = viewHilfe();
  else if (!S.user) html = viewAuth() + viewTermine();
  else if (!S.profile) html = viewCompleteProfile();
  else {
    if (!S.user.emailVerified && !S.isAdmin) html += viewVerifyBanner();
    if (S.view === 'profil') html += viewProfil();
    else if (S.view === 'admin' && S.isAdmin) html += viewAdmin();
    else html += viewTermine();
  }
  // Offene <details> und Eingaben über das Neuzeichnen retten
  const open = [...el.querySelectorAll('details[open]')].map((d) => d.dataset.key);
  const inputs = {};
  el.querySelectorAll('input[id], select[id]').forEach((i) => { inputs[i.id] = i.type === 'checkbox' ? i.checked : i.value; });
  const focus = document.activeElement?.id;
  el.innerHTML = html;
  open.forEach((k) => { const d = el.querySelector(`details[data-key="${k}"]`); if (d) d.open = true; });
  Object.entries(inputs).forEach(([id, v]) => {
    const i = el.querySelector(`#${CSS.escape(id)}`);
    if (i && i.dataset.keep !== 'no') { if (i.type === 'checkbox') i.checked = v; else i.value = v; }
  });
  if (focus) document.getElementById(focus)?.focus();
  bind();
}

function viewAuth() {
  const m = S.authMode;
  if (m === 'register') {
    return `<section class="card card-pad">
      <h2>Als Gast registrieren</h2>
      <p class="hint">Einmal registrieren, dann kannst du dich für jedes Training auf die Warteliste setzen.</p>
      <form id="f-register" novalidate>
        <div class="field"><label for="r-name">Vor- und Nachname</label><input id="r-name" autocomplete="name" required maxlength="40"></div>
        <div class="field"><label for="r-email">E-Mail (= Benutzername)</label><input id="r-email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="r-pass">Passwort (mind. 6 Zeichen)</label><input id="r-pass" type="password" autocomplete="new-password" required minlength="6"></div>
        <label class="check"><input id="r-consent" type="checkbox"> <span>Ich habe die <a href="datenschutz.html" target="_blank">Datenschutzhinweise</a> gelesen und bin einverstanden, dass mein Name und meine E-Mail-Adresse für die Trainingsanmeldung gespeichert werden.</span></label>
        <div class="err" id="r-err"></div>
        <button class="btn btn-primary btn-block" type="submit">Registrieren</button>
      </form>
      <p class="hint mailnote">📧 <b>Hinweis zu E-Mails:</b> Unsere Mails landen manchmal im Spam-Ordner oder kommen bei manchen Anbietern gar nicht an. Bitte auch im Spam nachsehen. Maßgeblich ist immer der Stand hier auf der Seite.</p>
      <p><button class="linkbtn" data-auth="login">Schon registriert? Einloggen</button></p>
    </section>`;
  }
  if (m === 'reset') {
    return `<section class="card card-pad">
      <h2>Passwort vergessen</h2>
      <form id="f-reset" novalidate>
        <div class="field"><label for="p-email">E-Mail</label><input id="p-email" type="email" autocomplete="email" required></div>
        <div class="err" id="p-err"></div>
        <button class="btn btn-primary btn-block" type="submit">Link zum Zurücksetzen senden</button>
      </form>
      <p class="hint mailnote">📧 <b>Hinweis zu E-Mails:</b> Unsere Mails landen manchmal im Spam-Ordner oder kommen bei manchen Anbietern gar nicht an. Bitte auch im Spam nachsehen. Kommt nichts an, melde dich beim Trainerteam.</p>
      <p><button class="linkbtn" data-auth="login">Zurück zum Login</button></p>
    </section>`;
  }
  return `<section class="card card-pad">
    <h2>Einloggen</h2>
    <form id="f-login" novalidate>
      <div class="field"><label for="l-email">E-Mail</label><input id="l-email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="l-pass">Passwort</label><input id="l-pass" type="password" autocomplete="current-password" required></div>
      <div class="err" id="l-err"></div>
      <button class="btn btn-primary btn-block" type="submit">Einloggen</button>
    </form>
    <p><button class="linkbtn" data-auth="reset">Passwort vergessen?</button><br>
    <button class="linkbtn" data-auth="register">Neu hier? Als Gast registrieren</button></p>
  </section>`;
}

function viewCompleteProfile() {
  return `<section class="card card-pad">
    <h2>Fast geschafft</h2>
    <p>Bitte gib noch deinen Namen an. So wirst du in der Teilnehmerliste eingetragen.</p>
    <form id="f-profile-new" novalidate>
      <div class="field"><label for="n-name">Vor- und Nachname</label><input id="n-name" autocomplete="name" maxlength="40"></div>
      <label class="check"><input id="n-consent" type="checkbox"> <span>Ich bin mit den <a href="datenschutz.html" target="_blank">Datenschutzhinweisen</a> einverstanden.</span></label>
      <div class="err" id="n-err"></div>
      <button class="btn btn-primary btn-block" type="submit">Speichern</button>
    </form>
    <p><button class="linkbtn" id="b-logout2">Abmelden</button></p>
  </section>`;
}

function viewVerifyBanner() {
  return `<div class="banner warn">
    <b>Bitte bestätige deine E-Mail-Adresse.</b> Wir haben dir einen Link an <b>${esc(S.user.email)}</b> geschickt (auch im Spam-Ordner nachsehen; bei manchen Anbietern kommt die Mail leider gar nicht an – dann bitte beim Trainerteam melden). Erst danach kannst du dich für Trainings eintragen.
    <div class="actions">
      <button class="btn btn-small btn-dark" id="b-verified">Ich habe bestätigt</button>
      <button class="btn btn-small btn-ghost" id="b-resend">Mail erneut senden</button>
    </div></div>`;
}

function viewTermine() {
  const list = upcoming();
  const s = S.settings;
  let html = `<div class="banner info">Gäste rücken ab <b>${WT[s.fillDay]} ${esc(s.fillTime)} Uhr</b> in Anmeldereihenfolge auf freie Feldplätze nach. Meldeschluss für Mitglieder: ${WT[s.memberCloseDay]} ${esc(s.memberCloseTime)} Uhr.</div>`;
  if (!list.length) return `${html}<p class="empty">Zurzeit ist kein Training in SpielerPlus eingetragen.</p>`;
  // Gäste sehen das nächste Training (plus Termine, auf die sie schon gemeldet sind), Admins alle
  html += `<div class="section-label">Nächster Termin</div>${eventCard(list[0])}`;
  const more = S.isAdmin ? list.slice(1) : list.slice(1).filter((t) => myReg(t.id));
  if (more.length) html += `<div class="section-label">${S.isAdmin ? 'Weitere Termine' : 'Deine weiteren Meldungen'}</div>${more.map(eventCard).join('')}`;
  return html;
}

function eventCard(t) {
  const { dm, full } = fmtDate(t.date);
  const regs = regsFor(t.id);
  const ins = regs.filter((r) => r.status === 'in');
  const waits = waitingSorted(t.id);
  const mine = myReg(t.id);
  const occ = t.occupancy;
  // Zahlen für Gäste aus dem Training (ohne Namen), für Admins aus den Meldungen
  const inCount = S.isAdmin ? ins.length : (t.inCount ?? 0);
  const waitCount = S.isAdmin ? waits.length : (t.waitingCount ?? 0);
  const myPos = !S.user ? 0 : (S.isAdmin ? waits.findIndex((r) => r.uid === S.user.uid) + 1 : (t.queue || []).indexOf(S.user.uid) + 1);
  const posText = myPos > 0 ? `Platz ${myPos}` : 'Platz wird ermittelt';
  const fp = t.fieldPlayers ?? S.settings.fieldPlayers;

  let chip = '';
  if (t.cancelled) chip = '<span class="chip removed">Fällt aus</span>';
  else if (mine?.status === 'in') chip = '<span class="chip in">Du bist dabei</span>';
  else if (mine?.status === 'waiting') chip = `<span class="chip wait">Warteliste: ${posText}</span>`;
  else if (mine?.status === 'cancel') chip = '<span class="chip cancel">Abmeldung läuft</span>';
  else if (mine?.status === 'removed') chip = '<span class="chip removed">Vom Trainerteam entfernt</span>';
  else if (t.active) chip = '<span class="chip active">Nachrücken läuft</span>';

  const stats = [];
  if (t.zugesagt != null) stats.push(`<span class="stat">SpielerPlus <b>${t.zugesagt}/${t.max ?? '–'}</b></span>`);
  // Freie Plätze, auch schon vor der Freigabe ("noch nicht freigegeben")
  const freeNum = t.mode === 'manual' ? (occ && occ.guestSlots != null ? occ.free : null) : (occ ? occ.free : null);
  const freeTxt = freeNum == null ? 'Freie Plätze: <b>noch offen</b>'
    : `<b>${freeNum}</b> ${freeNum === 1 ? 'freier Platz' : 'freie Plätze'}`;
  const release = t.cancelled ? '' : (t.active ? ' · <b>freigegeben</b>'
    : ` · noch nicht freigegeben${t.fillOpenLabel ? ` (ab ${esc(t.fillOpenLabel)})` : ''}`);
  stats.push(`<span class="stat">${freeTxt}${release}</span>`);
  if (S.user) {
    stats.push(`<span class="stat">Gäste dabei <b>${inCount}</b></span>`);
    stats.push(`<span class="stat">Warteliste <b>${waitCount}</b></span>`);
  }

  let action = '';
  if (t.cancelled) {
    action = '<div class="status"><b>Dieses Training fällt aus.</b></div>';
  } else if (!S.user) {
    action = '<div class="status hint">Zum Eintragen bitte oben einloggen oder registrieren.</div>';
  } else if (!mine) {
    const can = S.user.emailVerified;
    action = `<div class="status">${t.active ? 'Freie Plätze werden sofort beim nächsten Durchlauf vergeben (alle 15 Min.).' : (t.fillOpenLabel ? `Nachrücken ab ${esc(t.fillOpenLabel)}` : 'Der Zeitpunkt fürs Nachrücken steht noch nicht fest. Eintragen geht schon.')}</div>
      <button class="btn btn-primary" data-join="${esc(t.id)}" ${can ? '' : 'disabled title="Erst E-Mail bestätigen"'}><span class="thumb">👍</span>Eintragen</button>`;
  } else if (mine.status === 'waiting') {
    action = `<div class="status">${myPos > 0 ? `Du stehst auf <b>Platz ${myPos}</b> der Warteliste${myPos > 1 ? ` – vor dir ${myPos - 1 === 1 ? 'ist 1 Gast' : `sind ${myPos - 1} Gäste`}` : ''}.` : 'Du stehst auf der Warteliste. Deinen Platz siehst du in wenigen Minuten.'}</div>
      <button class="btn btn-danger" data-leave="${esc(t.id)}">Austragen</button>`;
  } else if (mine.status === 'in') {
    action = `<div class="status"><b>Du stehst in der Teilnehmerliste.</b> Wenn du nicht kannst, trag dich bitte aus.</div>
      <button class="btn btn-danger" data-leave="${esc(t.id)}">Austragen</button>`;
  } else if (mine.status === 'cancel') {
    action = '<div class="status hint">Du wirst beim nächsten Durchlauf aus der Teilnehmerliste genommen.</div>';
  } else if (mine.status === 'removed') {
    action = `<div class="status hint">Das Trainerteam hat dich aus der Teilnehmerliste genommen.</div>
      <button class="btn btn-ghost btn-small" data-dismiss="${esc(t.id)}">Ausblenden</button>`;
  }

  const row = (r, extra = '') => `<div class="prow"><div class="avatar ${r.status === 'in' ? 'in' : ''} ${S.user && r.uid === S.user.uid ? 'me' : ''}">${esc(initials(r.name))}</div><div class="name">${esc(r.name)}</div>${extra}</div>`;
  const parts = S.isAdmin ? `<details class="parts" data-key="p-${esc(t.id)}" ${S.isAdmin ? 'open' : ''}><summary>Gäste anzeigen</summary><div class="plist">
      <h4><span>Dabei</span><span>${ins.length}</span></h4>
      ${ins.length ? ins.map((r) => row(r)).join('') : '<div class="hint">Noch keine Gäste nachgerückt.</div>'}
      <h4><span>Warteliste</span><span>${waits.length}</span></h4>
      ${waits.length ? waits.map((r, i) => row(r, `<span class="pos">${i + 1}.</span>`)).join('') : '<div class="hint">Niemand auf der Warteliste.</div>'}
    </div></details>` : '';

  return `<article class="card">
    <div class="event-head">
      <div class="event-date"><div class="wd">${esc(t.weekday || '')}.</div><div class="dm">${dm}</div></div>
      <div class="event-title">${esc(t.title || 'Training')}<div class="event-sub">${full}</div></div>
      ${chip}
    </div>
    <div class="event-times">
      <div><div class="lbl">Beginn</div><div class="val">${esc(t.start || '–')}</div></div>
      <div><div class="lbl">Ende</div><div class="val">${esc(t.end || '–')}</div></div>
      <div><div class="lbl">Nachrücken ab</div><div class="val">${t.fillOpenLabel ? esc(t.fillOpenLabel.replace(/\s*Uhr$/, '').replace(/^(\w+), /, '$1 ')) : 'offen'}</div></div>
    </div>
    <div class="event-stats">${stats.join('')}${occ && t.detailAt ? `<span class="stat-note">Stand ${new Date(ms(t.detailAt)).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr</span>` : ''}</div>
    ${parts}
    <div class="event-action">${action}</div>
  </article>`;
}

function viewProfil() {
  const p = S.profile;
  return `<section class="card card-pad">
    <h2>Profil</h2>
    <form id="f-name" novalidate>
      <div class="field"><label for="pf-name">Name</label><input id="pf-name" maxlength="40" value="${esc(p.name)}"></div>
      <p class="hint">Neue Meldungen erscheinen mit diesem Namen. Bestehende Meldungen behalten den alten Namen.</p>
      <button class="btn btn-dark" type="submit">Name speichern</button>
    </form>
    <h3>Konto</h3>
    <p>E-Mail / Benutzername: <b>${esc(S.user.email)}</b></p>
    <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-ghost" id="b-pw">Passwort ändern (Link per Mail)</button>
      <button class="btn btn-ghost" id="b-logout">Abmelden</button>
    </div>
    <details class="parts" data-key="delacc" style="margin-top:16px"><summary>Konto löschen</summary><div class="plist">
      <p class="hint">Löscht dein Konto und alle deine Meldungen. Wenn du schon in einer Teilnehmerliste stehst, wirst du dort ausgetragen.</p>
      <div class="field"><label for="del-pass">Passwort zur Bestätigung</label><input id="del-pass" type="password" autocomplete="current-password"></div>
      <button class="btn btn-danger" id="b-delacc">Konto endgültig löschen</button>
    </div></details>
  </section>`;
}

function viewHilfe() {
  const s = S.settings;
  return `<section class="card card-pad prose">
    <h2>So funktioniert's</h2>
    <ol>
      <li>Registriere dich einmal mit Name, E-Mail und Passwort und bestätige deine E-Mail-Adresse.</li>
      <li>Trag dich bei den Trainings ein, bei denen du mitspielen möchtest. Du landest auf der Warteliste – wer sich zuerst einträgt, steht weiter vorne. Kurz danach bekommst du eine Bestätigung per E-Mail mit deinem Platz.</li>
      <li>Die Mitglieder können sich bis <b>${WT[s.memberCloseDay]} ${esc(s.memberCloseTime)} Uhr</b> melden. Ab <b>${WT[s.fillDay]} ${esc(s.fillTime)} Uhr</b> rücken Gäste in Reihenfolge der Warteliste auf die freien Feldplätze nach (insgesamt ${s.fieldPlayers} Feldspieler).</li>
      <li>Wird bis zum Training noch ein Platz frei, rückt automatisch der nächste Gast nach. Die Prüfung läuft alle 15 Minuten.</li>
      <li>Rückst du nach, bekommst du eine E-Mail und wirst in die Teilnehmerliste bei SpielerPlus eingetragen (mit dem Zusatz „${esc(s.suffix)}“).</li>
      <li>E-Mails landen manchmal im Spam-Ordner oder kommen bei manchen Anbietern nicht an. Bitte auch im Spam nachsehen. Maßgeblich ist immer der Stand hier auf der Seite.</li>
      <li>Kannst du doch nicht, trag dich bitte aus, damit der Nächste nachrücken kann.</li>
    </ol>
    <p>Torhüter werden nicht über diese Seite angemeldet.</p>
    <h3>Probleme?</h3>
    <p>Passwort vergessen: auf der Startseite „Passwort vergessen?“ wählen. Bei allen anderen Fragen meldet euch beim Trainerteam.</p>
    <p class="hint">ALBATROSSE &amp; Friends, Version ${esc(VERSION)} · <a href="${esc(LANDING_URL)}" target="_blank" rel="noopener">Projektseite: ${esc(LANDING_URL.replace('https://', ''))}</a> · <a href="datenschutz.html">Datenschutz</a></p>
  </section>`;
}

function viewAdmin() {
  const s = S.settings;
  const m = S.meta;
  const dayOpts = (sel) => WT.map((w, i) => `<option value="${i}" ${+sel === i ? 'selected' : ''}>${w}</option>`).join('');
  const statusHtml = `<section class="card card-pad">
    <h2>Automatik</h2>
    ${m ? `<p>Letzter Lauf: <b>${fmtTs(m.lastRun)}</b> – <span class="${m.ok ? 'ok' : 'bad'}">${esc(m.message || '')}</span>${m.dryRun ? ' (Testlauf)' : ''}</p>
      <details class="parts" data-key="log"><summary>Protokoll</summary><pre class="log">${esc(m.log || '')}</pre></details>` : '<p class="hint">Noch kein Lauf.</p>'}
  </section>`;
  const settingsHtml = `<section class="card card-pad">
    <h2>Einstellungen</h2>
    <form id="f-settings" novalidate>
      <div class="field"><label for="s-mode">Betrieb</label><select id="s-mode">
        <option value="manual" ${s.mode !== 'auto' ? 'selected' : ''}>Halbautomatisch (ohne SpielerPlus)</option>
        <option value="auto" ${s.mode === 'auto' ? 'selected' : ''}>Vollautomatisch (mit SpielerPlus)</option></select></div>
      <label>Training (nur ohne SpielerPlus-Kalender)</label>
      <div class="row2"><div class="field"><select id="s-td">${dayOpts(s.trainingDay)}</select></div><div class="field"><input id="s-ts" type="time" value="${esc(s.trainingStart)}"></div></div>
      <div class="field"><label for="s-te">Trainingsende</label><input id="s-te" type="time" value="${esc(s.trainingEnd)}"></div>
      <div class="field"><label for="s-fp">Feldspieler pro Training (ohne Torhüter, nur vollautomatisch)</label><input id="s-fp" type="number" min="0" max="60" value="${esc(s.fieldPlayers)}"></div>
      <label>Meldeschluss Mitglieder</label>
      <div class="row2"><div class="field"><select id="s-cd">${dayOpts(s.memberCloseDay)}</select></div><div class="field"><input id="s-ct" type="time" value="${esc(s.memberCloseTime)}"></div></div>
      <label>Gäste rücken nach ab</label>
      <div class="row2"><div class="field"><select id="s-fd">${dayOpts(s.fillDay)}</select></div><div class="field"><input id="s-ft" type="time" value="${esc(s.fillTime)}"></div></div>
      <div class="field"><label for="s-sfx">Kürzel hinter dem Namen in SpielerPlus</label><input id="s-sfx" maxlength="10" value="${esc(s.suffix)}"></div>
      <p class="hint">Änderungen gelten ab dem nächsten Durchlauf (max. 15 Min.).</p>
      <button class="btn btn-dark" type="submit">Speichern</button>
    </form>
  </section>`;
  let html = `<section class="card card-pad"><h2>Meldungen</h2>
    <label class="check"><input id="a-notify" type="checkbox" checked> <span>Gast beim Löschen per Mail informieren</span></label>`;
  const list = upcoming();
  if (!list.length) html += '<p class="hint">Keine Trainings.</p>';
  for (const t of list) {
    const regs = regsFor(t.id).sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
    const st = { in: 'dabei', waiting: 'wartet', cancel: 'wird ausgetragen', removed: 'in SpielerPlus entfernt' };
    html += `<h3>${esc(t.weekday)}. ${fmtDate(t.date).full}${t.kind === 'extra' ? ` · ${esc(t.title || 'Zusatztermin')}` : ''} · ${regs.length} Meldung(en)${t.occupancy && t.occupancy.free != null ? ` · frei: ${t.occupancy.free}${t.occupancy.cappedBySp ? ' (begrenzt durch SpielerPlus-Höchstzahl)' : ''}` : ''}</h3>`;
    if (t.mode === 'manual') {
      const ins = regs.filter((r) => r.status === 'in');
      html += `<div class="row2" style="align-items:end">
        <div class="field"><label for="gs-${esc(t.id)}">Gastplätze für diesen Termin</label><input id="gs-${esc(t.id)}" type="number" min="0" max="60" value="${t.guestSlots ?? ''}" placeholder="noch offen"></div>
        <div class="field"><label for="fa-${esc(t.id)}">Gäste rücken nach ab${t.fillAt ? ' (eigener Wert)' : (t.fillDefault ? ' (Standard)' : '')}</label><input id="fa-${esc(t.id)}" type="datetime-local" value="${esc(t.fillAt || t.fillDefault || '')}"></div></div>
        <button class="btn btn-dark btn-block" data-gs="${esc(t.id)}">Speichern</button>
        ${t.kind === 'extra' && !t.fillAt ? '<p class="hint">Zusatztermin: Gäste rücken erst nach, wenn du hier einen Zeitpunkt einträgst.</p>' : ''}
        <label class="check"><input type="checkbox" data-cx="${esc(t.id)}" ${t.cancelled ? 'checked' : ''}> <span>Termin fällt aus</span></label>
        ${(() => {
          const taken = new Set(regs.map((r) => r.uid));
          const free = S.users.filter((u) => !taken.has(u.id) && !u.disabled && u.name);
          return free.length ? `<div class="row2" style="align-items:end">
            <div class="field"><label for="ad-${esc(t.id)}">Gast auf die Warteliste setzen</label><select id="ad-${esc(t.id)}"><option value="">– Gast wählen –</option>${free.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} (${esc(u.email)})</option>`).join('')}</select></div>
            <div class="field"><button class="btn btn-dark btn-block" data-aadd="${esc(t.id)}">Hinzufügen</button></div></div>` : '';
        })()}
        ${ins.length ? `<p class="hint">In SpielerPlus eintragen: <b>${ins.map((r) => esc(r.spName || r.name)).join(', ')}</b>
          <button class="btn btn-small btn-ghost" data-copy="${esc(ins.map((r) => r.spName || r.name).join('\n'))}">Namen kopieren</button></p>` : ''}`;
    }
    const emailOf = (uid) => S.users.find((u) => u.id === uid)?.email || '';
    const waitPos = (r) => waitingSorted(t.id).findIndex((x) => x.id === r.id) + 1;
    html += `<div class="alist">${regs.length ? regs.map((r) => `<div class="arow"><div class="main"><b>${esc(r.name)}</b> · ${r.status === 'waiting' ? `Warteliste Platz ${waitPos(r)}` : (st[r.status] || r.status)}<small>${esc(emailOf(r.uid))} · eingetragen ${fmtTs(r.createdAt)}</small></div>
        <div class="btns">${['waiting', 'in'].includes(r.status) ? `<button class="btn btn-small btn-danger" data-adel="${esc(r.id)}">Löschen</button>` : ''}${r.status === 'removed' ? `<button class="btn btn-small btn-ghost" data-arem="${esc(r.id)}">Entfernen</button>` : ''}</div></div>`).join('') : '<div class="hint">Keine Meldungen.</div>'}</div>`;
  }
  html += '</section><section class="card card-pad"><h2>Benutzer</h2><div class="alist">';
  const pend = { disable: 'wird gesperrt …', enable: 'wird entsperrt …', delete: 'wird gelöscht …', verify: 'wird bestätigt …' };
  html += S.users.map((u) => `<div class="arow"><div class="main"><b>${esc(u.name)}</b>${u.disabled ? ' <span class="chip removed">gesperrt</span>' : ''}<small>${esc(u.email)} · seit ${fmtTs(u.createdAt)} · ${u.emailVerified ? 'E-Mail bestätigt' : 'E-Mail nicht bestätigt'}${u.adminAction ? ` · ${pend[u.adminAction]}` : ''}</small></div>
    <div class="btns">
      ${u.emailVerified ? '' : `<button class="btn btn-small btn-ghost" data-uact="verify" data-uid="${esc(u.id)}">E-Mail bestätigen</button>`}
      <button class="btn btn-small btn-ghost" data-ureset="${esc(u.email)}">Passwort-Reset</button>
      <button class="btn btn-small btn-ghost" data-uact="${u.disabled ? 'enable' : 'disable'}" data-uid="${esc(u.id)}">${u.disabled ? 'Entsperren' : 'Sperren'}</button>
      <button class="btn btn-small btn-danger" data-uact="delete" data-uid="${esc(u.id)}">Löschen</button>
    </div></div>`).join('') || '<div class="hint">Noch keine Benutzer.</div>';
  html += '</div><p class="hint">Bestätigen, Sperren und Löschen führt die Automatik beim nächsten Durchlauf aus. „Passwort-Reset“ schickt dem Gast einen Link, mit dem er selbst ein neues Passwort setzt.</p></section>';
  // Reihenfolge: Meldungen, Benutzer, Automatik-Status, Einstellungen
  return html + statusHtml + settingsHtml;
}

// ------------------------------------------------------------------ Aktionen
function bind() {
  document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => { S.authMode = b.dataset.auth; render(); }));

  $('#f-login')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $('#l-email').value.trim(); const pw = $('#l-pass').value;
    if (!email || !pw) { $('#l-err').textContent = 'Bitte E-Mail und Passwort eingeben.'; return; }
    signInWithEmailAndPassword(auth, email, pw).catch((err) => { $('#l-err').textContent = authError(err); });
  });

  $('#f-register')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#r-name').value.replace(/\s+/g, ' ').trim();
    const email = $('#r-email').value.trim(); const pw = $('#r-pass').value;
    const err = $('#r-err');
    if (name.length < 3 || !name.includes(' ')) { err.textContent = 'Bitte Vor- und Nachnamen angeben.'; return; }
    if (!$('#r-consent').checked) { err.textContent = 'Bitte den Datenschutzhinweisen zustimmen.'; return; }
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, pw);
      await setDoc(doc(db, 'users', cred.user.uid), { name, email: cred.user.email, createdAt: serverTimestamp(), consentAt: serverTimestamp() });
      S.profile = { name, email: cred.user.email };
      await sendEmailVerification(cred.user, { url: location.href.split('#')[0] });
      toast('Registriert! Bitte bestätige jetzt deine E-Mail-Adresse.');
      render();
    } catch (x) { err.textContent = authError(x); }
  });

  $('#f-reset')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = $('#p-email').value.trim();
    if (!email) { $('#p-err').textContent = 'Bitte E-Mail eingeben.'; return; }
    sendPasswordResetEmail(auth, email)
      .then(() => { toast('Falls es ein Konto gibt, ist der Link unterwegs.'); S.authMode = 'login'; render(); })
      .catch((x) => { $('#p-err').textContent = authError(x); });
  });

  $('#f-profile-new')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#n-name').value.replace(/\s+/g, ' ').trim();
    if (name.length < 3 || !name.includes(' ')) { $('#n-err').textContent = 'Bitte Vor- und Nachnamen angeben.'; return; }
    if (!$('#n-consent').checked) { $('#n-err').textContent = 'Bitte den Datenschutzhinweisen zustimmen.'; return; }
    run(async () => {
      await setDoc(doc(db, 'users', S.user.uid), { name, email: S.user.email, createdAt: serverTimestamp(), consentAt: serverTimestamp() });
      S.profile = { name, email: S.user.email };
    }, 'Gespeichert');
  });

  $('#b-logout')?.addEventListener('click', () => signOut(auth).then(() => { location.hash = '#termine'; }));
  $('#b-logout2')?.addEventListener('click', () => signOut(auth));
  $('#b-resend')?.addEventListener('click', () => run(() => sendEmailVerification(S.user, { url: location.href.split('#')[0] }), 'Mail ist unterwegs.'));
  $('#b-verified')?.addEventListener('click', () => run(async () => {
    await S.user.reload(); await S.user.getIdToken(true);
    S.user = auth.currentUser;
    toast(S.user.emailVerified ? 'Danke, E-Mail bestätigt!' : 'Noch nicht bestätigt – bitte den Link in der Mail öffnen.');
  }));
  $('#b-pw')?.addEventListener('click', () => run(() => sendPasswordResetEmail(auth, S.user.email), 'Link zum Ändern ist per Mail unterwegs.'));

  $('#f-name')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#pf-name').value.replace(/\s+/g, ' ').trim();
    if (name.length < 3 || !name.includes(' ')) { toast('Bitte Vor- und Nachnamen angeben.'); return; }
    run(async () => { await updateDoc(doc(db, 'users', S.user.uid), { name }); S.profile.name = name; }, 'Name gespeichert');
  });

  $('#b-delacc')?.addEventListener('click', () => {
    const pw = $('#del-pass').value;
    if (!pw) { toast('Bitte Passwort eingeben.'); return; }
    if (!confirm('Konto und alle Meldungen wirklich löschen?')) return;
    run(async () => {
      const u = auth.currentUser;
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, pw));
      for (const r of S.regs.filter((x) => x.uid === u.uid)) {
        if (['waiting', 'removed'].includes(r.status)) await deleteDoc(doc(db, 'registrations', r.id));
        else if (r.status === 'in') await updateDoc(doc(db, 'registrations', r.id), { status: 'cancel', cancelledBy: 'self', notify: false });
      }
      await deleteDoc(doc(db, 'users', u.uid));
      await deleteUser(u);
      location.hash = '#termine';
    }, 'Dein Konto wurde gelöscht.');
  });

  document.querySelectorAll('[data-join]').forEach((b) => b.addEventListener('click', () => {
    const tid = b.dataset.join;
    run(async () => {
      // Anmeldedaten auffrischen: Nach einer Bestätigung (Link oder durch den Admin) kennt der
      // gespeicherte Login die bestätigte E-Mail sonst erst nach bis zu einer Stunde.
      await S.user.reload();
      await S.user.getIdToken(true);
      if (!auth.currentUser.emailVerified) throw new Error('Deine E-Mail-Adresse ist noch nicht bestätigt. Bitte den Link aus der Bestätigungsmail öffnen oder beim Trainerteam melden.');
      if (!S.profile || !S.profile.name) throw new Error('Dein Profil fehlt. Bitte einmal aus- und wieder einloggen.');
      await setDoc(doc(db, 'registrations', `${tid}_${S.user.uid}`), {
        trainingId: tid, uid: S.user.uid, name: S.profile.name, status: 'waiting', createdAt: serverTimestamp(),
      });
    }, 'Du stehst auf der Warteliste. Eine Bestätigung kommt per E-Mail (ggf. im Spam nachsehen).');
  }));

  document.querySelectorAll('[data-aadd]').forEach((b) => b.addEventListener('click', () => {
    const tid = b.dataset.aadd;
    const uid = document.getElementById(`ad-${tid}`)?.value;
    const u = S.users.find((x) => x.id === uid);
    if (!u) { toast('Bitte zuerst einen Gast wählen.'); return; }
    run(() => setDoc(doc(db, 'registrations', `${tid}_${uid}`), {
      trainingId: tid, uid, name: u.name, status: 'waiting', createdAt: serverTimestamp(), addedBy: 'admin',
    }), `${u.name} steht auf der Warteliste.`);
  }));

  document.querySelectorAll('[data-leave]').forEach((b) => b.addEventListener('click', () => {
    const r = myReg(b.dataset.leave);
    if (!r) return;
    if (r.status === 'waiting') { run(() => deleteDoc(doc(db, 'registrations', r.id)), 'Ausgetragen.'); return; }
    if (!confirm('Wirklich austragen? Dein Platz geht an den nächsten Gast.')) return;
    run(() => updateDoc(doc(db, 'registrations', r.id), { status: 'cancel', cancelledBy: 'self', notify: false }), 'Du wirst ausgetragen.');
  }));

  document.querySelectorAll('[data-dismiss]').forEach((b) => b.addEventListener('click', () => {
    const r = myReg(b.dataset.dismiss);
    if (r) run(() => deleteDoc(doc(db, 'registrations', r.id)));
  }));

  // Admin
  $('#f-settings')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fp = parseInt($('#s-fp').value, 10);
    if (!(fp >= 0 && fp <= 60)) { toast('Feldspieler: Zahl zwischen 0 und 60.'); return; }
    const data = {
      fieldPlayers: fp,
      memberCloseDay: +$('#s-cd').value, memberCloseTime: $('#s-ct').value || '20:00',
      fillDay: +$('#s-fd').value, fillTime: $('#s-ft').value || '22:00',
      suffix: $('#s-sfx').value.trim(),
      mode: $('#s-mode').value === 'auto' ? 'auto' : 'manual',
      trainingDay: +$('#s-td').value, trainingStart: $('#s-ts').value || '22:30', trainingEnd: $('#s-te').value || '23:30',
    };
    run(() => setDoc(doc(db, 'settings', 'main'), data), 'Einstellungen gespeichert');
  });

  document.querySelectorAll('[data-gs]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.gs;
    const raw = document.getElementById(`gs-${id}`).value.trim();
    const v = raw === '' ? null : parseInt(raw, 10);
    if (v !== null && !(v >= 0 && v <= 60)) { toast('Gastplätze: Zahl zwischen 0 und 60.'); return; }
    const fa = (document.getElementById(`fa-${id}`)?.value || '').slice(0, 16);
    const tr = S.trainings.find((x) => x.id === id) || {};
    // Standardwert unverändert gelassen oder Feld geleert = kein eigener Wert
    const fillAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fa) && fa !== tr.fillDefault ? fa : null;
    const data = { guestSlots: v };
    if ((tr.fillAt || null) !== fillAt) data.fillAt = fillAt; // nur senden, wenn geändert
    run(() => updateDoc(doc(db, 'trainings', id), data), 'Gespeichert – gilt ab dem nächsten Durchlauf.');
  }));
  document.querySelectorAll('[data-cx]').forEach((c) => c.addEventListener('change', () => {
    run(() => updateDoc(doc(db, 'trainings', c.dataset.cx), { cancelled: c.checked }), c.checked ? 'Training als ausgefallen markiert.' : 'Training findet statt.');
  }));
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Namen kopiert.'), () => toast('Kopieren nicht möglich.'));
  }));
  document.querySelectorAll('[data-adel]').forEach((b) => b.addEventListener('click', () => {
    const r = S.regs.find((x) => x.id === b.dataset.adel);
    if (!r || !confirm(`Meldung von ${r.name} löschen?`)) return;
    const notify = !!$('#a-notify')?.checked;
    run(() => updateDoc(doc(db, 'registrations', r.id), { status: 'cancel', cancelledBy: 'admin', notify }), 'Wird beim nächsten Durchlauf gelöscht.');
  }));
  document.querySelectorAll('[data-arem]').forEach((b) => b.addEventListener('click', () => {
    run(() => deleteDoc(doc(db, 'registrations', b.dataset.arem)));
  }));
  document.querySelectorAll('[data-ureset]').forEach((b) => b.addEventListener('click', () => {
    run(() => sendPasswordResetEmail(auth, b.dataset.ureset), `Reset-Link an ${b.dataset.ureset} geschickt.`);
  }));
  document.querySelectorAll('[data-uact]').forEach((b) => b.addEventListener('click', () => {
    const u = S.users.find((x) => x.id === b.dataset.uid);
    const a = b.dataset.uact;
    const txt = { disable: 'sperren', enable: 'entsperren', delete: 'mit allen Meldungen löschen', verify: '– E-Mail-Adresse als bestätigt markieren' }[a];
    if (!u || !confirm(`${u.name} ${txt}?`)) return;
    run(() => updateDoc(doc(db, 'users', u.id), { adminAction: a }), 'Wird beim nächsten Durchlauf ausgeführt.');
  }));
}

render();
