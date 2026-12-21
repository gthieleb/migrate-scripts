# Nextcloud → mailbox.org Migration (CalDAV/CardDAV)

Migriert **Kalender-Events** (CalDAV) und **Kontakte** (CardDAV) von einer Nextcloud-Instanz zu mailbox.org (Open-Xchange App Suite).

WebDAV-Dateien (Drive) sind **nicht** Teil dieses Skripts — mailbox.org verlangt dafür ein separates App-Passwort vom Typ „WebDAV Client“ (das CalDAV/CardDAV-App-Passwort wird für `webdav.infostore` abgelehnt, per Live-Test verifiziert).

## Voraussetzungen

### Nextcloud (Quelle)

| Variable | Bedeutung |
|---|---|
| `NC_URL` | Server-URL, z. B. `https://cloud.example.com` (Suffix `/remote.php/dav` wird automatisch abgeschnitten) |
| `NC_USER` | Nextcloud-Benutzername |
| `NC_APP_PASSWORD` | App-Passwort (Persönliche Einstellungen → Sicherheit → „Geräte & Sessions“ → App-Passwort erstellen). Bei 2FA ist das Login-Passwort **nicht** ausreichend. |

Fehlt eine dieser Variablen, fragt das Skript interaktiv danach (Passworteingabe stummgeschaltet).

### mailbox.org (Ziel)

Aus der `.env` in diesem Verzeichnis (Vorlage: [`.env.example`](./.env.example)):

```env
MAILBOX_EMAIL=gunnar@thielebein.net
MAILBOX_PASSWORD=<App-Passwort vom Typ „Kalender- und Adressbuch-Client (CalDAV/CardDAV)“>
```

Live-Verifiziert: Dieses Passwort funktioniert für `https://dav.mailbox.org/caldav/` und `/carddav/` (HTTP 200), nicht für WebDAV.

## Verwendung

Eine `.env` in diesem Verzeichnis ist Pflicht (Vorlage: [`.env.example`](./.env.example)); fehlt sie, bricht `migrate.py` mit einem Hinweis ab. Gebraucht werden `NC_URL`, `NC_USER`, `NC_APP_PASSWORD`, `MAILBOX_EMAIL` und `MAILBOX_PASSWORD`.

Die Einstellungen des Laufs stehen in [`migrate.config.json`](./migrate.config.json):

| Schlüssel | Bedeutung |
|---|---|
| `skip` | Quellkollektionen, die nicht übertragen werden |
| `map` | feste Zuordnung Quelle → Ziel (je Eintrag `source` und `target`) |
| `report` | Pfad des Berichts beim Schreiben (`migration-report.json`) |
| `delay` | Pause zwischen zwei Schreibzugriffen in Millisekunden (Standard 100, `0` schaltet sie ab); Lesen wartet nie |
| `createMissing` | `true` legt eine in `map` genannte, fehlende Zielkollektion an (Standard `false`: Abbruch) |

Gestartet wird über das Skript, das selbst in sein Verzeichnis wechselt:

```bash
# Trockenlauf (Default): zeigt, was übertragen würde, schreibt nichts
# Bericht landet in dry-run-report.json, damit die Schreibbilanz erhalten bleibt
./migrate.py

# Tatsächlich schreiben (bestehende Objekte mit gleicher UID werden übersprungen)
# Bericht landet in migration-report.json aus der Konfigurationsdatei
./migrate.py --write

# Einzelne Angaben übersteuern die Konfigurationsdatei
./migrate.py --write --calendars "Persönlich,Arbeit" --addressbooks Kontakte
./migrate.py --skip "Contact birthdays" --map "Contacts=Kontakte"

# Fehlende Zielkollektion anlegen statt abzubrechen (im Trockenlauf nur angekündigt)
./migrate.py --create-missing --map "Personal (katja)=Personal"
./migrate.py --write --create-missing

# Nur Termine ab dem Stichtag übertragen (Adressbücher bleiben vollständig)
# Gilt im Trockenlauf wie beim Schreiben; derselbe Filter wie beim Export
./migrate.py --since 2025-01-01
./migrate.py --write --since 2025-01-01

# Pause zwischen Schreibzugriffen ändern: 250 ms, oder ganz aus
./migrate.py --write --delay 250
./migrate.py --write --delay 0
```

