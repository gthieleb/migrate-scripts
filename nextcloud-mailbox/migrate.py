#!/usr/bin/env python3
"""Startet die Migration Nextcloud -> mailbox.org mit fester Konfigurationsdatei.

Ohne ``--write`` läuft ein Trockenlauf, der in einen eigenen Bericht schreibt.
Das Skript braucht nur die Python-Standardbibliothek.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

CONFIG_FILE = "migrate.config.json"
ENV_FILE = ".env"
DRY_RUN_REPORT = "dry-run-report.json"
NODE_PROGRAM = "node"
NODE_BASE_ARGUMENTS = [
    "node",
    "--env-file=.env",
    "--import=tsx",
    "src/cli/migrate.ts",
]
REQUIRED_VARIABLES = (
    "NC_URL",
    "NC_USER",
    "NC_APP_PASSWORD",
    "MAILBOX_EMAIL",
    "MAILBOX_PASSWORD",
)

MISSING_ENV_MESSAGE = """Fehler: Die Datei .env fehlt in diesem Verzeichnis.
Bitte .env.example nach .env kopieren und diese Werte setzen:
  NC_URL, NC_USER, NC_APP_PASSWORD, MAILBOX_EMAIL, MAILBOX_PASSWORD
Ohne diese Zugangsdaten läuft keine Migration."""

MISSING_NODE_MESSAGE = """Fehler: Das Programm node wurde nicht gefunden.
Bitte Node.js ab Version 20 installieren und erneut starten."""


def build_command(
    argv: list[str], config_path: str = CONFIG_FILE
) -> list[str]:
    """Baut die Argumentliste für ``node``.

    Die Konfigurationsdatei kommt zuerst. Im Trockenlauf folgt ein eigener
    Bericht, damit die Schreibbilanz erhalten bleibt. Dieser Bericht steht vor
    den durchgereichten Argumenten, damit ein eigenes ``--report`` des Nutzers
    gewinnt. ``--write`` schaltet den zusätzlichen Bericht ab.
    """
    command = [*NODE_BASE_ARGUMENTS, "--config", config_path]
    if "--write" not in argv:
        command.extend(["--report", DRY_RUN_REPORT])
    command.extend(argv)
    return command


def main(argv: list[str]) -> int:
    """Führt den Aufruf aus und gibt den Exit-Code zurück."""
    script_dir = Path(__file__).resolve().parent
    os.chdir(script_dir)

    if not (script_dir / ENV_FILE).is_file():
        print(MISSING_ENV_MESSAGE, file=sys.stderr)
        return 1

    if shutil.which(NODE_PROGRAM) is None:
        print(MISSING_NODE_MESSAGE, file=sys.stderr)
        return 127

    return subprocess.call(build_command(argv), cwd=script_dir)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
