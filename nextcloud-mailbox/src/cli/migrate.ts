import { pathToFileURL } from "node:url";
import { ExportError } from "../services/export/errors.js";
import { runExport } from "../services/export/runExport.js";
import { formatSinceDate, parseSinceDate, type SinceDate } from "../services/export/since.js";
import type { ExportReport } from "../services/export/types.js";
import {
  createNodePrompt,
  MigrationConfigError,
  type PromptFn,
  readEnv,
  resolveMailboxCredentials,
  resolveNextcloudCredentials,
} from "../services/migration/env.js";
import { defaultWriteDelayMs, mailboxTargetClient } from "../services/migration/mailboxTarget.js";
import { nextcloudSourceClient } from "../services/migration/nextcloudSource.js";
import { loadRunConfig, resolveRunOptions } from "../services/migration/runConfig.js";
import {
  type CollectionMappingEntry,
  MigrationRunError,
  runMigration,
} from "../services/migration/runner.js";
import type { MigrationReport } from "../services/migration/types.js";
import { checkDavEndpoint } from "./connectionCheck.js";

export interface CliArgs {
  readonly write: boolean;
  /** Directory from `--export`: write files instead of contacting the target. */
  readonly exportDir?: string;
  /** Cut from `--since`: only events from this day on are exported or transferred. */
  readonly since?: SinceDate;
  readonly calendars?: string[];
  readonly addressbooks?: string[];
  readonly skip?: string[];
  readonly mapping?: CollectionMappingEntry[];
  readonly report?: string;
  readonly config?: string;
  readonly delay?: number;
  /** `--create-missing`: create a missing target collection instead of aborting. */
  readonly createMissing?: boolean;
}

/** Splits a comma separated CLI value and drops empty segments. */
const parseList = (value: string): string[] =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

/** Parses the pause in milliseconds for `--delay`. Only whole, non-negative numbers. */
export const parseDelayMs = (raw: string): number => {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new MigrationConfigError(
      `Ungültiger Wert für --delay: "${raw}" — erwartet wird eine ganze Zahl in Millisekunden (0 oder größer)`,
    );
  }
  return Number(trimmed);
};

/** Parses one `<quelle>=<ziel>` pair of `--map`. */
export const parseMappingEntry = (raw: string): CollectionMappingEntry => {
  const separator = raw.indexOf("=");
  if (separator < 0) {
    throw new MigrationConfigError(
      `Ungültige Zuordnung: "${raw}" — erwartet wird <quelle>=<ziel>, z.B. --map "Contacts=Kontakte"`,
    );
  }
  const source = raw.slice(0, separator).trim();
  const target = raw.slice(separator + 1).trim();
  if (source.length === 0 || target.length === 0) {
    throw new MigrationConfigError(
      `Ungültige Zuordnung: "${raw}" — Quelle und Ziel müssen beide gesetzt sein`,
    );
  }
  return { source, target };
};

export const parseArgs = (argv: readonly string[]): CliArgs => {
  const args: {
    write: boolean;
    exportDir?: string;
    since?: SinceDate;
    calendars?: string[];
    addressbooks?: string[];
    skip?: string[];
    mapping?: CollectionMappingEntry[];
    report?: string;
    config?: string;
    delay?: number;
    createMissing?: boolean;
  } = {
    write: false,
  };
  const requireValue = (option: string, index: number): string => {
    const value = argv[index];
    if (value === undefined || value.trim().length === 0) {
      throw new MigrationConfigError(`Fehlender Wert für ${option}`);
    }
    return value;
  };
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index];
    if (arg === "--write") {
      args.write = true;
    } else if (arg === "--export") {
      index += 1;
      args.exportDir = requireValue("--export", index);
    } else if (arg === "--since") {
      index += 1;
      args.since = parseSinceDate(requireValue("--since", index));
    } else if (arg === "--calendars") {
      index += 1;
      const value = argv[index];
      if (value) args.calendars = parseList(value);
    } else if (arg === "--addressbooks") {
      index += 1;
      const value = argv[index];
      if (value) args.addressbooks = parseList(value);
    } else if (arg === "--skip") {
      index += 1;
      const value = requireValue("--skip", index);
      args.skip = [...(args.skip ?? []), ...parseList(value)];
    } else if (arg === "--map") {
      index += 1;
      const value = requireValue("--map", index);
      const entries = parseList(value).map(parseMappingEntry);
      args.mapping = [...(args.mapping ?? []), ...entries];
    } else if (arg === "--report") {
      index += 1;
      const value = argv[index];
      if (value) args.report = value;
    } else if (arg === "--config") {
      index += 1;
      args.config = requireValue("--config", index);
    } else if (arg === "--delay") {
      index += 1;
      args.delay = parseDelayMs(requireValue("--delay", index));
    } else if (arg === "--create-missing") {
      args.createMissing = true;
    } else {
      throw new MigrationConfigError(`Unbekanntes Argument: ${arg ?? "(leer)"}`);
    }
    index += 1;
  }
  if (args.exportDir && args.write) {
    throw new MigrationConfigError(
      "--export und --write schließen sich aus: --export liest nur die Quelle und schreibt Dateien, --write überträgt zur Zielseite",
    );
  }
  return args;
};

