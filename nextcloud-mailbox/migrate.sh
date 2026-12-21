#!/usr/bin/env bash
# Startet die Migration Nextcloud -> mailbox.org mit fester Konfigurationsdatei.
# Ohne --write läuft ein Trockenlauf, der in einen eigenen Bericht schreibt.
set -euo pipefail

# Von überall startbar: immer im Verzeichnis dieses Skripts arbeiten.
cd "$(dirname "${BASH_SOURCE[0]}")"

if [[ ! -f .env ]]; then
  cat >&2 <<'EOF'
Fehler: Die Datei .env fehlt in diesem Verzeichnis.
Bitte .env.example nach .env kopieren und diese Werte setzen:
  NC_URL, NC_USER, NC_APP_PASSWORD, MAILBOX_EMAIL, MAILBOX_PASSWORD
Ohne diese Zugangsdaten läuft keine Migration.
EOF
  exit 1
fi

write=0
for arg in "$@"; do
  if [[ "$arg" == "--write" ]]; then
    write=1
  fi
done

extra_args=(--config migrate.config.json)
if [[ "$write" -eq 0 ]]; then
  # Trockenlauf bekommt einen eigenen Bericht, damit die Schreibbilanz erhalten bleibt.
  extra_args+=(--report dry-run-report.json)
fi

exec node --env-file=.env --import=tsx src/cli/migrate.ts "${extra_args[@]}" "$@"
