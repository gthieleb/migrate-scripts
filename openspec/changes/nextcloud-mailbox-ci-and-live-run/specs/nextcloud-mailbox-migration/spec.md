# Spec Delta

## Purpose

Überträgt Kalender-Einträge (CalDAV) und Kontakte (CardDAV) von einer Nextcloud-Instanz zu mailbox.org, ohne Daten auf der Quelle zu verändern.

## ADDED Requirements

### Requirement: Trockenlauf als Standard

Das Werkzeug MUST ohne ausdrückliche Schreibanforderung (`--write`) keine Daten auf der Zielseite anlegen oder verändern. Es MUST je Quellkollektion berichten, wie viele Objekte übertragen würden.

#### Scenario: Lauf ohne Schreibschalter

- **WHEN** das Werkzeug ohne `--write` gestartet wird
- **THEN** werden ausschließlich lesende Anfragen an die Zielseite gestellt und je Kollektion die Anzahl der zu übertragenden Objekte ausgegeben

#### Scenario: Lauf mit Schreibschalter

- **WHEN** das Werkzeug mit `--write` gestartet wird
- **THEN** werden die Objekte auf der Zielseite angelegt

### Requirement: Objekttreue Übertragung

Jedes übertragene Objekt MUST als rohes iCal- beziehungsweise vCard-Objekt gesendet werden, wobei die im Objekt enthaltene UID unverändert bleibt.

#### Scenario: Kalendereintrag wird übertragen

- **WHEN** ein Kalendereintrag aus der Quelle gelesen wird
- **THEN** liegt er auf der Zielseite mit identischer UID und unverändertem Inhalt vor

### Requirement: Keine Überschreibung vorhandener Objekte

Existiert auf der Zielseite bereits ein Objekt mit derselben UID, MUST das Werkzeug dieses Objekt unverändert lassen und den Vorgang als übersprungen zählen. Eine Ablehnung durch die Zielseite wegen bestehender Ressource MUST NICHT als Fehler gewertet werden.

#### Scenario: Objekt existiert bereits im Ziel

- **WHEN** ein Objekt mit bereits vorhandener UID übertragen werden soll
- **THEN** bleibt das vorhandene Zielobjekt unverändert und der Vorgang erscheint im Ergebnis als übersprungen

### Requirement: Zuordnung der Kollektionen über den Namen

Das Werkzeug MUST Quellkalender und Quelladressbücher über ihren Namen ohne Beachtung der Groß- und Kleinschreibung einer Zielkollektion zuordnen. Findet es keine gleichnamige Zielkollektion, MUST es die erste verfügbare Zielkollektion verwenden und diese Zuordnung im Bericht ausweisen.

#### Scenario: Gleichnamige Kollektion vorhanden

- **WHEN** ein Quellkalender und eine Zielkollektion denselben Namen in abweichender Schreibweise tragen
- **THEN** werden die Objekte in diese Zielkollektion geschrieben

#### Scenario: Keine gleichnamige Kollektion vorhanden

- **WHEN** für einen Quellkalender keine Zielkollektion mit gleichem Namen existiert
- **THEN** werden die Objekte in die erste verfügbare Zielkollektion geschrieben und die Ersatzzuordnung im Bericht genannt

### Requirement: Auswahl einzelner Kollektionen

Das Werkzeug MUST die Übertragung auf ausdrücklich genannte Kalender (`--calendars`) oder Adressbücher (`--addressbooks`) einschränken können. Nicht genannte Kollektionen MUST unberücksichtigt bleiben.

#### Scenario: Einschränkung auf einen Kalender

- **WHEN** das Werkzeug mit `--calendars "Persönlich"` gestartet wird
- **THEN** werden nur Objekte aus diesem Kalender bearbeitet

### Requirement: Ausschluss von Quellkollektionen

Das Werkzeug MUST einzelne Quellkollektionen per Namen ausschließen können (`--skip <name>`, mehrfach angebbar, ohne Beachtung der Groß- und Kleinschreibung). Ausgeschlossene Kollektionen MUST im Bericht als ausgelassen erscheinen und dürfen kein Objekt übertragen.

#### Scenario: Virtueller Quellkalender wird ausgeschlossen

- **WHEN** das Werkzeug mit `--skip "Contact birthdays"` läuft
- **THEN** werden dessen Objekte nicht geladen und nicht übertragen, und der Bericht nennt die Kollektion als ausgelassen

### Requirement: Ausdrückliche Zuordnung von Kollektionen

Das Werkzeug MUST eine Zuordnung Quelle zu Ziel per Namen annehmen können (`--map <quelle>=<ziel>`, mehrfach angebbar, ohne Beachtung der Groß- und Kleinschreibung). Eine ausdrückliche Zuordnung MUST Vorrang vor der Zuordnung über gleiche Namen und vor der Ersatzzuordnung haben. Existiert das genannte Ziel nicht, MUST das Werkzeug mit einer verständlichen Meldung abbrechen, bevor Objekte übertragen werden.

