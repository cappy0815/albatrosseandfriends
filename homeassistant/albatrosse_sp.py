#!/usr/bin/env python3
# ALBATROSSE & Friends – SpielerPlus-Leser für Home Assistant (Schritt 1: nur lesen)
#
# Läuft im Home-Assistant-Container (HAOS) über einen command_line-Sensor.
# Nur Python-Standardbibliothek, keine Zusatzpakete.
# Liest die SpielerPlus-Zugangsdaten aus /config/secrets.yaml:
#     albatrosse_sp_email: deine@adresse.de
#     albatrosse_sp_password: "dein Passwort"
#     albatrosse_sp_ics: "Link des SpielerPlus-Kalender-Abos"
# Team-Prüfung: Der Kalender-Link gehört fest zum Team ALBATROSSE Neuss. Das Skript
# gibt nur Termine weiter, deren SpielerPlus-ID auch in diesem Kalender steht. Ist in
# SpielerPlus gerade eine andere Mannschaft aktiv, meldet es einen Fehler.
# Gibt eine JSON-Zeile aus (nur Zahlen, keine Namen). Ändert NICHTS in SpielerPlus.
#
# Test von Hand (Terminal-Add-on):  python3 /config/scripts/albatrosse_sp.py --pretty

import html
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

VERSION = "0.3"
TEAM_ID = os.environ.get("SP_TEAM_ID", "172961")  # ALBATROSSE Neuss
BASE = os.environ.get("SP_BASE", "https://www.spielerplus.de")
SECRETS = os.environ.get("SP_SECRETS", "/config/secrets.yaml")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
MAX_DETAILS = 2  # so viele kommende Termine im Detail lesen


class SPError(Exception):
    pass


def read_secrets(path):
    """Einfacher Leser für 'schluessel: wert' aus secrets.yaml (ohne PyYAML)."""
    out = {}
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                m = re.match(r"^\s*(albatrosse_sp_[a-z_]+)\s*:\s*(.*?)\s*$", line)
                if not m:
                    continue
                v = m.group(2)
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                    v = v[1:-1]
                out[m.group(1)] = v
    except FileNotFoundError:
        raise SPError(f"{path} nicht gefunden")
    return out


class Client:
    def __init__(self):
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def req(self, path, data=None, referer=None):
        url = path if path.startswith("http") else BASE + path
        body = urllib.parse.urlencode(data).encode() if data is not None else None
        r = urllib.request.Request(url, data=body, headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "de-DE,de;q=0.9",
            **({"Content-Type": "application/x-www-form-urlencoded"} if body else {}),
            **({"Referer": referer} if referer else {}),
        })
        try:
            with self.op.open(r, timeout=25) as resp:
                return resp.status, resp.geturl(), resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            txt = e.read().decode("utf-8", "replace") if e.fp else ""
            if e.code == 403 or "cloudflare" in txt.lower():
                raise SPError(f"gesperrt (HTTP {e.code}{', Cloudflare' if 'cloudflare' in txt.lower() else ''})")
            raise SPError(f"HTTP {e.code} bei {urllib.parse.urlparse(url).path}")
        except urllib.error.URLError as e:
            raise SPError(f"keine Verbindung: {e.reason}")


def attr(tag, name):
    m = re.search(r'\b' + name + r'\s*=\s*"([^"]*)"', tag, re.I) or re.search(r"\b" + name + r"\s*=\s*'([^']*)'", tag, re.I)
    return html.unescape(m.group(1)) if m else None


def login(c, email, password):
    st, url, page = c.req("/site/login")
    if "/site/login" not in urllib.parse.urlparse(url).path:
        return "schon angemeldet"
    # Formular mit Passwortfeld suchen
    form = None
    for fm in re.finditer(r"<form\b[^>]*>.*?</form>", page, re.S | re.I):
        if re.search(r'type\s*=\s*["\']password', fm.group(0), re.I):
            form = fm.group(0)
            break
    if not form:
        raise SPError("Login-Formular nicht gefunden")
    action = attr(re.match(r"<form\b[^>]*>", form, re.I).group(0), "action") or "/site/login"
    data, email_name, pass_name = {}, None, None
    for inp in re.findall(r"<input\b[^>]*>", form, re.I):
        name, typ = attr(inp, "name"), (attr(inp, "type") or "text").lower()
        if not name:
            continue
        if typ == "password":
            pass_name = name
        elif typ == "email" or (typ == "text" and "mail" in name.lower()):
            email_name = name
        elif typ == "hidden":
            data[name] = attr(inp, "value") or ""
        elif typ == "checkbox" and "remember" in name.lower():
            data[name] = attr(inp, "value") or "1"
    if not email_name or not pass_name:
        raise SPError("Felder für E-Mail/Passwort nicht erkannt")
    data[email_name] = email
    data[pass_name] = password
    st, url, page = c.req(urllib.parse.urljoin(BASE + "/site/login", action), data, referer=BASE + "/site/login")
    path = urllib.parse.urlparse(url).path
    if "/site/login" in path:
        raise SPError("Anmeldung abgelehnt (Zugangsdaten prüfen)")
    if "select-team" in path:
        select_team(c, url, page)
        return "angemeldet, Team gewählt"
    return "angemeldet"


