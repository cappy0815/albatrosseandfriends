# SpielerPlus-Leser für Home Assistant (Schritt 1: nur lesen)

`albatrosse_sp.py` meldet sich mit Michas SpielerPlus-Zugang an und liest für die nächsten Termine
nur Zahlen aus: Zusagen (x/y), Mitglieder, Torhüter, Gäste, Platzhalter. Es ändert nichts in SpielerPlus
und schreibt noch nichts zur Webseite.

## Einbau (HAOS)

1. Datei nach `/config/scripts/albatrosse_sp.py` legen.
2. In `/config/secrets.yaml` (trägt Micha selbst ein):
   ```yaml
   albatrosse_sp_email: deine@adresse.de
   albatrosse_sp_password: "dein Passwort"
   albatrosse_sp_ics: "Link des SpielerPlus-Kalender-Abos"
   ```
   Der Kalender-Link dient der Team-Prüfung: Es werden nur Termine weitergegeben, die auch im
   Kalender der ALBATROSSE Neuss (Team 172961) stehen. Ist in SpielerPlus eine andere Mannschaft
   aktiv, meldet das Skript einen Fehler.
3. In `configuration.yaml` (an einen vorhandenen `command_line:`-Block anhängen, falls es schon einen gibt):
   ```yaml
   command_line:
     - sensor:
         name: "Albatrosse SpielerPlus"
         unique_id: albatrosse_spielerplus
         command: "python3 /config/scripts/albatrosse_sp.py"
         command_timeout: 90
         scan_interval: 900
         value_template: "{{ 'ok' if value_json.ok else 'Fehler' }}"
         json_attributes: [version, time, login, events_found, team_check, events, error]
   ```
4. Konfiguration prüfen, dann „Command Line“-Entitäten neu laden oder HA neu starten.
5. Ergebnis: `sensor.albatrosse_spielerplus` (Zustand `ok`/`Fehler`, Details in den Attributen).

Test von Hand im Terminal-Add-on: `python3 /config/scripts/albatrosse_sp.py --pretty`
