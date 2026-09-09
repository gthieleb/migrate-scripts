import type { MailboxTargetClient } from "./mailboxTarget.js";
import type { NextcloudSourceClient } from "./nextcloudSource.js";
import type {
  CollectionReport,
  DavCollection,
  DavObject,
  MigrationReport,
  PutOutcome,
} from "./types.js";

export type { MailboxTargetClient, NextcloudSourceClient };

export interface RunMigrationOptions {
  readonly source: NextcloudSourceClient;
  readonly target: MailboxTargetClient;
  readonly dryRun: boolean;
  readonly calendars?: readonly string[];
  readonly addressbooks?: readonly string[];
  readonly log?: (message: string) => void;
}

const normalizeName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Maps source collections to target collections by normalized display name.
 * Fallback: first target collection of the same kind (documented behavior,
 * surfaced in the report via source/target names).
 */
export const ensureMailboxCollections = (args: {
  readonly kind: "calendar" | "addressbook";
  readonly source: readonly DavCollection[];
  readonly target: readonly DavCollection[];
}): Map<string, DavCollection> => {
  const mapping = new Map<string, DavCollection>();
  const fallback = args.target[0];
  if (!fallback) {
    return mapping;
  }
  for (const sourceCollection of args.source) {
    const match = args.target.find(
      (candidate) => normalizeName(candidate.name) === normalizeName(sourceCollection.name),
    );
    const resolved = match ?? fallback;
    // Store both the original and a normalized key so callers can look
    // the target up with either the exact source name or any casing.
    mapping.set(sourceCollection.name, resolved);
    mapping.set(normalizeName(sourceCollection.name), resolved);
  }
  return mapping;
};

const matchesFilter = (name: string, filter: readonly string[] | undefined): boolean => {
  if (!filter || filter.length === 0) return true;
  const normalized = filter.map(normalizeName);
  return normalized.includes(normalizeName(name));
};

const emptyCollectionReport = (
  kind: CollectionReport["kind"],
  source: string,
  target: string,
): CollectionReport => ({
  kind,
  source,
  target,
  fetched: 0,
  created: 0,
  skippedExisting: 0,
  failed: 0,
  errors: [],
});

const countOutcome = (report: CollectionReport, outcome: PutOutcome, detail: string): void => {
  if (outcome === "created") {
    report.created += 1;
    return;
  }
  if (outcome === "skipped-existing") {
    report.skippedExisting += 1;
    return;
  }
  report.failed += 1;
  report.errors.push(detail);
};

const migrateCollection = async (args: {
  readonly source: NextcloudSourceClient;
  readonly target: MailboxTargetClient;
  readonly sourceCollection: DavCollection;
  readonly targetCollection: DavCollection;
  readonly dryRun: boolean;
  readonly log: (message: string) => void;
}): Promise<CollectionReport> => {
  const { source, target, sourceCollection, targetCollection, dryRun, log } = args;

  const report: CollectionReport = emptyCollectionReport(
    sourceCollection.kind,
    sourceCollection.name,
    targetCollection.name,
  );

  const objects: DavObject[] =
    sourceCollection.kind === "calendar"
      ? await source.fetchCalendarEvents(sourceCollection)
      : await source.fetchContacts(sourceCollection);

  report.fetched = objects.length;
  log(
    `${sourceCollection.kind} "${sourceCollection.name}" -> "${targetCollection.name}": ${objects.length} Objekte geladen`,
  );

  for (const object of objects) {
    if (object.uid.length === 0) {
      report.failed += 1;
      report.errors.push(`object at ${object.sourceUrl} has missing UID — skipped`);
      continue;
    }

    if (dryRun) {
      continue;
    }

    try {
      const outcome =
        sourceCollection.kind === "calendar"
          ? await target.putCalendarObject(targetCollection, object)
          : await target.putContactObject(targetCollection, object);
      countOutcome(report, outcome, `${object.uid} (${object.sourceUrl})`);
    } catch (error) {
      report.failed += 1;
      report.errors.push(
        error instanceof Error ? `${object.uid}: ${error.message}` : `${object.uid}: unknown error`,
      );
    }
  }

  return report;
};

export const runMigration = async (options: RunMigrationOptions): Promise<MigrationReport> => {
  const { source, target, dryRun } = options;
  const log = options.log ?? (() => undefined);
  const startedAt = new Date().toISOString();

  const [sourceCalendars, sourceBooks, targetCalendars, targetBooks] = await Promise.all([
    source.listCalendars(),
    source.listAddressBooks(),
    target.listCalendars(),
    target.listAddressBooks(),
  ]);

  const calendarFilter = options.calendars;
  const addressbookFilter = options.addressbooks;

  const selectedCalendars = sourceCalendars.filter((cal) =>
    matchesFilter(cal.name, calendarFilter),
  );
  const selectedBooks = sourceBooks.filter((book) => matchesFilter(book.name, addressbookFilter));

  const calendarMapping = ensureMailboxCollections({
    kind: "calendar",
    source: selectedCalendars,
    target: targetCalendars,
  });
  const addressbookMapping = ensureMailboxCollections({
    kind: "addressbook",
    source: selectedBooks,
    target: targetBooks,
  });

  log(
    `Kalender: ${selectedCalendars.length} Quell-Kollektionen, Adressbücher: ${selectedBooks.length} Quell-Kollektionen (dryRun=${dryRun ? "ja" : "nein"})`,
  );

  const collections: CollectionReport[] = [];

  for (const sourceCollection of selectedCalendars) {
    const targetCollection = calendarMapping.get(sourceCollection.name);
    if (!targetCollection) {
      log(`Kein Ziel-Kalender für "${sourceCollection.name}" — übersprungen`);
      continue;
    }
    collections.push(
      await migrateCollection({
        source,
        target,
        sourceCollection,
        targetCollection,
        dryRun,
        log,
      }),
    );
  }

  for (const sourceCollection of selectedBooks) {
    const targetCollection = addressbookMapping.get(sourceCollection.name);
    if (!targetCollection) {
      log(`Kein Ziel-Adressbuch für "${sourceCollection.name}" — übersprungen`);
      continue;
    }
    collections.push(
      await migrateCollection({
        source,
        target,
        sourceCollection,
        targetCollection,
        dryRun,
        log,
      }),
    );
  }

  const totals = collections.reduce(
    (acc, report) => ({
      fetched: acc.fetched + report.fetched,
      created: acc.created + report.created,
      skippedExisting: acc.skippedExisting + report.skippedExisting,
      failed: acc.failed + report.failed,
    }),
    { fetched: 0, created: 0, skippedExisting: 0, failed: 0 },
  );

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    dryRun,
    collections,
    totals,
  };
};
