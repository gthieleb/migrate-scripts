# Design

## Context

Siehe `proposal.md`. Der Ist-Zustand, der die Entscheidungen bestimmt:

- Die Vitest-Konfiguration liegt im Hauptordner und schließt den Pfad `nextcloud-mailbox/tests/**` ein.
  Wird Vitest über das Workspace-Paket gestartet, ist das Arbeitsverzeichnis `nextcloud-mailbox/`,
  der Einschlusspfad zeigt dann auf `nextcloud-mailbox/nextcloud-mailbox/tests/**` und es wird keine
  Testdatei gefunden. Der Aufruf bricht mit Exit-Code 1 ab.
- Die Pipeline ruft genau diesen Aufruf auf, deshalb ist sie seit dem ersten Commit rot.
- `tsc --noEmit` aus dem Hauptordner und `biome check` über den Quelltext laufen bereits fehlerfrei.
- Die Testsuite deckt die Migrationslogik mit 44 Tests ab, alle grün bei Aufruf aus dem Hauptordner.
- Die Abhängigkeiten liegen als `package-lock.json` im Hauptordner, Installation erfolgt per Workspace.

## Goals / Non-Goals

**Goals**

- Jeder der beiden dokumentierten Testaufrufe führt dieselbe vollständige Suite aus.
- Die Pipeline prüft Installation, Typen, Tests und Format und ist auf Node 20 und 22 grün.
- Ein realer Lauf ist durchgeführt, geprüft und dokumentiert.

**Non-Goals**

- Kein Umbau der Migrationslogik, solange der Live-Lauf keinen Fehler zeigt.
- Keine neuen Zielsysteme, keine Lösch- oder Überschreibfunktion.
- Keine Aufnahme von Aufgaben, Dateien oder Gruppen-Kontakten.

## Decisions

**1. Vitest-Konfiguration wandert in das Paket, der Hauptordner bekommt nur Skripte.**
Ein `vitest.config.ts` in `nextcloud-mailbox/` mit dem Einschlusspfad `tests/**` ist relativ zum
Arbeitsverzeichnis des Pakets korrekt und funktioniert damit für beide Aufrufe, weil npm das
Arbeitsverzeichnis beim Workspace-Aufruf auf das Paket setzt. Alternative wäre ein zweiter
Aufrufpfad mit `--root`, was zwei Konfigurationen pflegen müsste.

**2. Der Hauptordner bekommt `test` und `check` als Weiterleitung.**
`npm test` ruft `npm test -w nextcloud-mailbox` auf, `npm run check` ruft die Biome-Prüfung über den
gesamten Quelltext. Damit gibt es genau einen Ort, an dem die Befehle stehen, und die Pipeline nutzt
dieselben Befehle wie ein Mensch.

**3. Die Pipeline installiert mit `npm ci` und prüft vier Schritte.**
Reihenfolge: `npm ci`, Tests, `tsc --noEmit`, `biome ci`. `npm ci` statt `npm install`, damit die
Pipeline an der gepflegten Sperrdatei hängt. Biome als eigener Schritt, weil Formatabweichungen sonst
erst beim nächsten lokalen Lauf auffallen.

**4. Der Live-Lauf wird in zwei Stufen gefahren, mit Bericht je Stufe.**
Erst Trockenlauf mit Bericht, Prüfung der Zahlen gegen die Erwartung des Nutzers, dann `--write` mit
eigenem Bericht. Das Schreiben ist nicht umkehrbar, weil das Werkzeug bewusst nicht löscht, deshalb
wird vor dem Schreiben eine Freigabe eingeholt. Rückweg bei falscher Zielzuordnung: betroffene
Zielkollektion von Hand leeren, nicht über das Werkzeug.

**5. Zugangsdaten kommen ausschließlich über die lokale `.env`.**
Die Datei ist bereits in `.gitignore`. Ist sie nicht vorhanden, wird sie aus `.env.example` erzeugt
und die Werte werden über einen Kanal eingesetzt, nicht im Gesprächsverlauf genannt.

**7. Auswahl und Zuordnung stehen in einer JSON-Datei, das Skript bleibt dünn.**
Entschieden am 2026-12-21: der Nutzer startet den Lauf selbst und will die Einstellungen ohne Codeänderung
anpassen. Deshalb liest die CLI die Datei (`--config`), statt dass das Startskript Argumente
zusammensetzt. Vorteile: das Einlesen ist in TypeScript testbar, Tippfehler in Schlüsseln fallen auf,
und Befehlszeilenangaben können die Datei übersteuern. `migrate.py` prüft nur `.env`, reicht Argumente
durch und übernimmt den Exit-Code. Das Startskript ist Python, nicht Shell (Vorgabe des Nutzers vom 2026-12-21). Alternative wäre eine
feste Argumentliste direkt im Skript gewesen, dann wäre jede Änderung an der Auswahl eine Codeänderung.

