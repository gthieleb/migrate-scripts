# Spec Delta

## Purpose

Legt fest, wie die automatischen Prüfungen dieses Repositorys aufgerufen werden und wann sie als bestanden gelten.

## ADDED Requirements

### Requirement: Testkommando führt die vollständige Testsuite aus

Das im Workspace-Paket `nextcloud-mailbox` hinterlegte Testkommando MUST unabhängig vom Arbeitsverzeichnis alle Testdateien unter `nextcloud-mailbox/tests/` ausführen. Ein Aufruf, der keine Testdateien findet, MUST als Fehler gelten.

#### Scenario: Test aus dem Paketverzeichnis

- **WHEN** `npm test` innerhalb von `nextcloud-mailbox` ausgeführt wird
- **THEN** laufen alle Testdateien des Pakets und das Ergebnis meldet die Gesamtzahl der Tests

#### Scenario: Test aus dem Hauptordner

- **WHEN** `npm test -w nextcloud-mailbox` im Hauptordner ausgeführt wird
- **THEN** laufen dieselben Testdateien und der Aufruf endet mit Erfolg

### Requirement: Einheitliche Prüfskripte im Hauptordner

Der Hauptordner MUST Skripte bereitstellen, die Testlauf und Codeprüfung ohne Kenntnis der Workspace-Pfade starten.

#### Scenario: Prüfung mit einem Aufruf

- **WHEN** `npm run check` im Hauptordner ausgeführt wird
- **THEN** werden Formatierung und statische Analyse über den gesamten Quelltext ausgeführt

### Requirement: Pipeline prüft Installation, Typen, Tests und Format

Die Pipeline MUST bei Änderungen auf dem Hauptzweig und bei Pull Requests laufen. Sie MUST reproduzierbar installieren, die Testsuite ausführen, die Typprüfung durchführen und die Formatprüfung durchführen. Jeder fehlgeschlagene Schritt MUST die Pipeline fehlschlagen lassen.

#### Scenario: Fehlgeschlagener Test bricht die Pipeline ab

- **WHEN** ein Test im Hauptzweig fehlschlägt
- **THEN** meldet die Pipeline einen Fehler und der Lauf gilt als nicht bestanden

#### Scenario: Unterstützte Node-Versionen

- **WHEN** die Pipeline läuft
- **THEN** wird sie auf Node 20 und Node 22 ausgeführt und muss auf beiden Versionen bestehen
