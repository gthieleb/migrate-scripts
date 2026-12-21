## Purpose

Übertragung per Datei: eine Kollektion der Quelle wird in eine Datei geschrieben, die die Zielseite
über ihren Import einliest. Gedacht für Ziele, die viele Einzelzugriffe begrenzen.

## ADDED Requirements

### Requirement: Export einer Kollektion als Datei

Das Werkzeug MUST je Kalender eine Datei im iCalendar-Format und je Adressbuch eine Datei im
vCard-Format erzeugen können. Quellseitig MUST dabei ausschließlich gelesen werden. Der Dateiname
MUST die Herkunft erkennen lassen und frei wählbar sein.

#### Scenario: Kalender exportieren

- **WHEN** ein Kalender exportiert wird
- **THEN** liegt eine Datei vor, die alle Objekte dieses Kalenders in einem Kalenderrahmen enthält

#### Scenario: Adressbuch exportieren

- **WHEN** ein Adressbuch exportiert wird
- **THEN** liegt eine Datei vor, die alle Kontakte dieses Adressbuchs enthält

### Requirement: Zeitfilter für Kalenderexporte

Der Export MUST auf einen Stichtag eingeschränkt werden können. Behalten werden Termine, deren
Beginn am Stichtag oder danach liegt, sowie wiederkehrende Termine, deren Vorkommen am Stichtag
oder danach liegen kann. Alle übrigen Termine MUST weggelassen werden. Das Werkzeug MUST die Zahl
der gelesenen und der behaltenen Termine berichten.

#### Scenario: Termin vor dem Stichtag

- **WHEN** ein Termin vor dem Stichtag beginnt und sich nicht wiederholt
- **THEN** fehlt er in der Ausgabedatei

#### Scenario: Wiederkehrender Termin aus der Vergangenheit

- **WHEN** ein Termin vor dem Stichtag beginnt und sich über den Stichtag hinaus wiederholt
- **THEN** ist er in der Ausgabedatei enthalten

### Requirement: Gültige Ausgabedateien

Die Ausgabedatei MUST mit einer Bibliothek für iCalendar beziehungsweise vCard erzeugt werden, nicht
durch Zusammenfügen von Text. Vor dem Schreiben MUST das Werkzeug die Datei selbst wieder einlesen
und MUST bei einem Fehler oder einer Abweichung der Objektzahl den Export abbrechen, statt eine
unbrauchbare Datei zu hinterlassen. Die Kopfzeilen und Zeitzonenblöcke, auf die die Objekte
verweisen, MUST in der Datei enthalten sein.

#### Scenario: Erzeugte Datei wird geprüft

- **WHEN** der Export abgeschlossen ist
- **THEN** lässt sich die Datei fehlerfrei einlesen und enthält genau die berichtete Zahl von Objekten

#### Scenario: Prüfung schlägt fehl

- **WHEN** die erzeugte Datei sich nicht einlesen lässt
- **THEN** endet der Export mit einem Fehler und die Datei wird nicht abgelegt
