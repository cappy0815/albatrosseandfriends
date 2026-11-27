// Browser-Test gegen einen nachgebauten SpielerPlus-Server.
// Läuft nur, wenn Chromium für Playwright installiert ist.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { chromium } = require('playwright');
const { createMock } = require('./mockserver');

const hasBrowser = (() => { try { return fs.existsSync(chromium.executablePath()); } catch { return false; } })();

test('Login, Termine, Gast eintragen und entfernen', { skip: !hasBrowser }, async () => {
  const { server, state } = createMock();
  await new Promise((r) => server.listen(0, r));
  process.env.SP_BASE = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve('../spielerplus')];
  const { SpielerPlus } = require('../spielerplus');
  const sp = new SpielerPlus({ email: 'admin@test.de', password: 'geheim', shotDir: '/tmp/af-shots', log: () => {} });
  try {
    await sp.start();
    await sp.login();
    const list = await sp.listTrainings();
    assert.equal(list.length, 2);

    let part = await sp.openParticipation('79849565');
    assert.equal(part.members.length, 17);
    assert.equal(part.guests.length, 1);

    const add = await sp.addGuest('79849565', 'Max Muster (A&F)');
    assert.ok(add.ok, 'Gast sollte eingetragen sein');
    assert.equal(state.guests.length, 2);

    const g = add.part.guests.find((x) => x.name === 'Max Muster (A&F)');
    const rem = await sp.removeGuest('79849565', g.guestId, g.name);
    assert.ok(rem.ok, 'Gast sollte entfernt sein');
    assert.equal(state.guests.length, 1);
  } finally {
    await sp.stop();
    server.close();
  }
});

test('Falsches Passwort wird erkannt', { skip: !hasBrowser }, async () => {
  const { server } = createMock();
  await new Promise((r) => server.listen(0, r));
  process.env.SP_BASE = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve('../spielerplus')];
  const { SpielerPlus } = require('../spielerplus');
  const sp = new SpielerPlus({ email: 'admin@test.de', password: 'falsch', shotDir: '/tmp/af-shots', log: () => {} });
  try {
    await sp.start();
    await assert.rejects(() => sp.login(), /Login bei SpielerPlus fehlgeschlagen/);
  } finally {
    await sp.stop();
    server.close();
  }
});
