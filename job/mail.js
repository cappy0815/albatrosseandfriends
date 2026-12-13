// E-Mail-Versand über ein Gmail-Konto mit App-Passwort.

const nodemailer = require('nodemailer');

const SITE = process.env.SITE_URL || 'https://cappy0815.github.io/albatrosseandfriends/';

function createMailer({ user, pass, fromName = 'ALBATROSSE & Friends', dry = false, log = console.log }) {
  const transport = user && pass
    ? nodemailer.createTransport({ service: 'gmail', auth: { user, pass } })
    : null;

  async function send(to, subject, text) {
    if (!to) return false;
    if (dry || !transport) {
      log(`[Mail${dry ? ' (Testlauf)' : ' (kein Mailkonto)'}] an ${to}: ${subject}`);
      return false;
    }
    await transport.sendMail({ from: `"${fromName}" <${user}>`, to, subject, text });
    log(`Mail an ${to}: ${subject}`);
    return true;
  }

  const footer = `\n\nDeine Übersicht: ${SITE}\n\nSportliche Grüße\nALBATROSSE & Friends\n\n(Diese Mail wurde automatisch verschickt.)`;

  return {
    send,
    adminTodo: (to, termin, lines) => send(to,
      `SpielerPlus nachtragen: Training ${termin}`,
      `Hallo,\n\nbitte in SpielerPlus beim Training am ${termin} nachtragen:\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\n(„Gastspieler hinzufügen“ bzw. beim Gast auf „Löschen“)${footer}`),
    warteliste: (to, name, termin, pos, fillLabel, byAdmin = false) => send(to,
      `Warteliste: ${termin}`,
      `Hallo ${name},\n\n${byAdmin ? `Du stehst auf der Warteliste für die Albatrosse am ${termin}, aktuell auf Platz ${pos}.` : `danke für deine Anmeldung! Für den Termin am ${termin} stehst du auf der Warteliste, aktuell auf Platz ${pos}.`}\n\n${fillLabel ? `Gäste rücken ab ${fillLabel} in Anmeldereihenfolge nach, sobald Plätze frei sind.` : 'Wann Gäste nachrücken, steht noch nicht fest.'} Wenn du dabei bist, bekommst du eine weitere Mail.\n\nFalls du doch nicht kannst, trag dich bitte auf der Seite wieder aus.${footer}`),
    neueMeldung: (to, name, email, termin, pos, byAdmin = false) => send(to,
      `Neue Gast-Anmeldung: ${name} (${termin})`,
      `Hallo,\n\n${name}${email ? ` (${email})` : ''} ${byAdmin ? 'wurde von einem Admin' : 'hat sich'} für den Termin am ${termin} eingetragen und steht auf der Warteliste auf Platz ${pos}.${footer}`),
    neuerGast: (to, name, email) => send(to,
      `Neuer Gast registriert: ${name}`,
      `Hallo,\n\n${name}${email ? ` (${email})` : ''} hat sich bei ALBATROSSE & Friends als Gast registriert.${footer}`),
    nachgerueckt: (to, name, termin) => send(to,
      `Du bist dabei: Training ${termin}`,
      `Hallo ${name},\n\ngute Nachrichten: Du bist für das Training am ${termin} von der Warteliste nachgerückt und stehst jetzt in der Teilnehmerliste.\n\nFalls du doch nicht kannst, trag dich bitte auf der Seite wieder aus, damit der nächste Gast nachrücken kann.${footer}`),
    entferntDurchTrainer: (to, name, termin) => send(to,
      `Änderung: Training ${termin}`,
      `Hallo ${name},\n\ndu wurdest vom Trainerteam aus der Teilnehmerliste für das Training am ${termin} entfernt. Bei Fragen melde dich bitte direkt beim Trainerteam.${footer}`),
    ausgetragenDurchAdmin: (to, name, termin) => send(to,
      `Abmeldung: Training ${termin}`,
      `Hallo ${name},\n\ndeine Meldung für das Training am ${termin} wurde vom Admin gelöscht. Bei Fragen melde dich bitte direkt beim Trainerteam.${footer}`),
  };
}

module.exports = { createMailer, SITE };
