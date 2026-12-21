# Spec Delta

## Purpose

Macht einen Migrationslauf ohne lange Befehlszeile wiederholbar: die Auswahl der Kollektionen, die Zuordnungen und der Berichtspfad stehen in einer Datei, gestartet wird über ein Python-Skript.

## ADDED Requirements

### Requirement: Konfigurationsdatei für den Lauf

Das Werkzeug MUST eine JSON-Konfigurationsdatei annehmen können (`--config <pfad>`), die ausgeschlossene Quellkollektionen, ausdrückliche Zuordnungen und den Pfad des Berichts enthält. Fehlt die Datei oder ist sie kein gültiges JSON, MUST das Werkzeug mit einer verständlichen Meldung abbrechen, bevor Objekte geladen oder übertragen werden.

#### Scenario: Lauf mit Konfigurationsdatei

- **WHEN** das Werkzeug mit `--config migrate.config.json` läuft und die Datei Ausschlüsse und Zuordnungen enthält
- **THEN** werden diese Ausschlüsse und Zuordnungen angewandt und der Bericht an den in der Datei genannten Pfad geschrieben

#### Scenario: Konfigurationsdatei fehlt

- **WHEN** `--config` auf einen nicht vorhandenen Pfad zeigt
- **THEN** bricht das Werkzeug mit einem Konfigurationsfehler ab und überträgt nichts

### Requirement: Unbekannte Angaben in der Konfiguration werden abgelehnt

Enthält die Konfigurationsdatei einen Schlüssel, den das Werkzeug nicht kennt, MUST es mit einer Meldung abbrechen, die den unbekannten Schlüssel nennt. Damit fällt ein Tippfehler auf, statt still ignoriert zu werden.

#### Scenario: Tippfehler im Schlüssel

- **WHEN** die Datei den Schlüssel `skips` statt `skip` enthält
- **THEN** bricht das Werkzeug ab und nennt `skips` in der Meldung

### Requirement: Befehlszeile hat Vorrang vor der Konfigurationsdatei

Wird eine Angabe sowohl in der Konfigurationsdatei als auch auf der Befehlszeile gemacht, MUST die Angabe der Befehlszeile gelten.

#### Scenario: Berichtspfad doppelt angegeben

- **WHEN** die Datei einen Berichtspfad nennt und die Befehlszeile zusätzlich `--report` setzt
- **THEN** wird der Bericht an den Pfad aus der Befehlszeile geschrieben

### Requirement: Startskript für den Lauf

Im Paket MUST ein ausführbares Python-Skript `migrate.py` liegen, das die Konfigurationsdatei verwendet, die Zugangsdaten aus `.env` lädt und ohne weitere Angabe einen Trockenlauf ausführt. Erst die Weitergabe von `--write` MUST schreiben. Der Exit-Code des Werkzeugs MUST vom Skript übernommen werden. Das Skript MUST nur die Python-Standardbibliothek verwenden.

#### Scenario: Aufruf ohne Argumente

- **WHEN** `./migrate.py` im Paketverzeichnis ausgeführt wird
- **THEN** läuft ein Trockenlauf mit den Angaben aus der Konfigurationsdatei, es wird nichts übertragen und der Exit-Code ist 0

#### Scenario: Aufruf mit Schreibschalter

- **WHEN** `./migrate.py --write` ausgeführt wird
- **THEN** werden die Objekte übertragen und der Bericht geschrieben

#### Scenario: Fehlende Zugangsdaten

- **WHEN** die Datei `.env` fehlt
- **THEN** bricht das Skript mit einer Meldung ab, die auf `.env.example` verweist, und führt keine Migration aus
