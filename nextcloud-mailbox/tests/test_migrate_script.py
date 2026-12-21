"""Tests für das Startskript ``nextcloud-mailbox/migrate.py``.

``tests/`` ist kein Python-Paket. Das Skript wird deshalb über seinen Pfad
geladen, damit kein Paket nötig ist.
"""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path
from types import ModuleType

SCRIPT_PATH = Path(__file__).resolve().parents[1] / "migrate.py"

BASE_COMMAND = [
    "node",
    "--env-file=.env",
    "--import=tsx",
    "src/cli/migrate.ts",
    "--config",
    "migrate.config.json",
]


def load_migrate_script() -> ModuleType:
    """Lädt ``migrate.py`` als eigenes Modul, ohne es auszuführen."""
    spec = importlib.util.spec_from_file_location("migrate_script", SCRIPT_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"migrate.py konnte nicht geladen werden: {SCRIPT_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BuildCommandTest(unittest.TestCase):
    """Prüft die Zusammensetzung der Node-Argumentliste."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.script = load_migrate_script()

    def test_empty_call_is_dry_run_with_report(self) -> None:
        command = self.script.build_command([])

        self.assertEqual(
            command,
            [*BASE_COMMAND, "--report", "dry-run-report.json"],
        )

    def test_write_disables_default_report(self) -> None:
        command = self.script.build_command(["--write"])

        self.assertEqual(command, [*BASE_COMMAND, "--write"])
        self.assertNotIn("--report", command)
        self.assertNotIn("dry-run-report.json", command)

    def test_passthrough_arguments_keep_order_and_own_report(self) -> None:
        command = self.script.build_command(
            ["--write", "--report", "eigener-report.json", "--skip", "Accounts"]
        )

        self.assertEqual(
            command,
            [
                *BASE_COMMAND,
                "--write",
                "--report",
                "eigener-report.json",
                "--skip",
                "Accounts",
            ],
        )

    def test_own_report_beats_default_report_in_dry_run(self) -> None:
        command = self.script.build_command(["--report", "eigener-report.json"])

        self.assertEqual(
            command,
            [
                *BASE_COMMAND,
                "--report",
                "dry-run-report.json",
                "--report",
                "eigener-report.json",
            ],
        )
        # Das eigene --report steht hinter dem Standardbericht und gewinnt damit.
        self.assertEqual(command[-2:], ["--report", "eigener-report.json"])

    def test_argument_order_puts_config_and_report_before_passthrough(
        self,
    ) -> None:
        command = self.script.build_command(["--skip", "Accounts"])

        self.assertEqual(command[: len(BASE_COMMAND)], BASE_COMMAND)
        self.assertEqual(
            command[len(BASE_COMMAND) : -2], ["--report", "dry-run-report.json"]
        )
        self.assertEqual(command[-2:], ["--skip", "Accounts"])

    def test_custom_config_path_is_used(self) -> None:
        command = self.script.build_command([], config_path="andere.json")

        self.assertIn("--config", command)
        self.assertEqual(command[command.index("--config") + 1], "andere.json")
        self.assertNotIn("migrate.config.json", command)


if __name__ == "__main__":
    unittest.main()
