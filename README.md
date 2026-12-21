# migrate-scripts

Sammlung von Migrationsskripten für DAV-basierte Dienste.

| Skript | Richtung | Protokolle |
|---|---|---|
| [`nextcloud-mailbox/`](./nextcloud-mailbox/) | Nextcloud → mailbox.org | CalDAV (Kalender), CardDAV (Kontakte) |

Jedes Unterverzeichnis ist ein eigenes npm-Workspace-Package mit eigenem CLI-Einstieg und eigener README.

## Setup

```bash
npm install          # installiert alle Workspaces
npm test -w nextcloud-mailbox
```

## Lizenz

MIT — siehe [LICENSE](./LICENSE).