const printCheck = (
  name: string,
  result: { ok: boolean; status?: number; hint?: string; error?: string },
): void => {
  const status = result.ok
    ? `OK (${result.status ?? "?"})`
    : `FEHLER (${result.status ?? result.error ?? "?"})`;
  console.log(`  ${result.ok ? "✓" : "✗"} ${name}: ${status}`);
  if (result.hint) console.log(`    ${result.hint}`);
};

const printReport = (report: MigrationReport): void => {
  console.log("");
  console.log(
    report.dryRun
      ? "=== DRY-RUN Bericht (keine Daten geschrieben) ==="
      : "=== Migrations-Bericht ===",
  );
  for (const creation of report.creations) {
    const label = creation.kind === "calendar" ? "Kalender" : "Adressbuch";
    console.log(
      creation.created
        ? `  angelegt: ${label} "${creation.name}"`
        : `  würde anlegen: ${label} "${creation.name}"`,
    );
  }
  for (const collection of report.collections) {
    const targetSuffix = collection.target.length > 0 ? ` -> "${collection.target}"` : "";
    const label = `${collection.kind} "${collection.source}"${targetSuffix}`;
    if (collection.skippedByFilter) {
      console.log(
        `  ${label}: ausgelassen (Filter), ${collection.fetched} geladen, ${collection.created} erstellt, ${collection.skippedExisting} vorhanden, ${collection.failed} Fehler`,
      );
      continue;
    }
    const sinceSuffix =
      collection.skippedBySince > 0
        ? `, ${collection.skippedBySince} wegen --since ausgelassen`
        : "";
    const reminderSuffix =
      collection.remindersCompleted > 0
        ? `, ${collection.remindersCompleted} textlose Erinnerungen ${report.dryRun ? "würden ergänzt" : "ergänzt"}`
        : "";
    console.log(
      `  ${label}: ${collection.fetched} geladen${sinceSuffix}, ${collection.created} erstellt, ${collection.skippedExisting} vorhanden, ${collection.failed} Fehler${reminderSuffix}`,
    );
    for (const message of collection.errors) {
      console.log(`    ! ${message}`);
    }
  }
  const reminderTotal =
    report.totals.remindersCompleted > 0
      ? `, ${report.totals.remindersCompleted} textlose Erinnerungen ${report.dryRun ? "würden ergänzt" : "ergänzt"}`
      : "";
  console.log(
    `  Gesamt: ${report.totals.fetched} geladen, ${report.totals.skippedBySince} wegen --since ausgelassen, ${report.totals.created} erstellt, ${report.totals.skippedExisting} vorhanden, ${report.totals.failed} Fehler${reminderTotal}`,
  );
  if (report.since) {
    console.log(
      `  Zeitfilter: Termine ab ${report.since}; Adressbücher sind vollständig übertragen.`,
    );
  }
  if (report.dryRun) {
    console.log("  Dry-Run: nichts wurde übertragen. Zum Schreiben --write anhängen.");
  }
};

const printExportReport = (report: ExportReport): void => {
  console.log("");
  console.log("=== Export-Bericht (Dateien geschrieben, Ziel nicht berührt) ===");
  for (const collection of report.collections) {
    const label = collection.kind === "calendar" ? "Kalender" : "Adressbuch";
    console.log(
      `  ${label} "${collection.source}": ${collection.file}, ${collection.read} gelesen, ${collection.kept} behalten, ${collection.written} geschrieben`,
    );
  }
  console.log(
    `  Gesamt: ${report.collections.length} Kollektionen, ${report.totals.read} gelesen, ${report.totals.kept} behalten, ${report.totals.written} geschrieben`,
  );
};

const writeJsonFile = async (value: unknown, path: string): Promise<void> => {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, JSON.stringify(value, null, 2), "utf8");
  console.log(`Bericht geschrieben: ${path}`);
};

