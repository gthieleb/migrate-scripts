# migrate-scripts

Sammlung von Migrationsskripten für DAV-basierte Dienste.

| Skript | Richtung | Protokolle |
|---|---|---|
| [`nextcloud-mailbox/`](./nextcloud-mailbox/) | Nextcloud → mailbox.org | CalDAV (Kalender), CardDAV (Kontakte) |

Jedes Unterverzeichnis ist ein eigenes npm-Workspace-Package mit eigenem CLI-Einstieg und eigener README.

## Setup

```bash
npm ci               # installiert alle Workspaces aus package-lock.json
```

## Migration starten

Die Migration liegt im Paket [`nextcloud-mailbox/`](./nextcloud-mailbox/). Dort müssen zuerst die Zugangsdaten in einer `.env` stehen (Vorlage: [`nextcloud-mailbox/.env.example`](./nextcloud-mailbox/.env.example)); Pflicht sind `NC_URL`, `NC_USER`, `NC_APP_PASSWORD`, `MAILBOX_EMAIL` und `MAILBOX_PASSWORD`. Fehlt die Datei, bricht das Skript ab und nennt die fehlenden Angaben.

Auswahl, Zuordnungen und Berichtspfad stehen in [`nextcloud-mailbox/migrate.config.json`](./nextcloud-mailbox/migrate.config.json). Gestartet wird über das Skript, von überall im Repository:

```bash
./nextcloud-mailbox/migrate.py            # Trockenlauf, schreibt nichts
./nextcloud-mailbox/migrate.py --write    # überträgt die Objekte
```

Das Skript wechselt selbst in sein Verzeichnis, reicht zusätzliche Argumente wie `--skip`, `--map`, `--calendars`, `--addressbooks` oder `--delay` weiter und übernimmt den Exit-Code des Werkzeugs. Details: [README des Pakets](./nextcloud-mailbox/README.md).

Zwischen zwei Schreibzugriffen liegt eine Pause gegen die Ratenbegrenzung von mailbox.org. Sie steht als `delay` in der Konfigurationsdatei (Millisekunden, Standard 100, `0` schaltet sie ab) und lässt sich mit `--delay <ms>` übersteuern. Lesen wartet nie, und abgelehnte Schreibzugriffe (HTTP 429 und 500 bis 599) werden bis zu fünfmal wiederholt.

## Prüfungen

Alle Kommandos laufen im Hauptordner:

```bash
npm test             # Tests des Workspace-Pakets (Weiterleitung an nextcloud-mailbox)
npm run check        # Format- und Lint-Prüfung, verändert keine Dateien
npx tsc --noEmit     # Typprüfung über den gesamten Quelltext
```

## Lizenz

MIT — siehe [LICENSE](./LICENSE).