#### Scenario: Abweichende Namen werden verbunden

- **WHEN** das Werkzeug mit `--map "Contacts=Kontakte"` läuft
- **THEN** landen die Objekte des Quelladressbuchs Contacts im Zieladressbuch Kontakte

#### Scenario: Ziel der Zuordnung fehlt

- **WHEN** die genannte Zielkollektion auf der Zielseite nicht existiert und das Anlegen nicht erlaubt ist
- **THEN** bricht das Werkzeug ab und überträgt nichts

### Requirement: Fehlende Zielkollektionen werden angelegt

Mit der ausdrücklichen Erlaubnis (`--create-missing`) MUST das Werkzeug eine genannte, aber fehlende Zielkollektion anlegen: einen Kalender per `MKCALENDAR`, ein Adressbuch per `MKCOL` mit dem Typ Adressbuch. Ohne diese Erlaubnis MUST es beim bisherigen Abbruch bleiben. Im Trockenlauf MUST das Werkzeug das Anlegen nur ankündigen und nichts anlegen. Ein bereits vorhandener Name MUST als vorhanden gelten und keinen Fehler auslösen.

#### Scenario: Kalender wird angelegt

- **WHEN** das Werkzeug mit `--create-missing --map "Personal (katja)=Personal"` läuft und der Zielkalender `Personal` fehlt
- **THEN** legt es den Kalender an und schreibt die Objekte hinein

#### Scenario: Trockenlauf kündigt nur an

- **WHEN** derselbe Lauf ohne `--write` stattfindet
- **THEN** nennt der Bericht den anzulegenden Kalender, und auf der Zielseite entsteht nichts

#### Scenario: Kollektion ist schon da

- **WHEN** die genannte Zielkollektion bereits existiert
- **THEN** wird sie verwendet, ohne dass ein Fehler gemeldet wird

### Requirement: Ressourcenname entspricht der Kennung

Beim Schreiben MUST der Ressourcenname eines Objekts auf der Zielseite die Kennung des Objekts sein. Zeichen, die im Pfad nicht zulässig sind, MUST kodiert werden; zulässige Zeichen wie `@` MUST unverändert bleiben. Grund: Open-Xchange lehnt Objekte ab, deren Kennung und Ressourcenname voneinander abweichen, und zwar mit Status 400 ohne brauchbare Begründung.

#### Scenario: Kennung mit At-Zeichen

- **WHEN** ein Termin die Kennung `040000008200E0@example` trägt
- **THEN** lautet der Ressourcenname auf der Zielseite genauso und wird nicht verändert

#### Scenario: Kennung mit Schrägstrich

- **WHEN** eine Kennung ein Zeichen enthält, das im Pfad nicht zulässig ist
- **THEN** wird dieses Zeichen kodiert, der Rest der Kennung bleibt unverändert

### Requirement: Zeitfilter auch beim Übertragen

Mit `--since <datum>` MUST das Werkzeug auch beim Schreiben zur Zielseite nur Termine übertragen, deren Beginn am Stichtag oder danach liegt, sowie wiederkehrende Termine, deren Vorkommen am Stichtag oder danach liegen kann. Kontakte MUST unberührt bleiben. Der Bericht MUST je Kalender die Zahl der wegen des Stichtags ausgelassenen Termine nennen. Die Regel für den Stichtag MUST dieselbe sein wie beim Export.

#### Scenario: Termin vor dem Stichtag wird nicht geschrieben

- **WHEN** ein Lauf mit `--since 2025-01-01 --write` läuft und ein Termin beginnt 2019 ohne Wiederholung
- **THEN** wird dieser Termin nicht zur Zielseite übertragen und im Bericht als ausgelassen gezählt

#### Scenario: Wiederkehrender Termin bleibt

- **WHEN** derselbe Lauf einen Termin von 2019 trifft, der sich jährlich ohne Ende wiederholt
- **THEN** wird er übertragen

### Requirement: Bericht als Datei

Auf Anforderung (`--report <pfad>`) MUST das Werkzeug einen Bericht schreiben, der je Kollektion die Anzahl übertragener, übersprungener und fehlgeschlagener Objekte enthält.

#### Scenario: Bericht wird angefordert

- **WHEN** das Werkzeug mit `--report bericht.json` läuft
- **THEN** liegt nach dem Lauf eine Datei `bericht.json` mit den Zählern je Kollektion vor

### Requirement: Verbindungsprüfung vor der Migration

Vor dem ersten Schreibzugriff MUST das Werkzeug die Erreichbarkeit und die Berechtigung beider Seiten prüfen. Schlägt die Prüfung fehl, MUST es mit einer verständlichen Meldung zum fehlenden oder falschen Zugangsdatum abbrechen, ohne Objekte zu übertragen.

