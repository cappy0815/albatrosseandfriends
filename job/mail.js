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
