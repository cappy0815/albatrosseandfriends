// Parser für SpielerPlus-Seiten. Beide Funktionen sind in sich geschlossen,
// damit Playwright sie per page.evaluate() direkt im Browser ausführen kann.
// Aufbau abgeleitet aus der echten Seite (Stand 27.11.2026):
//  - Terminliste /events: div.panel#event-training-<ID>
//  - Teilnehmer-Modal: #1-parti-collapse = "Zugesagt", Gäste = div#guest-<ID>

/** Terminliste lesen: nur Trainings. */
function parseEventList(root) {
  root = root || document;
  const out = [];
  root.querySelectorAll('div.panel[id^="event-training-"]').forEach((p) => {
    const id = p.id.replace('event-training-', '');
    const txt = (sel) => (p.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
    const times = {};
    p.querySelectorAll('.event-time-item').forEach((it) => {
      const label = (it.querySelector('.event-time-label')?.textContent || '').trim();
      const value = (it.querySelector('.event-time-value')?.textContent || '').trim();
      times[label] = value;
    });
    const zug = txt('button[title="Zugesagt"] .participation-number');
    const zm = /(\d+)\s*\/\s*(\d+)/.exec(zug);
    out.push({
      id,
      dayMonth: txt('.panel-heading-info .panel-subtitle'),
      weekday: txt('.panel-heading-info .panel-title'),
      title: txt('.panel-heading-text .panel-title'),
      start: times['Beginn'] || '',
      end: times['Ende'] || '',
      meet: times['Treffen'] || '',
      info: txt('.event-info'),
      zugesagt: zm ? +zm[1] : (zug ? +zug : null),
      max: zm ? +zm[2] : null,
    });
  });
  return out;
}

/** Teilnehmer-Modal lesen: Block "Zugesagt". */
function parseParticipation(root) {
  root = root || document;
  const col = (root.getElementById ? root.getElementById('1-parti-collapse') : root.querySelector('[id="1-parti-collapse"]'));
  if (!col) return { ok: false, error: 'Block "Zugesagt" nicht gefunden' };

  const header = root.querySelector('[data-target="#1-parti-collapse"] .participation-list-header-number');
  const hm = /(\d+)\s*\/\s*(\d+)/.exec(header?.textContent || '');

  const roles = {};
  col.querySelectorAll('.participants-number small').forEach((s) => {
    const t = s.textContent.replace(/\s+/g, ' ').replace(/-\s*$/, '').trim();
    const m = /^(\d+)\s+(.+)$/.exec(t);
    if (m) roles[m[2].trim()] = +m[1];
  });

  const members = [];
  const guests = [];
  col.querySelectorAll('.participation-list-user').forEach((u) => {
    if (u.id === 'create-guest-panel') return;
    const name = (u.querySelector('.participation-list-user-name')?.textContent || '')
      .replace(/\s+/g, ' ').trim();
    if (u.id && u.id.startsWith('guest-')) {
      guests.push({
        guestId: u.id.replace('guest-', ''),
        name: name.replace(/\s*\(Gastspieler\)\s*$/, '').trim(),
      });
    } else {
      const href = u.querySelector('a[href*="/user/view"]')?.getAttribute('href') || '';
      const m = /id=(\d+)/.exec(href);
      members.push({ userId: m ? m[1] : null, name });
    }
  });

  return {
    ok: true,
    zugesagt: hm ? +hm[1] : members.length + guests.length,
    max: hm ? +hm[2] : null,
    goalies: roles['Torhüter'] || 0,
    roles,
    members,
    guests,
    canAddGuest: !!root.querySelector('#create-guest'),
  };
}

if (typeof module !== 'undefined') module.exports = { parseEventList, parseParticipation };
