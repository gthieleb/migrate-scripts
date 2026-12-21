# Tasks

## 1. Testaufruf und Prüfskripte

- [x] 1.1 Vitest-Konfiguration in `nextcloud-mailbox/` anlegen (Einschluss `tests/**`, Node-Umgebung, Mocks zurücksetzen wie bisher) und die Konfiguration im Hauptordner entfernen. Prüfen: `npm test` in `nextcloud-mailbox` findet die Testdateien.
- [x] 1.2 Im Hauptordner die Skripte `test` (Weiterleitung an den Workspace) und `check` (Biome über den Quelltext) ergänzen. Prüfen: `npm test` und `npm run check` laufen im Hauptordner mit Exit-Code 0.
- [x] 1.3 README im Hauptordner und im Paket auf die tatsächlich funktionierenden Kommandos umstellen. Prüfen: beide genannten Kommandos laufen wie beschrieben.
- [x] 1.4 Testsuite im Paketverzeichnis ausführen. Prüfen: 44 Tests grün, Ausgabe nennt die Gesamtzahl.

## 2. Pipeline

- [x] 2.1 CI-Workflow auf `npm ci`, Testlauf, `tsc --noEmit` und `biome ci` umstellen. Prüfen: `act`-Ersatz entfällt, deshalb lokale Gegenprobe mit denselben Kommandos in einem leeren `node_modules`-Zustand (`npm ci` erneut) mit Exit-Code 0.
- [x] 2.2 Branch pushen und den Pipeline-Lauf auf Node 20 und 22 beobachten. Prüfen: `gh run list` zeigt für beide Versionen Erfolg.

## 3. Live-Lauf vorbereiten

- [x] 3.1 Lokale `.env` aus `.env.example` erzeugen und die Werte über den vereinbarten Kanal einsetzen, ohne Werte im Gespräch zu nennen. Prüfen: Datei existiert, ist nicht versioniert (`git status` zeigt sie nicht), Werte stammen aus der Eingabe des Nutzers.
- [x] 3.2 Trockenlauf mit Bericht starten (`--report dry-run-report.json`). Prüfen: Lauf endet ohne Fehler, Bericht nennt je Kollektion die Anzahl der Objekte.
- [ ] 3.3 Zahlen aus dem Trockenlauf gegen die Erwartung des Nutzers abgleichen und die Zielzuordnung je Kalender und Adressbuch prüfen. Prüfen: Nutzer bestätigt die Zuordnung, oder die Auswahl wird per `--calendars`/`--addressbooks` eingeschränkt und der Trockenlauf wiederholt.

- [x] 3.4 Zielkollektionen in mailbox.org anlegen (Kalender `Personal`, `Personal (katja)`, Adressbuch `Kontakte (katja)`). Prüfen: `fetchCalendars` und `fetchAddressBooks` auf der Zielseite nennen sie.
- [x] 3.5 CLI-Optionen `--skip <name>` und `--map <quelle>=<ziel>` implementieren, samt Tests für Ausschluss, Vorrang der Zuordnung und Abbruch bei fehlendem Ziel. Prüfen: `npm test` grün, neue Tests decken beide Optionen ab.
- [x] 3.6 Trockenlauf mit Ausschlüssen und Zuordnungen wiederholen. Prüfen: Bericht zeigt `Personal` → `Personal`, `Personal (katja)` → `Personal (katja)`, `Contacts` → `Kontakte`, `Contacts (katja)` → `Kontakte (katja)`, und die virtuellen Sammlungen fehlen.

## 4. Konfigurationsdatei und Startskript

- [x] 4.1 CLI-Option `--config <pfad>` einbauen: JSON mit `skip`, `map` und `report`; unbekannte Schlüssel führen zum Abbruch mit Nennung des Schlüssels; Befehlszeile hat Vorrang. Prüfen: Tests decken gültige Datei, fehlende Datei, falsches JSON, unbekannten Schlüssel und Vorrang ab.
- [x] 4.2 `nextcloud-mailbox/migrate.config.json` mit den vereinbarten Ausschlüssen und Zuordnungen anlegen und im Paket dokumentieren. Prüfen: Trockenlauf über die Datei liefert dieselbe Zuordnung wie der Lauf mit Einzeloptionen.
- [x] 4.3 `nextcloud-mailbox/migrate.py` als Python-Skript mit Standardbibliothek anlegen (ersetzt das Shell-Skript): Konfigurationsdatei verwenden, `.env` prüfen und mit klarer Meldung auf `.env.example` verweisen, Argumente durchreichen, Exit-Code übernehmen, ausführbar machen. Prüfen: `./migrate.py` startet den Trockenlauf, `./migrate.py` ohne `.env` bricht mit der Meldung ab, und ein Python-Test deckt den Aufbau der Kommandozeile ab.
- [x] 4.4 Beide READMEs auf den Skriptaufruf umstellen (Trockenlauf, Schreiblauf, Konfigurationsdatei). Prüfen: die beschriebenen Aufrufe stimmen mit dem Python-Skript überein.

## 5. Drosselung und Fehlerdiagnose

