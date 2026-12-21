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

## Prüfungen

Alle Kommandos laufen im Hauptordner:

```bash
npm test             # Tests des Workspace-Pakets (Weiterleitung an nextcloud-mailbox)
npm run check        # Format- und Lint-Prüfung, verändert keine Dateien
npx tsc --noEmit     # Typprüfung über den gesamten Quelltext
```

## Lizenz

MIT — siehe [LICENSE](./LICENSE).
