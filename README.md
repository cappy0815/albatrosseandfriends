# ALBATROSSE & Friends

Anmeldeseite für Gastspieler beim Training der ALBATROSSE. Gäste registrieren sich mit E-Mail und Passwort,
setzen sich pro Training auf die Warteliste und rücken ab dem eingestellten Zeitpunkt (Standard: Sonntag 22:00 Uhr)
in Anmeldereihenfolge automatisch auf freie Feldplätze in **SpielerPlus** nach – bis zum Trainingsbeginn.

- **Webseite:** https://cappy0815.github.io/albatrosseandfriends/
- **Projektseite:** https://cappy0815.github.io

## Aufbau

| Teil | Wo | Was |
|---|---|---|
| Webseite | `docs/` (GitHub Pages) | Login/Registrierung, Termine mit Warteliste, Profil, Admin-Bereich |
| Datenbank & Login | Google Firebase (Firestore + Authentication) | Konten, Meldungen, Einstellungen; Zugriff geregelt in `firestore.rules` |
| Automatik | `job/` + `.github/workflows/job.yml` | läuft alle 15 Min. auf GitHub, steuert SpielerPlus per Browser (Playwright), verschickt Mails |

### Betriebsarten (Admin → Einstellungen → Betrieb)
- **Halbautomatisch (Standard):** ohne Login bei SpielerPlus. Die Trainingstermine kommen aus dem offiziellen **SpielerPlus-Kalender-Abo** (GitHub-Secret `SP_ICS_URL`, keine Zusagen/Teilnehmerzahlen). Übernommen werden normale Trainings (UID `training.*`) und Zusatztermine (UID `event.*` mit „Zusatzzeit“, „Eiszeit“ oder „Training“ im Titel); Spiele nicht. Pro Termin kann der Admin einen eigenen Nachrück-Zeitpunkt setzen. Bei Zusatzterminen rücken Gäste erst nach, wenn dieser Zeitpunkt eingetragen ist. Ohne dieses Secret werden sie aus Wochentag und Uhrzeit in den Einstellungen erzeugt. Ist der Kalender nicht lesbar, bleiben die zuletzt gelesenen Termine stehen. Der Admin trägt pro Training die Zahl der **Gastplätze** ein (oder markiert „fällt aus“). Ab dem Nachrück-Zeitpunkt rücken Gäste in Anmeldereihenfolge nach. Der Admin bekommt eine Mail, wen er in SpielerPlus ein- oder austragen soll.
- **Vollautomatisch:** der Job steuert SpielerPlus selbst (Regeln unten). Achtung: Cloudflare blockiert SpielerPlus-Zugriffe von GitHub-Servern; dieser Modus braucht einen Rechner im Heimnetz (geplant: Proxmox-VM).

### Regeln der Vollautomatik
- Freie Feldplätze = *Feldspieler* (Standard 20) − zugesagte Mitglieder ohne Rolle „Torhüter“ − Gastspieler in SpielerPlus.
- Gastspieler, deren Name **„Platzhalter“** enthält, zählen nicht (Torhüter-Dummys).
- Zusätzlich wird nie über die in SpielerPlus eingestellte Höchstzahl (z. B. 22) hinaus eingetragen.
- Gäste werden als `Vorname Nachname (A&F)` eingetragen (Kürzel im Admin-Bereich änderbar).
- Austragen auf der Seite → Gast wird in SpielerPlus gelöscht. Löscht ein Admin einen Gast in SpielerPlus, wird die Meldung auf der Seite als „entfernt“ markiert.
- Außerhalb der Nachrückzeit liest der Job SpielerPlus alle 30 Minuten (nächstes Training mit freien Plätzen).

## Einrichtung

### 1. Firebase
1. https://console.firebase.google.com → Projekt **albatrosseandfriends** (Google Analytics nicht nötig).
2. **Authentication** → *Jetzt starten* → Anmeldemethode **E-Mail/Passwort** aktivieren.
   - *Vorlagen* → Sprache der Mails auf **Deutsch** stellen.
   - *Einstellungen → Autorisierte Domains* → `cappy0815.github.io` hinzufügen.
3. **Firestore Database** → *Datenbank erstellen* → Standort **europe-west3 (Frankfurt)** → Produktionsmodus.
   - Reiter *Regeln*: Inhalt von [`firestore.rules`](firestore.rules) einfügen → *Veröffentlichen*.
4. **Projekteinstellungen → Allgemein → Meine Apps → Web-App (`</>`)** anlegen, Name „Webseite“.
   Die angezeigte `firebaseConfig` in [`docs/config.js`](docs/config.js) eintragen (diese Werte sind öffentlich).
5. **Projekteinstellungen → Dienstkonten → Neuen privaten Schlüssel generieren** → JSON-Datei.
   Den kompletten Inhalt als GitHub-Secret `FIREBASE_SERVICE_ACCOUNT` speichern (siehe 3.). Die Datei danach löschen und **nirgends hochladen**.

### 2. Mailkonto
Eigenes Gmail-Konto für die Benachrichtigungen (z. B. für das Team), **Bestätigung in zwei Schritten** einschalten,
dann unter https://myaccount.google.com/apppasswords ein **App-Passwort** erzeugen.

### 3. GitHub
1. **Settings → Pages**: Source *Deploy from a branch*, Branch `main`, Ordner `/docs`.
2. **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Inhalt |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Inhalt der JSON-Datei aus 1.5 |
| `SP_EMAIL` / `SP_PASSWORD` | SpielerPlus-Zugang mit Admin-Rechten (am besten ein eigener Admin-Zugang nur für die Automatik) |
| `SP_TEAM` | nur nötig, wenn der Zugang in mehreren Teams ist: Teamname wie in SpielerPlus |
| `SP_ICS_URL` | Link des SpielerPlus-Kalender-Abos (Termine → Kalender abonnieren). Persönlich, nur hier eintragen! |
| `MAIL_USER` / `MAIL_PASS` | Gmail-Adresse und App-Passwort aus 2. |

### 4. Admin werden
1. Auf der Webseite registrieren und E-Mail bestätigen.
2. Firebase → *Authentication → Users*: die **Nutzer-UID** kopieren.
3. Firestore → *Sammlung starten* `admins` → Dokument-ID = **UID**, ein Feld `name` (String) mit deinem Namen.
4. Seite neu laden → Reiter **Admin** erscheint.

### 5. Testlauf
GitHub → **Actions → „Nachrücken (Automatik)“ → Run workflow** (Testlauf angehakt lassen).
Im Testlauf wird nichts in SpielerPlus geändert und keine Mail verschickt; das Protokoll steht im Admin-Bereich unter *Automatik*.
Bei Fehlern liegen Screenshots als *Artifact* am Workflow-Lauf.

## Entwicklung
```bash
cd job
npm install
npx playwright install chromium
npm test        # Parser-, Zeit- und Browsertests (gegen nachgebauten SpielerPlus-Server)
```

## Hinweise
- SpielerPlus hat keine offizielle Schnittstelle. Ändert SpielerPlus seine Oberfläche, muss `job/parse.js` bzw. `job/spielerplus.js` angepasst werden.
- GitHub schaltet Zeitpläne in öffentlichen Repos nach 60 Tagen ohne Aktivität ab; der Workflow schaltet sich deshalb einmal pro Woche selbst wieder ein.
- In `docs/datenschutz.html` muss noch der Verantwortliche eingetragen werden.
