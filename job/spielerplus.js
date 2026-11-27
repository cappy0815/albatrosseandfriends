// Steuerung der SpielerPlus-Weboberfläche per Playwright (es gibt keine
// offizielle API). Arbeitet ausschließlich über die normale Admin-Oberfläche.

const { chromium } = require('playwright');
const { parseEventList, parseParticipation } = require('./parse');
const { norm } = require('./logic');

const BASE = process.env.SP_BASE || 'https://www.spielerplus.de';

class SpielerPlus {
  constructor({ email, password, team, shotDir = 'screenshots', log = console.log }) {
    this.email = email;
    this.password = password;
    this.team = team;
    this.shotDir = shotDir;
    this.log = log;
  }

  async start() {
    // Auf dem Raspberry Pi den Chromium aus dem System nutzen (CHROMIUM_PATH=/usr/bin/chromium)
    const opts = { headless: true };
    if (process.env.CHROMIUM_PATH) opts.executablePath = process.env.CHROMIUM_PATH;
    this.browser = await chromium.launch(opts);
    this.context = await this.browser.newContext({
      locale: 'de-DE',
      timezoneId: 'Europe/Berlin',
      viewport: { width: 1280, height: 900 },
    });
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(30000);
    // Native Bestätigungsdialoge (z. B. "Wirklich löschen?") bestätigen
    this.page.on('dialog', (d) => d.accept().catch(() => {}));
  }

  async stop() {
    await this.browser?.close().catch(() => {});
  }

  async shot(name) {
    try {
      const fs = require('fs');
      fs.mkdirSync(this.shotDir, { recursive: true });
      await this.page.screenshot({ path: `${this.shotDir}/${Date.now()}-${name}.png`, fullPage: true });
    } catch { /* egal */ }
  }

  /** Cookie-Banner: möglichst nur notwendige Cookies, sonst ausblenden. */
  async dismissCookies() {
    const p = this.page;
    const tries = [
      /nur notwendige/i, /alle ablehnen/i, /^ablehnen$/i, /auswahl speichern/i,
    ];
    for (const re of tries) {
      const b = p.getByRole('button', { name: re }).first();
      if (await b.isVisible().catch(() => false)) {
        await b.click().catch(() => {});
        await p.waitForTimeout(500);
        return;
      }
    }
    // Über "Konfigurieren" ohne Zustimmung speichern
    const conf = p.getByRole('button', { name: /konfigurieren/i }).first();
    if (await conf.isVisible().catch(() => false)) {
      await conf.click().catch(() => {});
      await p.waitForTimeout(800);
      for (const re of [/auswahl speichern/i, /speichern/i, /ablehnen/i]) {
        const b = p.getByRole('button', { name: re }).first();
        if (await b.isVisible().catch(() => false)) {
          await b.click().catch(() => {});
          await p.waitForTimeout(500);
          return;
        }
      }
    }
  }

  async login() {
    const p = this.page;
    await p.goto(`${BASE}/site/login`, { waitUntil: 'domcontentloaded' });
    await this.dismissCookies();
    if (!/\/site\/login/.test(p.url())) return; // schon eingeloggt
    const email = p.locator('input[type="email"], input[name*="email" i]').first();
    if (!(await email.isVisible({ timeout: 15000 }).catch(() => false))) {
      // Diagnose: was zeigt die Seite stattdessen? (keine Zugangsdaten im Text)
      await this.shot('login-seite');
      const title = await p.title().catch(() => '');
      const body = (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      throw new Error(`Login-Formular nicht gefunden. URL: ${p.url()} | Titel: ${title} | Text: ${body}`);
    }
    const pass = p.locator('input[type="password"]').first();
    await email.fill(this.email);
    await pass.fill(this.password);
    await Promise.all([
      p.waitForLoadState('domcontentloaded'),
      p.getByRole('button', { name: /einloggen/i }).last().click(),
    ]);
    await p.waitForTimeout(1500);
    if (/select-team/.test(p.url())) await this.selectTeam();
    if (/\/site\/login/.test(p.url())) {
      await this.shot('login-fehlgeschlagen');
      throw new Error('Login bei SpielerPlus fehlgeschlagen (Zugangsdaten oder Schutzprüfung).');
    }
    this.log('SpielerPlus: eingeloggt');
  }

  async selectTeam() {
    const p = this.page;
    if (!this.team) throw new Error('Mehrere Teams vorhanden: Secret SP_TEAM (Teamname) setzen.');
    const t = p.getByText(this.team, { exact: false }).first();
    await Promise.all([p.waitForLoadState('domcontentloaded'), t.click()]);
    await p.waitForTimeout(1500);
  }

  async listTrainings() {
    const p = this.page;
    await p.goto(`${BASE}/events`, { waitUntil: 'domcontentloaded' });
    if (/\/site\/login/.test(p.url())) await this.login().then(() => p.goto(`${BASE}/events`));
    if (/select-team/.test(p.url())) { await this.selectTeam(); await p.goto(`${BASE}/events`); }
    await p.waitForSelector('#events', { timeout: 20000 });
    return p.evaluate(parseEventList);
  }

  /** Trainingsseite öffnen und Teilnehmerliste lesen. */
  async openParticipation(trainingId) {
    const p = this.page;
    await p.goto(`${BASE}/training/view?id=${trainingId}`, { waitUntil: 'domcontentloaded' });
    const btn = p.locator('button[title="Teilnehmer anzeigen"]').first();
    await btn.click();
    await p.waitForSelector('#participation-modal [id="1-parti-collapse"]', { state: 'attached', timeout: 20000 });
    await p.waitForTimeout(500);
    const res = await p.evaluate(parseParticipation);
    if (!res.ok) { await this.shot(`teilnehmer-${trainingId}`); throw new Error(res.error); }
    return res;
  }

  async addGuest(trainingId, name) {
    const p = this.page;
    const ph = p.locator('#create-guest-panel .placeholder');
    if (await ph.isVisible().catch(() => false)) await ph.click().catch(() => {});
    await p.locator('#create-guest').fill(name);
    await p.locator('#create-guest-panel button[title="Gastspieler hinzufügen"]').click({ force: true });
    await p.waitForTimeout(2500);
    // Neu laden und prüfen, ob der Gast wirklich drin ist
    const part = await this.openParticipation(trainingId);
    const found = part.guests.find((g) => norm(g.name) === norm(name));
    if (!found) { await this.shot(`gast-nicht-eingetragen-${trainingId}`); }
    return { ok: !!found, part };
  }

  async removeGuest(trainingId, guestId, name) {
    const p = this.page;
    const b = p.locator(`#guest-${guestId} button[title="Gastspieler entfernen"]`);
    await b.click();
    await p.waitForTimeout(1500);
    // Falls SpielerPlus eine eigene Rückfrage (kein Browser-Dialog) zeigt
    for (const re of [/^ja/i, /^löschen$/i, /^ok$/i, /bestätigen/i, /entfernen/i]) {
      const c = p.locator('.modal.in, .modal.show, .swal2-popup, [role="dialog"]')
        .getByRole('button', { name: re }).last();
      if (await c.isVisible().catch(() => false)) { await c.click().catch(() => {}); await p.waitForTimeout(1500); break; }
    }
    const part = await this.openParticipation(trainingId);
    const still = part.guests.find((g) => g.guestId === String(guestId) || norm(g.name) === norm(name));
    if (still) await this.shot(`gast-nicht-entfernt-${trainingId}`);
    return { ok: !still, part };
  }
}

module.exports = { SpielerPlus };
