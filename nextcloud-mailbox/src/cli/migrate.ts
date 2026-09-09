import {
  createNodePrompt,
  MigrationConfigError,
  type PromptFn,
  readEnv,
  resolveMailboxCredentials,
  resolveNextcloudCredentials,
} from "../services/migration/env.js";
import { mailboxTargetClient } from "../services/migration/mailboxTarget.js";
import { nextcloudSourceClient } from "../services/migration/nextcloudSource.js";
import { runMigration } from "../services/migration/runner.js";
import type { MigrationReport } from "../services/migration/types.js";
import { checkDavEndpoint } from "./connectionCheck.js";

interface CliArgs {
  readonly write: boolean;
  readonly calendars?: string[];
  readonly addressbooks?: string[];
  readonly report?: string;
}

const parseArgs = (argv: readonly string[]): CliArgs => {
  const args: {
    write: boolean;
    calendars?: string[];
    addressbooks?: string[];
    report?: string;
  } = {
    write: false,
  };
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index];
    if (arg === "--write") {
      args.write = true;
    } else if (arg === "--calendars") {
      index += 1;
      const value = argv[index];
      if (value) args.calendars = value.split(",").map((s) => s.trim());
    } else if (arg === "--addressbooks") {
      index += 1;
      const value = argv[index];
      if (value) args.addressbooks = value.split(",").map((s) => s.trim());
    } else if (arg === "--report") {
      index += 1;
      const value = argv[index];
      if (value) args.report = value;
    } else {
      throw new MigrationConfigError(`Unbekanntes Argument: ${arg ?? "(leer)"}`);
    }
    index += 1;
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
  for (const collection of report.collections) {
    const label = `${collection.kind} "${collection.source}" -> "${collection.target}"`;
    console.log(
      `  ${label}: ${collection.fetched} geladen, ${collection.created} erstellt, ${collection.skippedExisting} vorhanden, ${collection.failed} Fehler`,
    );
    for (const message of collection.errors) {
      console.log(`    ! ${message}`);
    }
  }
  console.log(
    `  Gesamt: ${report.totals.fetched} geladen, ${report.totals.created} erstellt, ${report.totals.skippedExisting} vorhanden, ${report.totals.failed} Fehler`,
  );
  if (report.dryRun) {
    console.log("  Dry-Run: nichts wurde übertragen. Zum Schreiben --write anhängen.");
  }
};

const writeReportFile = async (report: MigrationReport, path: string): Promise<void> => {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, JSON.stringify(report, null, 2), "utf8");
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

  const prompt: PromptFn & { close: () => void } = createNodePrompt();
  try {
    const nc = await resolveNextcloudCredentials({ env: readEnv(), prompt });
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
    const target = mailboxTargetClient({});

    const report = await runMigration({
      source,
      target,
      dryRun: !args.write,
      ...(args.calendars ? { calendars: args.calendars } : {}),
      ...(args.addressbooks ? { addressbooks: args.addressbooks } : {}),
      log: (message) => console.log(message),
    });

    printReport(report);

    if (args.report) {
      await writeReportFile(report, args.report);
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
    } else {
      console.error("Unerwarteter Fehler:", error);
    }
    process.exitCode = 1;
  }
};

void cli();