**8. Übertragung per Datei-Import statt tausender Schreibzugriffe.**
Entschieden am 2026-12-21 nach einem echten Lauf: mailbox.org hat nach rund 2100 Objekten mit 429 gebremst.
Nextcloud exportiert einen ganzen Kalender oder ein ganzes Adressbuch in einer Anfrage (`?export` liefert
eine fertige `.ics` beziehungsweise `.vcf`). mailbox.org importiert solche Dateien über das Kontextmenü von
Kalender und Adressbuch. Damit sind es fünf Dateien statt 5808 Schreibzugriffe. Die Drosselung im Werkzeug
bleibt trotzdem bestehen, weil sie für spätere Läufe und andere Ziele gebraucht wird. Katjas Kalender wird
vor dem Import auf Termine ab dem 2025-01-01 gefiltert; wiederkehrende Termine bleiben, wenn ihr Vorkommen
2025 oder später liegen kann.

**9. Exportdatei nur mit einer Bibliothek erzeugen.**
Entschieden am 2026-12-21 nach einem Fehlversuch: eine von Hand zusammengesetzte und gefilterte
Kalenderdatei wurde von mailbox.org ohne Meldung übernommen, der Zielkalender blieb leer. Die
selbstgebaute Datei war fehlerhaft: ein `END:VCALENDAR` zu viel und 26 Zeilen über der Faltgrenze.
Deshalb erzeugt das Werkzeug die Datei mit `ical.js` (bereits Abhängigkeit), prüft sie vor dem
Ablegen durch erneutes Einlesen und bricht bei Abweichung ab. Ein Import, der still nichts tut,
darf nicht als Erfolg gelten.

**10. Erinnerungen ohne Text werden repariert, nicht verworfen.**
Entschieden am 2026-12-21 nach einer Gegenprobe am echten Ziel. mailbox.org weist jeden Termin mit
einer Erinnerung `ACTION:DISPLAY` ohne `DESCRIPTION` mit Status 400 und „The supplied reminder is
invalid" zurück. Derselbe Termin ohne Erinnerung wird angenommen (201), mit Text ebenfalls (201).
Nextcloud erzeugt solche textlosen Erinnerungen, deshalb sind 353 von 4715 Quellobjekten betroffen.
Verwerfen würde Termine kosten; die Terminüberschrift als Erinnerungstext erhält Termin und
Erinnerung. Alternative wäre das Streichen der Erinnerung gewesen, dann klingelt der Termin nicht
mehr. Die Reparatur wird gezählt, damit sie nicht still geschieht.

## Risks / Trade-offs

- [Der Live-Lauf schreibt in das echte Konto und lässt sich nicht rückgängig machen] → Trockenlauf
  mit Zahlenabgleich vor dem Schreiben, ausdrückliche Freigabe dazwischen.
- [Ersatzzuordnung auf die erste Zielkollektion kann Objekte in die falsche Kollektion schreiben] →
  Trockenlaufbericht prüfen, bei unerwarteter Zuordnung `--calendars`/`--addressbooks` einschränken.
- [Beide Testaufrufe könnten künftig wieder auseinanderlaufen] → die Pipeline nutzt den Aufruf aus
  dem Hauptordner, der Aufruf im Paket bleibt der dokumentierte Weg; beide laufen in der Prüfung.

## Migration Plan

1. Konfiguration und Skripte ändern, alles lokal prüfen.
2. Pipeline-Datei ändern, Branch pushen, Lauf beobachten.
3. `.env` vorbereiten, Trockenlauf, Zahlen prüfen.
4. Nach Freigabe `--write` mit Bericht, Ergebnis gegen Trockenlauf abgleichen.
5. Ergebnis in der README des Pakets dokumentieren.

**6. `pre-commit` wird eingeführt, das Werkzeug liegt im festen Python-Umfeld.**
Entschieden am 2026-12-21: die Hooks kommen in dieses Repository. Das Werkzeug wird per `uv` in das
feste Umfeld `~/.venv` installiert, nicht als Systempaket. Damit gilt weiter: keine Installation in
das Betriebssystem, und der Aufruf ist reproduzierbar. Hooks: `gitleaks` als Geheimnisschutz,
dazu die Basisprüfungen aus `pre-commit-hooks` (Konfliktmarker, große Dateien, private Schlüssel,
defektes YAML, fehlende Zeilenumbrüche). Ein eigenes Container-Image nur für Hooks wäre für dieses
Repository unverhältnismäßig.

## Open Questions

Keine offenen Fragen.
