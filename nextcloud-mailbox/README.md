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

```bash
# Dry-Run (Default): zeigt, was übertragen würde — schreibt nichts
npm run migrate

# Bericht als Datei
npm run migrate -- --report migration-report.json

# Tatsächlich schreiben (bestehende Objekte mit gleicher UID werden übersprungen)
npm run migrate -- --write

# Nur bestimmte Kollektionen (Name-Matching case-insensitive)
npm run migrate -- --write --calendars "Persönlich,Arbeit" --addressbooks Kontakte
```

### Verhalten

| Aspekt | Verhalten |
|---|---|
| Verbindungstest | Vor der Migration: `OPTIONS` gegen NC `/remote.php/dav/`, mailbox.org `/caldav/` + `/carddav/` mit klaren Fehlerhinweisen bei 401 |
| UID-Erhaltung | Objekte werden 1:1 als rohes iCal/vCard übertragen (RFC 4791/6352 PUT-Regeln) |
| Duplikate | `If-None-Match: *` → HTTP 412 zählt als „bereits vorhanden“, wird übersprungen (kein Overwrite) |
| Zielfindung | Mapping per Kalender-/Adressbuch-Name (case-insensitive); ohne Match Fallback auf die erste Ziel-Kollektion |
| Sonderkollektionen | `schedule-inbox/outbox`, „Geburtstage“ (virtuell), „Aufgaben“ werden auf mailbox.org-Seite übersprungen; OX-403 auf virtuelle Kollektionen zählt als „vorhanden“, nicht als Fehler |
| Dateinamen | `<uid>.ics`/`<uid>.vcf` mit sanitierten Zeichen (UID bleibt im Objekt erhalten) |
| Skalierung | Sequenziell, ein PUT pro Objekt; Nextcloud-seitig werden alle Objekte per Multiget geladen |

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
  types.ts             geteilte Typen (DavCollection, DavObject, Report)
src/cli/
  migrate.ts           CLI-Entry (npm run migrate)
  connectionCheck.ts   Verbindungsprüfungen mit typisierten Hinweisen
```

## Bekannte Grenzen

- **Keine Löschungen**: Auf Nextcloud wird nichts verändert oder gelöscht; mailbox.org-Objekte werden nur ergänzt.
- **Kein Overwrite**: Konflikte (gleiche UID) → skip. Für Neuaufbau bitte Ziel-Kollektion vorher leeren.
- **Distributionslisten/Gruppen-vCards**: OX synchronisiert diese über CardDAV nicht (Open-Xchange-Doku).
- **Tasks (VTODO)**: Nextcloud-Aufgaben in Kalendern werden nicht migriert (Ziel-Kollektion „Aufgaben“ wird bewusst übersprungen).
- **Geburtstagskalender**: virtuell, nicht synchronisierbar.