`--since <YYYY-MM-DD>` wirkt in beiden Richtungen gleich: beim Export und beim Übertragen. Ausgelassene Termine erscheinen je Kalender im Bericht als `skippedBySince` und in der Textausgabe als „wegen --since ausgelassen“; die Zahl der geladenen Objekte bleibt die Summe aus erstellt, vorhanden, ausgelassen und Fehlern. Adressbücher werden nie gefiltert.

### Erinnerungen ohne Text

mailbox.org (Open-Xchange) weist einen Termin mit HTTP 400 und „The supplied reminder is invalid“ ab, wenn eine Erinnerung mit `ACTION:DISPLAY` keinen `DESCRIPTION`-Text trägt. Vor dem Schreiben ergänzt das Werkzeug deshalb bei jeder solchen Erinnerung die Terminüberschrift als Text; fehlt auch die Überschrift, steht dort `Erinnerung`. Erinnerungen mit Text bleiben unverändert, `AUDIO`- und `EMAIL`-Erinnerungen ebenfalls. Die Ergänzung erfolgt mit `ical.js`, also mit korrekter Maskierung (`\,` `\;` `\n`) und Zeilenfaltung; Zeitzonen und `DTSTART`/`DTEND` bleiben erhalten. Der Bericht nennt die Zahl je Kollektion und in der Summe als `remindersCompleted`; im Trockenlauf wird dieselbe Zahl gezählt, aber nichts geschrieben.

### Export als Datei (Import bei mailbox.org)

Für Ziele, die viele Einzelzugriffe begrenzen, schreibt das Werkzeug die Quellkollektionen als Dateien. In diesem Modus wird nur die Quelle gelesen; die Zielseite wird nicht kontaktiert und `MAILBOX_*` ist nicht nötig:

```bash
# je Kalender eine .ics, je Adressbuch eine .vcf in export-2025/
./migrate.py --export export-2025

# nur Kalendertermine ab dem Stichtag (Adressbücher bleiben vollständig)
./migrate.py --export export-2025 --since 2025-10-01

# Auswahl wie beim Übertragen
./migrate.py --export export-2025 --calendars "Persönlich,Arbeit" --skip "Contact birthdays"
```

Meldungen auf stdout nennen je Kollektion Art, Quelle, Zieldatei sowie gelesene, behaltene und geschriebene Objekte, am Ende folgt eine Summenzeile. `--export` und `--write` schließen sich aus; `--since` gilt beim Export und beim Übertragen, dort dieselbe Regel (Abschnitt „Zeitfilter“). `--map` wirkt nur beim Übertragen und wird beim Export ignoriert (mit Hinweis).

Die Dateien entstehen mit `ical.js`: gelesene Objekte werden geparst, die `VEVENT`s übernommen, die Kopfzeilen (`VERSION`, `CALSCALE`, `PRODID`) gesetzt und die benötigten `VTIMEZONE`-Blöcke aus den Quelldaten einmalig aufgenommen. Adressbücher werden als aneinandergereihte `BEGIN:VCARD`…`END:VCARD`-Blöcke mit genau einer Leerzeile dazwischen geschrieben. Jede Datei wird vor dem Ablegen aus einer temporären Datei zurückgelesen; stimmt die Objektzahl nicht oder lässt sie sich nicht parsen, wird nichts abgelegt und der Lauf endet mit Fehler. Dateinamen werden entschärft (Buchstaben, Ziffern, `-`, `_`; Umlaute als `ae`/`oe`/`ue`/`ss`; alles andere als `-`) und Kollisionen mit `-2`, `-3` aufgelöst.

`--since` behält einen Termin, wenn `DTSTART` am Stichtag oder danach liegt, wenn er sich wiederholt (`RRULE`/`RDATE`) ohne `UNTIL` oder mit `UNTIL` am Stichtag oder danach, oder wenn sein `RECURRENCE-ID` am Stichtag oder danach liegt. Verglichen wird die Wanduhrzeit in der Zeitzone des Termins, nicht in UTC; bei ganztägigen Terminen das Datum. Dieselbe Funktion (`isKeptEvent`) entscheidet auch beim Übertragen; dort wird nach dem Lesen und vor dem ersten Schreibzugriff gefiltert, im Trockenlauf wird nur gezählt. Lässt sich ein Objekt nicht beurteilen (kein gültiges iCalendar, kein `DTSTART`), wird es übertragen statt stillschweigend verworfen.