def select_team(c, url, page):
    """Auf der Seite select-team das Team TEAM_ID wählen (Link, data-Attribut oder Formular)."""
    # 1) Links / data-Attribute, die die Team-ID enthalten
    for m in re.finditer(r'(?:href|data-href|data-url)\s*=\s*"([^"]*)"', page, re.I):
        target = html.unescape(m.group(1))
        if re.search(r"(?<!\d)" + TEAM_ID + r"(?!\d)", target) and not target.startswith(("javascript:", "#")):
            _, u2, _ = c.req(urllib.parse.urljoin(url, target), referer=url)
            if "select-team" in urllib.parse.urlparse(u2).path:
                raise SPError("Teamauswahl über Link hat nicht geklappt")
            return
    # 2) Formular mit der Team-ID (verstecktes Feld oder Knopf)
    for fm in re.finditer(r"<form\b[^>]*>.*?</form>", page, re.S | re.I):
        form = fm.group(0)
        if not re.search(r"(?<!\d)" + TEAM_ID + r"(?!\d)", form):
            continue
        ftag = re.match(r"<form\b[^>]*>", form, re.I).group(0)
        action = attr(ftag, "action") or url
        data = {}
        for inp in re.findall(r"<input\b[^>]*>", form, re.I):
            n = attr(inp, "name")
            if n and (attr(inp, "type") or "text").lower() in ("hidden", "text"):
                data[n] = attr(inp, "value") or ""
        for b in re.findall(r"<button\b[^>]*>", form, re.I):
            if TEAM_ID in b and attr(b, "name"):
                data[attr(b, "name")] = attr(b, "value") or ""
        _, u2, _ = c.req(urllib.parse.urljoin(url, action), data, referer=url)
        if "select-team" in urllib.parse.urlparse(u2).path:
            raise SPError("Teamauswahl über Formular hat nicht geklappt")
        return
    # 3) Nichts gefunden: Aufbau der Seite melden (nur Pfade/Knöpfe, keine Zugangsdaten)
    links = sorted({urllib.parse.urlparse(html.unescape(h)).path + ("?" + urllib.parse.urlparse(html.unescape(h)).query if urllib.parse.urlparse(html.unescape(h)).query else "")
                    for h in re.findall(r'href\s*=\s*"([^"#]+)"', page)})[:25]
    onclicks = [text(o)[:80] for o in re.findall(r'onclick\s*=\s*"([^"]*)"', page)][:10]
    forms = [attr(f, "action") for f in re.findall(r"<form\b[^>]*>", page, re.I)][:5]
    raise SPError("Team " + TEAM_ID + " auf der Teamauswahl nicht gefunden. Links: " + ", ".join(links)
                  + " | onclick: " + " ; ".join(onclicks) + " | Formulare: " + ", ".join(str(f) for f in forms))


