# Proposal

## Why

Das Tool `nextcloud-mailbox` ist seit dem ersten Commit (2026-09-09) unverändert und wurde nie gegen echte Systeme ausgeführt. Zusätzlich ist das dokumentierte Testkommando `npm test -w nextcloud-mailbox` defekt (Vitest findet keine Testdateien), weshalb die GitHub-Pipeline seit dem ersten Lauf rot ist. Ohne grüne Prüfungen und ohne einen verifizierten Lauf ist nicht belegt, dass Kalender und Kontakte tatsächlich korrekt von Nextcloud nach mailbox.org übertragen werden.

## What Changes

- Testaufruf reparieren: Vitest-Konfiguration so legen, dass `npm test -w nextcloud-mailbox` und der Aufruf aus dem Repo-Hauptordner beide die 44 vorhandenen Tests ausführen.
- Root-Skripte ergänzen, damit Prüfungen aus dem Hauptordner einheitlich startbar sind (`test`, `check`).
- GitHub-Pipeline instand setzen: reproduzierbare Installation (`npm ci`), Testlauf, Typprüfung und Biome-Prüfung auf Node 20 und 22.
- Den Lauf wiederholbar machen: Auswahl, Zuordnungen und Berichtspfad stehen in einer Konfigurationsdatei, gestartet wird über ein Python-Skript, Trockenlauf bleibt die Voreinstellung.
- Einen echten Migrationslauf ermöglichen: zuerst Trockenlauf gegen die reale Nextcloud-Instanz, Ergebnis prüfen, dann Übertragung mit `--write` und Bericht als JSON ablegen. Den Schreiblauf startet der Nutzer selbst über das Skript.
- Ergebnis des Laufs dokumentieren (was übertragen wurde, was übersprungen wurde, welche Grenzen sichtbar wurden).
- OpenSpec als Planungsgrundlage im Repo etablieren.

Nicht Teil dieses Changes: neue Funktionen wie WebDAV-Dateien, Aufgaben (VTODO) oder Gruppen-Kontakte, sowie Löschungen oder Überschreiben auf der Zielseite.

## Capabilities

### New Capabilities

- `nextcloud-mailbox-migration`: Verhalten des Migrationswerkzeugs beim Lauf gegen Nextcloud und mailbox.org (Trockenlauf als Standard, Schreiben nur auf Anforderung, Umgang mit Duplikaten, Berichtsausgabe, Abbruch bei Verbindungsfehlern).
- `repo-quality-gates`: Verhalten der Prüfungen im Repository (Testkommando führt die gesamte Testsuite aus, Pipeline prüft Typen und Format und ist auf den unterstützten Node-Versionen grün).
- `migration-run-config`: Wiederholbarer Lauf über eine Konfigurationsdatei und ein Startskript, mit Trockenlauf als Voreinstellung.

### Modified Capabilities

Keine. Es gibt noch keine Haupt-Spezifikationen in diesem Repository.

## Impact

- `vitest.config.ts`, `package.json` (Root und Workspace), `nextcloud-mailbox/package.json`
- `.github/workflows/ci.yml`
- `nextcloud-mailbox/README.md` (Lauf dokumentieren, Testkommando korrigieren)
- Lokale `.env` mit App-Passwörtern (nicht im Repository, ist bereits in `.gitignore`)
- Neu: `openspec/` (Konfiguration und Change-Artefakte)
- Externe Systeme: die produktive Nextcloud-Instanz (nur lesend) und das mailbox.org-Konto (schreibend bei `--write`)
