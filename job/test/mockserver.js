// Minimaler Nachbau von SpielerPlus für den Browser-Test der Automatik.
const http = require('http');
const F = require('./fixtures');

function createMock() {
  const state = {
    loggedIn: false,
    guests: [{ id: 5165367, name: 'Platzhalter Goalie #2' }],
    members: Array.from({ length: 17 }, (_, i) => `Mitglied ${i + 1}`),
    nextId: 6000,
  };
  const page = (body, extra = '') => `<!doctype html><html><head><meta charset="utf-8"></head><body>
    <div id="cookie"><button onclick="this.parentNode.remove()">Konfigurieren</button><button onclick="this.parentNode.remove()">Okay - einverstanden</button></div>
    ${body}${extra}</body></html>`;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, html, headers = {}) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(html); };
    if (url.pathname === '/site/login' && req.method === 'POST') {
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => {
        const p = new URLSearchParams(b);
        if (p.get('email') === 'admin@test.de' && p.get('password') === 'geheim') {
          state.loggedIn = true; return send(302, '', { location: '/dashboard/index' });
        }
        return send(302, '', { location: '/site/login' });
      });
      return;
    }
    if (url.pathname === '/site/login') {
      return send(200, page(`<form method="post" action="/site/login"><label>E-Mail<input type="email" name="email"></label>
        <label>Passwort<input type="password" name="password"></label><button type="submit">Einloggen</button></form>`));
    }
    if (!state.loggedIn) return send(302, '', { location: '/site/login' });
    if (url.pathname === '/dashboard/index') return send(200, page('Dashboard'));
    if (url.pathname === '/events') return send(200, page(F.eventList));
    if (url.pathname === '/api/guest' && req.method === 'POST') {
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => {
        const j = JSON.parse(b);
        if (j.action === 'add') state.guests.push({ id: state.nextId++, name: j.name });
        if (j.action === 'del') state.guests = state.guests.filter((g) => g.id !== j.id);
        send(200, 'ok');
      });
      return;
    }
    if (url.pathname === '/training/view') {
      const modal = F.modal({ members: state.members, guests: [], goalies: 2 })
        .replace('<div id="create-guest-panel"', state.guests.map((g) => `<div id="guest-${g.id}" class="participation-list-user premium"><div class="participation-list-user-infos"><div class="participation-list-user-name"> ${g.name} (Gastspieler) </div></div><div class="participation-list-user-value"><button type="button" title="Gastspieler entfernen" onclick="deleteGuest(${g.id})">Löschen</button></div></div>`).join('') + '<div id="create-guest-panel"')
        .replace(/>\d+\/22</, `>${state.members.length + state.guests.length}/22<`);
      const script = `<script>
        function showModal(){ document.getElementById('m').innerHTML = ${JSON.stringify(modal).replace(/<\//g, "<\\/")};
          document.querySelector('#create-guest-panel button').onclick = async function(){
            await fetch('/api/guest',{method:'POST',body:JSON.stringify({action:'add',name:document.getElementById('create-guest').value})}); };
        }
        async function deleteGuest(id){ if(!confirm('Wirklich löschen?')) return;
          await fetch('/api/guest',{method:'POST',body:JSON.stringify({action:'del',id})}); }
      </script>`;
      return send(200, page(`<h1>Training</h1><button type="button" title="Teilnehmer anzeigen" onclick="showModal()">T</button><div id="m"></div>`, script));
    }
    send(404, 'nicht gefunden');
  });
  return { server, state };
}

module.exports = { createMock };
