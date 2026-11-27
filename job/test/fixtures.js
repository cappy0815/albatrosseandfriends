// Nachgebaute SpielerPlus-Ausschnitte (Struktur wie die echte Seite, Namen erfunden).

const eventList = `
<div id="events" class="event-list">
 <div class="last-week">Nächste Woche</div>
 <div class="list event"><div class="panel" id="event-training-79849565">
  <div class="panel-heading light"><a class="event-header-border" href="/training/view?id=79849565"></a>
   <div class="panel-heading-info"><div class="panel-title">Di.</div><div class="panel-subtitle">01.12</div></div>
   <div class="panel-heading-text"><div class="panel-title">Albatrosse - Training</div></div></div>
  <div class="panel-content"><div class="event-time">
   <div class="col-xs-4"><div class="event-time-item"><div class="event-time-label">Treffen</div><div class="event-time-value">-:-</div></div></div>
   <div class="col-xs-4"><div class="event-time-item"><div class="event-time-label">Beginn</div><div class="event-time-value">22:30</div></div></div>
   <div class="col-xs-4"><div class="event-time-item"><div class="event-time-label">Ende</div><div class="event-time-value">23:30 </div></div></div>
  </div><div class="list-item small event-info"><p class="line-clamp"> K6<br> 20+2 Teilnehmer </p></div></div>
  <div class="participation-flex"><div class="participation-widget"><div class="btn-group participation-widget-buttons">
   <button type="button" class="participation-button" title="Zugesagt"><div class="participation-number">18/22</div></button>
   <button type="button" class="participation-button" title="Unsicher"><div class="participation-number">0</div></button>
   <button type="button" class="participation-button" title="Absagen / Abwesend"><div class="participation-number">5</div></button>
  </div></div><button type="button" class="participants-button" title="Teilnehmer anzeigen"></button></div>
 </div></div>
 <div class="list event"><div class="panel" id="event-game-123">
  <div class="panel-heading-info"><div class="panel-title">Sa.</div><div class="panel-subtitle">05.12</div></div>
  <div class="panel-heading-text"><div class="panel-title">Spiel</div></div></div></div>
 <div class="list event"><div class="panel" id="event-training-79849567">
  <div class="panel-heading-info"><div class="panel-title">Di.</div><div class="panel-subtitle">08.12</div></div>
  <div class="panel-heading-text"><div class="panel-title">Albatrosse - Training</div></div>
  <div class="event-time-item"><div class="event-time-label">Beginn</div><div class="event-time-value">22:30</div></div>
  <div class="event-time-item"><div class="event-time-label">Ende</div><div class="event-time-value">23:30</div></div>
  <button type="button" class="participation-button" title="Zugesagt"><div class="participation-number">19/22</div></button>
 </div></div>
</div>`;

function member(id, name) {
  return `<div class="participation-list-user"><a class="participation-list-user-photo" href="/user/view?id=${id}"></a>
   <div class="participation-list-user-infos"><div class="participation-list-user-name">${name}</div></div></div><script></script>`;
}
function guest(id, name) {
  return `<div id="guest-${id}" class="participation-list-user premium"><div class="participation-list-user-infos">
   <div class="participation-list-user-name"> ${name} (Gastspieler) </div></div>
   <div class="participation-list-user-value"><button type="button" title="Gastspieler entfernen" onclick="deleteGuest(${id})">Löschen</button></div></div>`;
}

function modal({ members, guests, goalies, max = 22 }) {
  const total = members.length + guests.length;
  return `<div class="classic-modal modal in" id="participation-modal"><div class="modal-body"><div class="participation-group" id="lists">
   <div class="participation-list"><h4 class="participation-list-header" data-target="#99-parti-collapse">Noch nicht zu/abgesagt <span class="pull-right participation-list-header-number">3</span></h4>
    <div class="collapse in" id="99-parti-collapse"><div class="participants-number"><div><small>2 Torhüter<span class="divide">-</span></small></div></div>${member(9, 'Nicht Gemeldet')}</div></div>
   <div class="participation-list"><h4 class="participation-list-header" data-target="#1-parti-collapse">Zugesagt <span class="pull-right participation-list-header-number">${total}/${max}</span></h4>
    <div class="collapse in" id="1-parti-collapse">
     <div class="participants-number"><div><small>${members.length} Spieler<span class="divide">-</span></small></div><div><small>${goalies} Torhüter<span class="divide">-</span></small></div><div><small>${guests.length} Gastspieler <span class="divide">-</span></small></div></div>
     ${members.map((n, i) => member(100 + i, n)).join('')}
     ${guests.map((n, i) => guest(5000 + i, n)).join('')}
     <div id="create-guest-panel" class="participation-list-user"><div class="add-guest"><div class="placeholder">Gastspieler hinzufügen</div>
      <input type="text" id="create-guest" maxlength="50" placeholder="Name des Gastspielers"><button type="button" title="Gastspieler hinzufügen">Hinzufügen</button></div></div>
    </div></div>
   <div class="participation-list"><h4 class="participation-list-header" data-target="#0-parti-collapse">Absagen / Abwesend <span class="pull-right participation-list-header-number">1</span></h4>
    <div class="collapse in" id="0-parti-collapse">${member(77, 'Abgesagt Person')}</div></div>
  </div></div></div>`;
}

module.exports = { eventList, modal };