Zusätzliche Argumente wie `--skip`, `--map`, `--create-missing`, `--calendars`, `--addressbooks`, `--report` und `--delay` werden unverändert an das Werkzeug weitergereicht und haben Vorrang vor der Konfigurationsdatei. Der Exit-Code des Werkzeugs ist der Exit-Code des Skripts.

### Verhalten

| Aspekt | Verhalten |
|---|---|
| Verbindungstest | Vor der Migration: `OPTIONS` gegen NC `/remote.php/dav/`, mailbox.org `/caldav/` + `/carddav/` mit klaren Fehlerhinweisen bei 401 |
| UID-Erhaltung | Objekte werden 1:1 als rohes iCal/vCard übertragen (RFC 4791/6352 PUT-Regeln) |
| Duplikate | `If-None-Match: *` → HTTP 412 zählt als „bereits vorhanden“, wird übersprungen (kein Overwrite) |
| Zielfindung | Mapping per Kalender-/Adressbuch-Name (case-insensitive); ohne Match Fallback auf die erste Ziel-Kollektion; mit `--create-missing` wird ein in `--map` genanntes, fehlendes Ziel per `MKCALENDAR` (Kalender) beziehungsweise `MKCOL` mit Adresstyp (Adressbuch) angelegt, im Trockenlauf nur angekündigt |
| Sonderkollektionen | `schedule-inbox/outbox`, „Geburtstage“ (virtuell), „Aufgaben“ werden auf mailbox.org-Seite übersprungen; OX-403 auf virtuelle Kollektionen zählt als „vorhanden“, nicht als Fehler |
| Dateinamen | Ressourcenname ist die UID selbst plus `.ics`/`.vcf`; nur im Pfad unzulässige Zeichen (`/`, `?`, `#`, `%`, `\`, Steuerzeichen) werden prozentkodiert, `@`, `+`, `=`, `,`, Klammern und Umlaute bleiben unverändert (Open-Xchange verlangt UID = Dateiname) |
| Skalierung | Sequenziell, ein PUT pro Objekt; zwischen zwei Schreibzugriffen liegt eine Pause (`--delay`/`delay`, Standard 100 ms, `0` = aus); Lesen wartet nie |
| Ratenbegrenzung | HTTP 429 und 500–599 werden wiederholt: `Retry-After` der Antwort, sonst 1 s, 2 s, 4 s, 8 s; nach 5 Versuchen zählt das Objekt als Fehler, der Lauf geht weiter |
| Fehlertext | Der Bericht nennt Statuscode und bis zu 200 Zeichen des Antworttexts, damit eine Ablehnung wie HTTP 400 erklärbar wird |
| Export | `--export <verzeichnis>` schreibt je Kollektion eine Datei (`.ics`/`.vcf`), liest nur die Quelle und braucht keine Zielseite; `--since` filtert Kalendertermine; jede Datei wird vor dem Ablegen zurückgelesen und gezählt |
| Zeitfilter | `--since <YYYY-MM-DD>` wirkt auch beim Übertragen: Termine vor dem Stichtag werden nach dem Lesen ausgelassen (Adressbücher unberührt), je Kalender als `skippedBySince` berichtet, im Trockenlauf nur gezählt |
| Erinnerungen | `ACTION:DISPLAY` ohne `DESCRIPTION` bekommt vor dem Schreiben die Terminüberschrift als Text (sonst `Erinnerung`); mailbox.org lehnt solche Erinnerungen sonst mit HTTP 400 ab; Zähler `remindersCompleted` je Kollektion und in der Summe |

### Durchgeführter Lauf am 21. Dezember 2026

Quelle: Nextcloud `nc2.pythonbites.de`, Benutzer `gun`. Ziel: mailbox.org, ein Konto je Person.

| Quelle | Zielkonto | Zielkollektion | gelesen | ausgelassen | übertragen | Fehler |
|---|---|---|---|---|---|---|
| `Personal` | Gunnar | `Personal` | 2 | – | 2 | 0 |
| `Contacts` | Gunnar | `Kontakte` | 327 | – | 327 | 0 |
| `Personal (katja)` | Katja | `Personal` (neu angelegt) | 4695 | 3831 (vor 2025) | 864 | 0 |
| `Contacts (katja)` | Katja | `Kontakte` | 784 | – | 784 | 0 |

Ausgelassen wurden die virtuellen Sammlungen `Contact birthdays`, `Accounts` und `Recently contacted`.
Katjas Termine wurden mit `--since 2025-01-01` übertragen, wie gewünscht. Am Ziel nachgezählt:
864 Objekte im Kalender `Personal`, 784 im Adressbuch `Kontakte`. Eine Stichprobe zeigt gleiche
Zusammenfassung und gleiches Ende wie die Quelle.

Zwei Besonderheiten von mailbox.org, die den Lauf zuerst scheitern ließen und jetzt im Werkzeug
berücksichtigt sind:

1. **Ratenbegrenzung.** Ohne Pause wurden nach rund 2100 Objekten 3325 Schreibzugriffe mit HTTP 429
   abgelehnt. Mit `--delay 100` und der Wiederholung lief derselbe Bestand ohne Fehler durch.
2. **Erinnerungen ohne Text.** mailbox.org weist ein Objekt mit `ACTION:DISPLAY` ohne `DESCRIPTION`
   mit HTTP 400 und „The supplied reminder is invalid" zurück. 353 der 4715 Quelltermine hatten
   solche Erinnerungen, alle mit Beginn vor 2025. Gegenprobe: ohne Erinnerung HTTP 201, mit Text
   201, ohne Text 400. Das Werkzeug ergänzt deshalb die Terminüberschrift als Erinnerungstext.

Offen sind noch der Kalender für Nepomuk und das Teilen der Kalender unter den Konten.

## Entwicklung

Alle Kommandos laufen in diesem Verzeichnis (`nextcloud-mailbox/`):

```bash
npm test         # Testsuite (vitest) ausführen
npm run check    # Format- und Lint-Prüfung, verändert keine Dateien
npm run format   # Formatierung anwenden (schreibt Dateien)
```

Im Hauptordner prüfen `npm test` und `npm run check` ebenfalls dieses Paket (Workspace-Aufruf).

## Architektur

```
src/services/migration/
  env.ts               NC_*-Env-Auflösung + interaktive Prompts, Mailbox-Creds
  nextcloudSource.ts   tsdav-Client (caldav + carddav) für die Quelle
  mailboxTarget.ts     tsdav-Client für dav.mailbox.org, PUT-Logik, Skips
  runner.ts            Orchestrierung, Name-Mapping, Dry-Run, Report
  sinceFilter.ts       --since auf geladene Kalenderobjekte anwenden (nutzt export/since.ts)
  types.ts             geteilte Typen (DavCollection, DavObject, Report)
src/services/export/
  runExport.ts         Export-Modus: Kollektionen lesen, Dateien schreiben, Report
  calendarFile.ts      .ics mit ical.js bauen und zurücklesen/prüfen
  vcardFile.ts         .vcf aus vCard-Blöcken bauen und prüfen
  since.ts             --since parsen und Termine filtern (ICAL.Time)
  fileName.ts          sichere Dateinamen und Kollisionsauflösung
  fileWrite.ts         temporär schreiben, zurücklesen, prüfen, umbenennen
  errors.ts            ExportError mit deutscher Meldung
  types.ts             Report-Typen des Exports
src/cli/
  migrate.ts           CLI-Entry (Aufruf über ./migrate.py)
  connectionCheck.ts   Verbindungsprüfungen mit typisierten Hinweisen
```

## Bekannte Grenzen

- **Keine Löschungen**: Auf Nextcloud wird nichts verändert oder gelöscht; mailbox.org-Objekte werden nur ergänzt.
- **Kein Overwrite**: Konflikte (gleiche UID) → skip. Für Neuaufbau bitte Ziel-Kollektion vorher leeren.
- **Distributionslisten/Gruppen-vCards**: OX synchronisiert diese über CardDAV nicht (Open-Xchange-Doku).
- **Tasks (VTODO)**: Nextcloud-Aufgaben in Kalendern werden nicht migriert (Ziel-Kollektion „Aufgaben“ wird bewusst übersprungen).
- **Geburtstagskalender**: virtuell, nicht synchronisierbar.
