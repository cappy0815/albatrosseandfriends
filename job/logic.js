// Reine Rechenlogik ohne Browser und Datenbank, damit sie testbar ist.

const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Name, unter dem ein Gast in SpielerPlus eingetragen wird (max. 50 Zeichen). */
function spName(name, suffix) {
  const sfx = String(suffix || '').trim();
  const base = String(name || '').replace(/\s+/g, ' ').trim();
  const max = 50 - (sfx ? sfx.length + 1 : 0);
  return (sfx ? `${base.slice(0, max).trim()} ${sfx}` : base.slice(0, 50));
}

function isPlaceholder(guestName) {
  return /platzhalter/i.test(guestName || '');
}

/**
 * Belegung der Feldplätze aus der Teilnehmerliste.
 * Feldspieler = zugesagte Mitglieder ohne Rolle Torhüter + alle Gäste außer Platzhaltern.
 */
function occupancy(part, fieldPlayers) {
  const fieldMembers = Math.max(0, part.members.length - (part.goalies || 0));
  const realGuests = part.guests.filter((g) => !isPlaceholder(g.name));
  const placeholders = part.guests.length - realGuests.length;
  const used = fieldMembers + realGuests.length;
  let free = Math.max(0, fieldPlayers - used);
  // Nie über die in SpielerPlus eingestellte Höchstzahl hinaus eintragen
  // (z. B. wenn 2 Torhüter zugesagt haben, der Platzhalter aber noch drin ist).
  const total = part.members.length + part.guests.length;
  const spFree = part.max ? Math.max(0, part.max - total) : null;
  const cappedBySp = spFree !== null && spFree < free;
  if (cappedBySp) free = spFree;
  return {
    fieldMembers,
    goalies: part.goalies || 0,
    guests: realGuests.length,
    placeholders,
    used,
    free,
    cappedBySp,
  };
}

function findGuest(part, name) {
  const n = norm(name);
  return part.guests.find((g) => norm(g.name) === n) || null;
}

/** Wartende in Anmeldereihenfolge. createdAt: Firestore-Timestamp oder Date/Zahl. */
function waitingInOrder(regs) {
  const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : +new Date(t || 0));
  return regs
    .filter((r) => r.status === 'waiting')
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || String(a.uid).localeCompare(String(b.uid)));
}

/** Öffentliche Kennzahlen der Warteliste (ohne Namen): Reihenfolge nur als UIDs. */
function queueInfo(regs) {
  const live = regs.filter((r) => r.status !== 'deleted');
  return {
    queue: waitingInOrder(live).map((r) => r.uid),
    inCount: live.filter((r) => r.status === 'in').length,
    waitingCount: live.filter((r) => r.status === 'waiting').length,
  };
}

module.exports = { norm, spName, isPlaceholder, occupancy, findGuest, waitingInOrder, queueInfo };
