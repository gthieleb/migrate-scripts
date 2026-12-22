# Kompaktstand

Stand: 2026-12-22, Commit `2855924` auf `main`, Pipeline grün (Node 20 und 22).

## Ziel

Nextcloud-Kalender und -Adressbücher nach mailbox.org übertragen, je Person in ein eigenes
Konto, mit dem Werkzeug `nextcloud-mailbox/migrate.py`. Danach Familien-Account einrichten und
die Kalender zwischen den Familienmitgliedern teilen.

## Erledigt

- Werkzeug fertig: Trockenlauf als Voreinstellung, `--write`, `--skip`, `--map`, `--config`,
  `--delay`, `--export`, `--since`, `--create-missing`, Erinnerungsreparatur, Dateiname gleich
  Kennung. 277 Tests, `tsc` sauber, `openspec validate --strict` gültig.
- Übertragung: Gunnar 2 Termine und 327 Kontakte, Katja 864 Termine ab 2025 und 784 Kontakte,
  beide am Ziel nachgezählt, Stichprobe stimmt, 0 Fehler.
- Ursache der 353 abgelehnten Objekte belegt: `ACTION:DISPLAY` ohne `DESCRIPTION` lehnt
  Open-Xchange mit „The supplied reminder is invalid" ab.
- Familien-Account aktiv, Abrechnung „Gemeinsame Abrechnung", drei Mitglieder: Nepomuk,
  Erika, Katja. Alle drei auf Tarif Light (1 €/Monat), Nepomuk bis 12.05.2028, Erika bis
  01.02.2028, Katja bis 29.10.2028.
- Vier Applikationspasswörter (Kalender und Adressbuch) in 1Password, Vault
  `Private-Automation`, Titel `mailbox.org — <Person> (CalDAV/CardDAV-Ziel)`. Nachweise:
  Gunnar, Katja `32cf0d3f`, Nepomuk `c9bc4516`, Erika `d51d933d`. Feldname uneinheitlich
  (`credential` bei Nepomuk und Erika, `password` bei Gunnar und Katja).
- Zugangsdateien `.env`, `.env.katja`, `.env.nepi`, `.env.erika`, Modus 600, per `.gitignore`
  ausgeschlossen.
- Katjas Kalender `Personal` ist für Gunnar und Nepomuk freigegeben (Rolle Betrachter). Am Ziel
  nachgewiesen: beide Konten führen `Katja Stolzenberg: Personal`.
- Aufgeräumt: das falsche E-Mail-App-Passwort von Erika und die alte Passwortkopie in
  `~/.cache/secret-intake/` sind gelöscht.

## Offen

- Adressbuch `Kontakte` von Katja für Gunnar und Nepomuk freigeben. Hängt an einer Anmeldung
  als Katja; der Menüpunkt reagiert im Automationsfenster nicht, der Weg über die Oberfläche
  (rechte Maustaste auf `Kontakte`, `Freigeben …`) ist der sichere Weg.
- Nepomuks eigener Kalender und seine Inhalte. In Nextcloud gab es keinen eigenen Kalender für
  ihn, seine Termine steckten in Katjas Sammlung. Entscheidung des Nutzers steht aus, das
  Thema ist bewusst zurückgestellt. Siehe Aufgabe 7.6.
- iPhone-Einstellungen per WhatsApp an Katja und Nepomuk. Rufnummern fehlen, und der
  WhatsApp-Dienst (Brücke `whatsapp-mcp-go-wa-bridge`) war am 21.12. nicht erreichbar.
- Aufgaben 7.6, 8.1, 10.1, 10.2 und das Archivieren des Changes.

## Entscheidungen

- Kalender und Adressbuch bekommen ein eigenes Applikationspasswort je Person, kein
  Web-Passwort. E-Mail-App-Passwörter funktionieren für `dav.mailbox.org` nicht.
- Katja behält den Namen `Personal` für ihren Kalender; die anderen Konten nutzen die
  Standardnamen von mailbox.org.
- Geheimwerte laufen über die Übertragungsseite und `op`, nie durch Chat oder Befehlszeile.
  Ablage nach Prüfsummenvergleich.

## Infrastruktur-Fakten

- Ziel-DAV: `https://dav.mailbox.org/caldav/` und `/carddav/`, Drosselung 100 ms, bei 429 und
  5xx wiederholen. `503 DBP-0003` heißt warten, nicht eingreifen.
- Familien-Account: neue Mitglieder starten immer mit Standard, Wechsel erst nach erster
  Anmeldung im Mitgliedskonto unter `Vertrag und Zahlung`. Light hat keinen Drive-Speicher.
- Katja: Kalender `Personal` `/caldav/Y2FsOi8vMC84Nw/`, Adressbuch `Kontakte` `/carddav/44/`.
- Gunnar: `gunnar@thielebein.net`, Kalender `Personal` `/caldav/Y2FsOi8vMC84Mg/`.
- Betriebswissen liegt im Skill `mailbox`.

## Nächster Schritt

Als Katja anmelden, Adressbuch `Kontakte` für Gunnar und Nepomuk freigeben und die Freigabe am
Ziel prüfen (beide Konten müssen `Katja Stolzenberg: Kontakte` führen).
