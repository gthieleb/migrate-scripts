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

Das Skript wechselt selbst in sein Verzeichnis, reicht zusätzliche Argumente wie `--skip`, `--map`, `--create-missing`, `--calendars`, `--addressbooks`, `--since` oder `--delay` weiter und übernimmt den Exit-Code des Werkzeugs. Details: [README des Pakets](./nextcloud-mailbox/README.md).

`--since <YYYY-MM-DD>` filtert in beiden Modi gleich: `./nextcloud-mailbox/migrate.py --since 2025-01-01` überträgt nur Termine ab dem Stichtag (Adressbücher vollständig, im Trockenlauf nur gezählt), `--export export-2025 --since 2025-01-01` schreibt nur diese Termine in die Dateien. Ausgelassene Termine stehen je Kalender als `skippedBySince` im Bericht.

Fehlt eine in `--map` genannte Zielkollektion, bricht das Werkzeug ab. Mit `--create-missing` legt es sie stattdessen an: einen Kalender per `MKCALENDAR`, ein Adressbuch per `MKCOL` mit Adresstyp. Im Trockenlauf wird das Anlegen nur angekündigt (`würde anlegen: Kalender "Personal"`), geschrieben wird nichts.

Zwischen zwei Schreibzugriffen liegt eine Pause gegen die Ratenbegrenzung von mailbox.org. Sie steht als `delay` in der Konfigurationsdatei (Millisekunden, Standard 100, `0` schaltet sie ab) und lässt sich mit `--delay <ms>` übersteuern. Lesen wartet nie, und abgelehnte Schreibzugriffe (HTTP 429 und 500 bis 599) werden bis zu fünfmal wiederholt.

Trägt eine Erinnerung eines Termins den Typ `ACTION:DISPLAY`, aber keinen Text, ergänzt das Werkzeug vor dem Schreiben die Terminüberschrift als Text; fehlt auch die Überschrift, steht dort `Erinnerung`. mailbox.org (Open-Xchange) lehnt solche Erinnerungen sonst mit HTTP 400 und „The supplied reminder is invalid“ ab. Erinnerungen mit Text bleiben unverändert, ebenso `AUDIO`- und `EMAIL`-Erinnerungen. Die Zahl der Ergänzungen steht je Kollektion und in der Summe im Bericht (`remindersCompleted`); im Trockenlauf wird nur gezählt, nichts geschrieben.

### Export als Datei

Statt jedes Objekt einzeln zu übertragen, kann das Werkzeug die Quellkollektionen in Dateien schreiben, die die Zielseite über ihren Import einliest. In diesem Modus wird ausschließlich die Quelle gelesen, die Zielseite bleibt unberührt:

```bash
./nextcloud-mailbox/migrate.py --export export-2025
./nextcloud-mailbox/migrate.py --export export-2025 --since 2025-10-01
```

`--export <verzeichnis>` schreibt je Kalender eine `.ics` und je Adressbuch eine `.vcf`, benannt nach der Kollektion. `--since <YYYY-MM-DD>` behält nur Termine, die an diesem Tag oder danach beginnen, an diesem Tag oder danach wiederkehren oder als Einzelvorkommen dort liegen; dieselbe Regel gilt beim Übertragen ohne `--export`. `--export` und `--write` schließen sich aus. Jede Datei wird vor dem Ablegen wieder eingelesen und auf die erwartete Objektzahl geprüft. Details: [README des Pakets](./nextcloud-mailbox/README.md).

## Prüfungen

Alle Kommandos laufen im Hauptordner:

```bash
npm test             # Tests des Workspace-Pakets (Weiterleitung an nextcloud-mailbox)
npm run check        # Format- und Lint-Prüfung, verändert keine Dateien
npx tsc --noEmit     # Typprüfung über den gesamten Quelltext
```

## Lizenz

MIT — siehe [LICENSE](./LICENSE).