- [x] 5.1 Drosselung einbauen: Pause zwischen Schreibzugriffen mit einstellbarem Wert und sicherem Standard, konfigurierbar über `--delay` und Konfigurationsdatei. Prüfen: Tests decken Standard, Überschreiben und die Wirkung auf die Aufrufreihenfolge ab.
- [x] 5.2 Wiederholung bei 429 und 5xx mit `Retry-After` und wachsendem Abstand, begrenzte Versuchszahl, danach Fehlerzählung ohne Abbruch. Prüfen: Tests mit nachgestellten Antworten 429, 500 und dauerhafter Ablehnung.
- [x] 5.3 Fehlermeldungen um Statuscode und kurzen Antwortauszug ergänzen. Prüfen: Test prüft, dass die Meldung beides enthält.
- [ ] 5.4 Ursache der 353 abgelehnten Kalenderobjekte (Status 400) mit dem erweiterten Fehlertext bestimmen und dokumentieren. Prüfen: Ursache benannt, Entscheidung getroffen, ob diese Objekte übertragen werden können.

## 6. Übertragung durchführen

- [ ] 6.1 Export-Modus im Werkzeug bauen: `--export <verzeichnis>` schreibt je gewählter Kollektion eine Datei (`<kollektion>.ics` beziehungsweise `<kollektion>.vcf`), erzeugt mit `ical.js`, liest die Datei vor dem Ablegen zur Kontrolle wieder ein und bricht bei Abweichung ab. Prüfen: Tests decken Kalender, Adressbuch, Rundlauf (schreiben, einlesen, gleiche Objektzahl) und den Abbruch bei fehlerhafter Datei ab.
- [ ] 6.2 Zeitfilter `--since <datum>` im Export: Termine ab dem Stichtag, wiederkehrende Termine mit möglichem Vorkommen ab dem Stichtag. Prüfen: Tests decken Termin davor, Termin danach, wiederkehrenden Termin aus der Vergangenheit mit und ohne Ende ab.
- [ ] 6.3 Export für die vier gewählten Kollektionen ausführen: `Personal (katja)` mit `--since 2025-01-01`, dazu `Kontakte` und `Kontakte (katja)` ohne Filter. Prüfen: Werkzeug meldet je Datei gelesene, behaltene und geschriebene Objekte, Rundlaufprüfung bestanden.
- [ ] 6.4 Ziel aufräumen: den teilbefüllten Kalender `Personal (katja)` im mailbox.org löschen und leer neu anlegen. Prüfen: Kalender hat 0 Termine.
- [ ] 6.5 Import über die Oberfläche: `Personal (katja)` mit der gefilterten Kalenderdatei, `Kontakte` und `Kontakte (katja)` mit den Adressbuchdateien. Prüfen: nach dem Import zeigt der Kalender Termine, und die Zahl entspricht der Datei.
- [ ] 6.6 Zahlen auf der Zielseite gegen die Quelle prüfen (Kalender und Adressbücher). Prüfen: Differenz je Kollektion ist erklärt.
- [ ] 6.7 Stichprobe auf der Zielseite: je Kalender und Adressbuch ein übertragenes Objekt im mailbox.org-Webinterface öffnen und mit der Quelle vergleichen. Prüfen: Inhalt und Datum stimmen überein.
- [ ] 6.8 Ergebnis in `nextcloud-mailbox/README.md` dokumentieren (Datum, übertragene und übersprungene Mengen, aufgetretene Besonderheiten). Prüfen: Abschnitt vorhanden und mit den gemeldeten Zahlen konsistent.
- [ ] 6.9 Berichtsdateien und `.env` dürfen nicht versioniert werden. Prüfen: `git status` zeigt weder `.env` noch `*-report.json`.

## 7. Vorprüfung vor dem Commit

- [x] 7.1 `.pre-commit-config.yaml` mit `gitleaks` und den Basisprüfungen aus `pre-commit-hooks` anlegen und sinnvolle Ausschlüsse für `node_modules/` und Berichtsdateien eintragen. Prüfen: `pre-commit run --all-files` endet ohne Befund.
- [x] 7.2 `pre-commit` per `uv` in `~/.venv` bereitstellen und im Repository aktivieren (`pre-commit install`). Prüfen: `.git/hooks/pre-commit` existiert, ein normaler Commit läuft durch die Hooks.
- [x] 7.3 Gegenprobe für den Geheimnisschutz: eine Wegwerfdatei mit einem erkennbaren Testschlüssel anlegen, `pre-commit run --files` darauf anwenden, Blockade beobachten und die Datei wieder löschen. Prüfen: der Hook blockiert, nach dem Löschen ist der Arbeitsbaum sauber.

## 8. Abschluss

- [ ] 8.1 `openspec validate nextcloud-mailbox-ci-and-live-run --strict` und `npx tsc --noEmit` und `npm test` ausführen. Prüfen: alle drei ohne Fehler.
- [ ] 8.2 Ergebnisse committen und pushen, Pipeline erneut beobachten. Prüfen: Pipeline grün, Arbeitsbaum ohne ungewollte Dateien.

## Workflow follow-up

- Archivieren des Changes erst nach Abschluss aller Aufgaben, mit `openspec archive`.