#### Scenario: Ungültiges Zielpasswort

- **WHEN** die Zielseite die Anmeldung ablehnt
- **THEN** bricht das Werkzeug mit einem Hinweis auf das App-Passwort ab und überträgt nichts

### Requirement: Virtuelle und nicht unterstützte Kollektionen bleiben unberücksichtigt

Das Werkzeug MUST die Postfach-Kollektionen der Terminplanung, virtuelle Kalender wie den Geburtstagskalender und reine Aufgabenkollektionen auf der Zielseite überspringen. Eine Ablehnung durch die Zielseite bei virtuellen Kollektionen MUST NICHT als Fehler gezählt werden.

#### Scenario: Geburtstagskalender in der Quelle

- **WHEN** die Quelle einen virtuellen Geburtstagskalender enthält
- **THEN** wird dieser nicht übertragen und nicht als Fehler gezählt

### Requirement: Drosselung zwischen Schreibzugriffen

Das Werkzeug MUST zwischen aufeinanderfolgenden Schreibzugriffen eine Pause einhalten. Die Pause MUST einstellbar sein und einen von Null verschiedenen Standardwert haben.

#### Scenario: Standardpause

- **WHEN** das Werkzeug ohne eigene Pausenangabe läuft
- **THEN** liegen zwischen zwei Schreibzugriffen messbare Pausen

#### Scenario: Eigene Pause

- **WHEN** die Pause ausdrücklich größer gesetzt wird
- **THEN** verwendet das Werkzeug den angegebenen Wert

### Requirement: Wiederholung bei Ratenbegrenzung und Serverfehlern

Lehnt die Zielseite einen Schreibzugriff mit HTTP 429 oder einem Status zwischen 500 und 599 ab, MUST das Werkzeug den Zugriff nach einer Wartezeit wiederholen. Eine genannte Wartezeit (`Retry-After`) MUST beachtet werden, sonst MUST die Wartezeit mit jedem Versuch wachsen. Nach einer begrenzten Zahl von Versuchen MUST der Vorgang als Fehler gezählt werden, ohne den Lauf abzubrechen.

#### Scenario: Zielseite bremst den Lauf

- **WHEN** die Zielseite einen Schreibzugriff mit 429 ablehnt
- **THEN** wartet das Werkzeug und wiederholt den Zugriff, statt ihn sofort als Fehler zu zählen

#### Scenario: Dauerhafte Ablehnung

- **WHEN** ein Objekt auch nach allen Versuchen abgelehnt wird
- **THEN** wird es als Fehler gezählt und der Lauf setzt mit dem nächsten Objekt fort

### Requirement: Fehlermeldungen nennen Status und Antwort

Bei einem abgelehnten Schreibzugriff MUST die Fehlermeldung im Bericht den HTTP-Status und einen kurzen Auszug der Antwort der Zielseite enthalten, damit die Ursache ohne Nachstellen erkennbar ist.

#### Scenario: Abgelehntes Objekt

- **WHEN** die Zielseite ein Objekt mit Status 400 ablehnt
- **THEN** enthält die Fehlermeldung den Status 400 und einen Auszug des Antworttexts

### Requirement: Erinnerungen ohne Text werden ergänzt

Trägt eine Erinnerung eines Kalenderobjekts `ACTION:DISPLAY`, aber keinen Text (`DESCRIPTION`), MUST das Werkzeug die Terminüberschrift als Text ergänzen, bevor es schreibt. Fehlt auch die Überschrift, MUST ein fester Ersatztext verwendet werden. Erinnerungen mit Text MUST unverändert bleiben. Die Zahl der Ergänzungen MUST je Kollektion im Bericht erscheinen.

#### Scenario: Erinnerung ohne Text

- **WHEN** ein Termin eine Erinnerung ohne `DESCRIPTION` trägt
- **THEN** wird der Termin mit einer Erinnerung übertragen, die die Terminüberschrift als Text trägt, und im Bericht gezählt

#### Scenario: Erinnerung mit Text

- **WHEN** eine Erinnerung bereits einen Text hat
- **THEN** bleibt sie unverändert und wird nicht gezählt

#### Scenario: Überschrift fehlt ebenfalls

- **WHEN** weder Erinnerungstext noch Terminüberschrift vorhanden sind
- **THEN** wird ein fester Ersatztext eingesetzt und die Ergänzung gezählt

### Requirement: Keine Veränderung der Quelle

Das Werkzeug MUST auf der Quellseite ausschließlich lesend arbeiten.

#### Scenario: Lauf gegen die Quelle

- **WHEN** eine Migration vollständig durchläuft
- **THEN** wurden auf der Quellseite keine Objekte angelegt, verändert oder gelöscht