const runChecks = async (
  nc: { url: string; user: string; appPassword: string },
  mailbox: { email: string; password: string },
): Promise<boolean> => {
  console.log("Verbindungstest:");
  const ncCheck = await checkDavEndpoint(`${nc.url}/remote.php/dav/`, {
    auth: nc,
  });
  printCheck(`Nextcloud (${nc.url})`, ncCheck);

  const caldavCheck = await checkDavEndpoint("https://dav.mailbox.org/caldav/", { auth: mailbox });
  printCheck("mailbox.org CalDAV", caldavCheck);

  const carddavCheck = await checkDavEndpoint("https://dav.mailbox.org/carddav/", {
    auth: mailbox,
  });
  printCheck("mailbox.org CardDAV", carddavCheck);

  return ncCheck.ok && caldavCheck.ok && carddavCheck.ok;
};

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2));

  // Read the config file first: a typo must fail before any network access.
  const fileConfig = args.config ? await loadRunConfig(args.config) : {};
  const runOptions = resolveRunOptions(args, fileConfig);
  if (args.config) {
    console.log(`Konfiguration geladen: ${args.config}`);
  }

  const prompt: PromptFn & { close: () => void } = createNodePrompt();
  try {
    const nc = await resolveNextcloudCredentials({ env: readEnv(), prompt });

    if (args.exportDir) {
      console.log(`Nextcloud: ${nc.url} (User: ${nc.user})`);
      console.log("Export-Modus: nur Quelle lesen, keine Verbindung zur Zielseite");
      console.log("Verbindungstest:");
      const ncCheck = await checkDavEndpoint(`${nc.url}/remote.php/dav/`, { auth: nc });
      printCheck(`Nextcloud (${nc.url})`, ncCheck);
      if (!ncCheck.ok) {
        console.error("\nVerbindungstest fehlgeschlagen — Abbruch.");
        process.exitCode = 1;
        return;
      }
      console.log(
        args.since
          ? `Zeitfilter: Termine ab ${formatSinceDate(args.since)}`
          : "Zeitfilter: aus (alle Termine)",
      );
      if (runOptions.mapping && runOptions.mapping.length > 0) {
        console.log("Hinweis: --map gilt nur beim Übertragen und hat beim Export keine Wirkung");
      }
      if (runOptions.createMissing) {
        console.log(
          "Hinweis: --create-missing gilt nur beim Übertragen und hat beim Export keine Wirkung",
        );
      }

      const exportSource = nextcloudSourceClient({
        baseUrl: nc.url,
        user: nc.user,
        appPassword: nc.appPassword,
      });
      const exportReport = await runExport({
        source: exportSource,
        directory: args.exportDir,
        ...(args.since ? { since: args.since } : {}),
        ...(args.calendars ? { calendars: args.calendars } : {}),
        ...(args.addressbooks ? { addressbooks: args.addressbooks } : {}),
        ...(runOptions.skip ? { skip: runOptions.skip } : {}),
        log: (message) => console.log(message),
      });
      printExportReport(exportReport);
      if (runOptions.report) {
        await writeJsonFile(exportReport, runOptions.report);
      }
      return;
    }

    const mailbox = resolveMailboxCredentials(readEnv());

    console.log(`Nextcloud: ${nc.url} (User: ${nc.user})`);
    console.log("mailbox.org: dav.mailbox.org (Credentials aus .env)");

    const allOk = await runChecks(nc, mailbox);
    if (!allOk) {
      console.error("\nVerbindungstest fehlgeschlagen — Abbruch.");
      process.exitCode = 1;
      return;
    }

    const source = nextcloudSourceClient({
      baseUrl: nc.url,
      user: nc.user,
      appPassword: nc.appPassword,
    });
    const delayMs = runOptions.delay ?? defaultWriteDelayMs;
    if (args.write) {
      console.log(
        delayMs > 0
          ? `Pause zwischen zwei Schreibzugriffen: ${delayMs} ms`
          : "Pause zwischen zwei Schreibzugriffen: aus (--delay 0)",
      );
    }
    if (runOptions.createMissing) {
      console.log(
        args.write
          ? "Fehlende Zielkollektionen werden angelegt (--create-missing)"
          : "Fehlende Zielkollektionen würden angelegt (--create-missing, Trockenlauf: nichts wird angelegt)",
      );
    }
    const target = mailboxTargetClient({ delayMs });

    const report = await runMigration({
      source,
      target,
      dryRun: !args.write,
      ...(args.since ? { since: args.since } : {}),
      ...(args.calendars ? { calendars: args.calendars } : {}),
      ...(args.addressbooks ? { addressbooks: args.addressbooks } : {}),
      ...(runOptions.skip ? { skip: runOptions.skip } : {}),
      ...(runOptions.mapping ? { mapping: runOptions.mapping } : {}),
      ...(runOptions.createMissing ? { createMissing: true } : {}),
      log: (message) => console.log(message),
    });

    printReport(report);

    if (runOptions.report) {
      await writeJsonFile(report, runOptions.report);
    }

    if (report.totals.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    prompt.close();
  }
};

// no-excuse-ok: catch — CLI top-level boundary
const cli = async (): Promise<void> => {
  try {
    await main();
  } catch (error) {
    if (error instanceof MigrationConfigError) {
      console.error(`Konfigurationsfehler: ${error.message}`);
    } else if (error instanceof MigrationRunError) {
      console.error(`Fehler beim Lauf: ${error.message}`);
    } else if (error instanceof ExportError) {
      console.error(`Exportfehler: ${error.message}`);
    } else {
      console.error("Unerwarteter Fehler:", error);
    }
    process.exitCode = 1;
  }
};

/** True only when this file is the process entry point (not when imported by tests). */
const isDirectRun = (): boolean => {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(entry).href;
};

if (isDirectRun()) {
  void cli();
}
