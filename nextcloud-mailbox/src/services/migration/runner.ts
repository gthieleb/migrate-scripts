import { MigrationConfigError } from "./env.js";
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

/** Explicit `--map quelle=ziel` entry. Names are compared case-insensitively. */
export interface CollectionMappingEntry {
  readonly source: string;
  readonly target: string;
}

export interface RunMigrationOptions {
  readonly source: NextcloudSourceClient;
  readonly target: MailboxTargetClient;
  readonly dryRun: boolean;
  readonly calendars?: readonly string[];
  readonly addressbooks?: readonly string[];
  readonly skip?: readonly string[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
  readonly log?: (message: string) => void;
}

const normalizeName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

const kindLabel = (kind: "calendar" | "addressbook"): string =>
  kind === "calendar" ? "Kalender" : "Adressbuch";

/**
 * Maps source collections to target collections.
 * Priority: explicit `--map` entry, then equal normalized name, then the first
 * target collection of the same kind (documented fallback, surfaced in the
 * report via source/target names).
 * An explicit mapping whose target does not exist aborts with a
 * MigrationConfigError before any object is transferred.
 */
export const ensureMailboxCollections = (args: {
  readonly kind: "calendar" | "addressbook";
  readonly source: readonly DavCollection[];
  readonly target: readonly DavCollection[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
}): Map<string, DavCollection> => {
  const explicitBySource = new Map<string, DavCollection>();
  const sourceNames = new Set(args.source.map((collection) => normalizeName(collection.name)));

  for (const entry of args.mapping ?? []) {
    const sourceName = entry.source.trim();
    // Entries for collections of the other kind (calendar vs. addressbook)
    // are validated by that kind's call, not here.
    if (!sourceNames.has(normalizeName(sourceName))) continue;
    const targetName = entry.target.trim();
    const explicitTarget = args.target.find(
      (candidate) => normalizeName(candidate.name) === normalizeName(targetName),
    );
    if (!explicitTarget) {
      const available =
        args.target.map((candidate) => `"${candidate.name}"`).join(", ") || "(keine)";
      throw new MigrationConfigError(
        `Ziel-${kindLabel(args.kind)} "${targetName}" aus --map "${sourceName}=${targetName}" existiert nicht. Vorhanden: ${available}`,
      );
    }
    explicitBySource.set(normalizeName(sourceName), explicitTarget);
  }

  const mapping = new Map<string, DavCollection>();
  const fallback = args.target[0];
  if (!fallback) {
    return mapping;
  }
  for (const sourceCollection of args.source) {
    const explicit = explicitBySource.get(normalizeName(sourceCollection.name));
    const match =
      explicit ??
      args.target.find(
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

const isSkipped = (name: string, skip: readonly string[] | undefined): boolean => {
  if (!skip || skip.length === 0) return false;
  return skip.map(normalizeName).includes(normalizeName(name));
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

const skippedCollectionReport = (
  collection: DavCollection,
  target: DavCollection | undefined,
): CollectionReport => ({
  ...emptyCollectionReport(collection.kind, collection.name, target?.name ?? ""),
  skippedByFilter: true,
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
  const skipFilter = options.skip;
  const explicitMapping = options.mapping;

  const selectedCalendars: DavCollection[] = [];
  const skippedCalendars: DavCollection[] = [];
  for (const calendar of sourceCalendars) {
    if (isSkipped(calendar.name, skipFilter)) {
      skippedCalendars.push(calendar);
    } else if (matchesFilter(calendar.name, calendarFilter)) {
      selectedCalendars.push(calendar);
    }
  }

  const selectedBooks: DavCollection[] = [];
  const skippedBooks: DavCollection[] = [];
  for (const book of sourceBooks) {
    if (isSkipped(book.name, skipFilter)) {
      skippedBooks.push(book);
    } else if (matchesFilter(book.name, addressbookFilter)) {
      selectedBooks.push(book);
    }
  }

  // Explicit mappings are validated here (before the first fetch/write), so a
  // missing target aborts the run even in dry-run mode.
  const calendarMapping = ensureMailboxCollections({
    kind: "calendar",
    source: sourceCalendars,
    target: targetCalendars,
    ...(explicitMapping ? { mapping: explicitMapping } : {}),
  });
  const addressbookMapping = ensureMailboxCollections({
    kind: "addressbook",
    source: sourceBooks,
    target: targetBooks,
    ...(explicitMapping ? { mapping: explicitMapping } : {}),
  });

  log(
    `Kalender: ${selectedCalendars.length} Quell-Kollektionen, Adressbücher: ${selectedBooks.length} Quell-Kollektionen (dryRun=${dryRun ? "ja" : "nein"})`,
  );
  if (skipFilter && skipFilter.length > 0) {
    log(
      `Per --skip ausgelassen: ${skippedCalendars.length} Kalender, ${skippedBooks.length} Adressbücher`,
    );
  }

  const collections: CollectionReport[] = [];

  for (const sourceCollection of sourceCalendars) {
    if (isSkipped(sourceCollection.name, skipFilter)) {
      log(`Kalender "${sourceCollection.name}" per --skip ausgelassen`);
      collections.push(
        skippedCollectionReport(sourceCollection, calendarMapping.get(sourceCollection.name)),
      );
      continue;
    }
    if (!matchesFilter(sourceCollection.name, calendarFilter)) {
      continue;
    }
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

  for (const sourceCollection of sourceBooks) {
    if (isSkipped(sourceCollection.name, skipFilter)) {
      log(`Adressbuch "${sourceCollection.name}" per --skip ausgelassen`);
      collections.push(
        skippedCollectionReport(sourceCollection, addressbookMapping.get(sourceCollection.name)),
      );
      continue;
    }
    if (!matchesFilter(sourceCollection.name, addressbookFilter)) {
      continue;
    }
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