def text(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def parse_events(page):
    """Terminliste: Typ, ID, Datum, Titel, Zusagen (x/y) je Termin."""
    out = []
    marks = list(re.finditer(r'id="event-([a-z]+)-(\d+)"', page))
    for i, m in enumerate(marks):
        part = page[m.start(): marks[i + 1].start() if i + 1 < len(marks) else len(page)]
        sub = re.search(r'panel-subtitle[^>]*>\s*([^<]+)', part)
        titles = re.findall(r'panel-heading-text.*?panel-title[^>]*>\s*([^<]+)', part, re.S)
        z = re.search(r'title="Zugesagt".*?participation-number[^>]*>\s*(\d+)\s*(?:/\s*(\d+))?', part, re.S)
        href = re.search(r'href="(/[a-z]+/view\?id=' + m.group(2) + r')"', part)
        out.append({
            "type": m.group(1), "id": m.group(2),
            "date": sub.group(1).strip() if sub else None,
            "title": titles[0].strip() if titles else None,
            "zugesagt": int(z.group(1)) if z else None,
            "max": int(z.group(2)) if z and z.group(2) else None,
            "url": href.group(1) if href else f"/{m.group(1)}/view?id={m.group(2)}",
        })
    return out


def parse_participation(page):
    """Block 'Zugesagt' (id 1-parti-collapse): Mitglieder, Torhüter, Gäste, Platzhalter – nur Zahlen."""
    m = re.search(r'id="1-parti-collapse"', page)
    if not m:
        return {"ok": False, "error": "Teilnehmerliste nicht im Seiten-HTML"}
    nxt = re.search(r'id="\d+-parti-collapse"', page[m.end():])
    block = page[m.end(): m.end() + nxt.start() if nxt else len(page)]
    head = re.search(r'data-target="#1-parti-collapse".*?participation-list-header-number[^>]*>\s*(\d+)\s*/\s*(\d+)', page, re.S)
    roles = {}
    for s in re.findall(r'<small>(.*?)</small>', block.split('participation-list-user', 1)[0], re.S):
        t = re.sub(r"-\s*$", "", text(s)).strip()
        mm = re.match(r"^(\d+)\s+(.+)$", t)
        if mm:
            roles[mm.group(2).strip()] = int(mm.group(1))
    users = re.findall(r'<div\b([^>]*class="participation-list-user[^"]*"[^>]*)>(.*?)(?=<div\b[^>]*class="participation-list-user[ "]|$)', block, re.S)
    members = guests = placeholders = 0
    for attrs, body in users:
        if 'id="create-guest-panel"' in attrs:
            continue
        if re.search(r'id="guest-\d+"', attrs):
            guests += 1
            nm = re.search(r'participation-list-user-name[^>]*>(.*?)</div>', body, re.S)
            if nm and re.search(r"platzhalter", text(nm.group(1)), re.I):
                placeholders += 1
        else:
            members += 1
    return {
        "ok": True,
        "zugesagt": int(head.group(1)) if head else members + guests,
        "max": int(head.group(2)) if head else None,
        "members": members, "goalies": roles.get("Torhüter", 0),
        "guests": guests, "placeholders": placeholders, "roles": roles,
    }


def team_uids(c, url):
    """UIDs (z. B. training.79849569) aus dem Kalender-Abo; prüft das Team."""
    st, _, ics = c.req(url)
    if "BEGIN:VCALENDAR" not in ics:
        raise SPError("Kalender-Abo nicht lesbar")
    m = re.search(r"^X-WR-RELCALID:team\.(\d+)\.", ics, re.M)
    if not m or m.group(1) != TEAM_ID:
        raise SPError(f"Kalender gehört nicht zum Team {TEAM_ID} (gefunden: {m.group(1) if m else '?'})")
    return set(re.findall(r"^UID:([a-z]+\.\d+)\s*$", ics, re.M))


def run():
    res = {"version": VERSION, "time": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "ok": False}
    try:
        sec = read_secrets(SECRETS)
        if not sec.get("albatrosse_sp_email") or not sec.get("albatrosse_sp_password") or not sec.get("albatrosse_sp_ics"):
            raise SPError("albatrosse_sp_email / _password / _ics fehlen in secrets.yaml")
        c = Client()
        uids = team_uids(c, sec["albatrosse_sp_ics"])
        res["login"] = login(c, sec["albatrosse_sp_email"], sec["albatrosse_sp_password"])
        st, url, page = c.req("/events")
        if "/site/login" in urllib.parse.urlparse(url).path:
            raise SPError("nach dem Login wieder auf der Login-Seite")
        evs = parse_events(page)
        res["events_found"] = len(evs)
        candidates = [e for e in evs if e["type"] in ("training", "event")]
        wanted = [e for e in candidates if f'{e["type"]}.{e["id"]}' in uids]
        res["team_check"] = f"{len(wanted)} von {len(candidates)} Terminen gehören zum Team {TEAM_ID}"
        if candidates and not wanted:
            raise SPError(f"Falsche Mannschaft aktiv? Keiner der {len(candidates)} Termine gehört zum Team {TEAM_ID}")
        for e in wanted[:MAX_DETAILS]:
            try:
                _, _, p = c.req(e["url"])
                e["detail"] = parse_participation(p)
            except SPError as ex:
                e["detail"] = {"ok": False, "error": str(ex)}
        res["events"] = [{k: v for k, v in e.items() if k != "url"} for e in wanted[:6]]
        res["ok"] = True
    except SPError as e:
        res["error"] = str(e)
    except Exception as e:  # unerwartet: Typ + Text, keine Zugangsdaten
        res["error"] = f"{type(e).__name__}: {e}"
    return res


if __name__ == "__main__":
    r = run()
    print(json.dumps(r, ensure_ascii=False, indent=2 if "--pretty" in sys.argv else None))
