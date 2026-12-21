import type { SinceDate } from "../export/since.js";
import { formatSinceDate } from "../export/since.js";
import { MigrationConfigError } from "./env.js";
import type { MailboxTargetClient } from "./mailboxTarget.js";
import type { NextcloudSourceClient } from "./nextcloudSource.js";
import { completeReminderDescriptions } from "./reminderFix.js";
import { filterCalendarObjectsBySince } from "./sinceFilter.js";
import type {
  CollectionCreation,
  CollectionReport,
  DavCollection,
  DavKind,
  DavObject,
  MigrationReport,
  PutOutcome,
} from "./types.js";

export type { MailboxTargetClient, NextcloudSourceClient };

/** The run reached the target but the target did not do what it was asked to. */
export class MigrationRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationRunError";
  }
}

/** Explicit `--map quelle=ziel` entry. Names are compared case-insensitively. */
export interface CollectionMappingEntry {
  readonly source: string;
  readonly target: string;
}

/** A target collection that is missing and may be created (`--create-missing`). */
export interface PlannedCreation {
  readonly kind: DavKind;
  /** Source collection that asked for this target. */
  readonly source: string;
  readonly name: string;
}

/** Result of matching source collections to target collections. */
export interface MailboxCollectionPlan {
  readonly mapping: Map<string, DavCollection>;
  readonly creations: ReadonlyArray<PlannedCreation>;
}

export interface RunMigrationOptions {
  readonly source: NextcloudSourceClient;
  readonly target: MailboxTargetClient;
  readonly dryRun: boolean;
  readonly calendars?: readonly string[];
  readonly addressbooks?: readonly string[];
  readonly skip?: readonly string[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
  /** Create a missing target collection instead of aborting. */
  readonly createMissing?: boolean;
  /** Cut from `--since`: only calendar objects from this day on are transferred. */
  readonly since?: SinceDate;
  readonly log?: (message: string) => void;
}

const normalizeName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

const kindLabel = (kind: "calendar" | "addressbook"): string =>
  kind === "calendar" ? "Kalender" : "Adressbuch";

/**
 * Maps source collections to target collections and records which target
 * collections are missing.
 * Priority: explicit `--map` entry, then equal normalized name, then the first
 * target collection of the same kind (documented fallback, surfaced in the
 * report via source/target names).
 * An explicit mapping whose target does not exist aborts with a
 * MigrationConfigError before any object is transferred, unless
 * `createMissing` is set: then the mapping points at a placeholder
 * (`url: ""`) and the name is listed in `creations`.
 * The fallback to the first existing collection never creates anything; only
 * a target side without any collection of that kind is created by source name.
 */
export const planMailboxCollections = (args: {
  readonly kind: DavKind;
  readonly source: readonly DavCollection[];
  readonly target: readonly DavCollection[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
  readonly createMissing?: boolean;
}): MailboxCollectionPlan => {
  const createMissing = args.createMissing === true;
  const explicitBySource = new Map<string, DavCollection>();
  const sourceNames = new Set(args.source.map((collection) => normalizeName(collection.name)));
  const placeholders = new Map<string, DavCollection>();
  const creations: PlannedCreation[] = [];

  const resolveTarget = (sourceName: string, targetName: string): DavCollection => {
    const existing = args.target.find(
      (candidate) => normalizeName(candidate.name) === normalizeName(targetName),
    );
    if (existing) return existing;
    if (!createMissing) {
      const available =
        args.target.map((candidate) => `"${candidate.name}"`).join(", ") || "(keine)";
      throw new MigrationConfigError(
        `Ziel-${kindLabel(args.kind)} "${targetName}" aus --map "${sourceName}=${targetName}" existiert nicht. Vorhanden: ${available}`,
      );
    }
    // One placeholder per missing name, so two source collections that map to
    // the same new target share it and it is announced and created only once.
    const key = normalizeName(targetName);
    const known = placeholders.get(key);
    if (known) return known;
    const placeholder: DavCollection = { kind: args.kind, name: targetName, url: "" };
    placeholders.set(key, placeholder);
    creations.push({ kind: args.kind, source: sourceName, name: targetName });
    return placeholder;
  };

  for (const entry of args.mapping ?? []) {
    const sourceName = entry.source.trim();
    // Entries for collections of the other kind (calendar vs. addressbook)
    // are validated by that kind's call, not here.
    if (!sourceNames.has(normalizeName(sourceName))) continue;
    explicitBySource.set(normalizeName(sourceName), resolveTarget(sourceName, entry.target.trim()));
  }

  const mapping = new Map<string, DavCollection>();
  const fallback = args.target[0];
  const createByName = createMissing && !fallback;
  for (const sourceCollection of args.source) {
    const key = normalizeName(sourceCollection.name);
    const explicit = explicitBySource.get(key);
    const sameName = args.target.find((candidate) => normalizeName(candidate.name) === key);
    const resolved =
      explicit ??
      sameName ??
      (createByName ? resolveTarget(sourceCollection.name, sourceCollection.name) : fallback);
    if (!resolved) continue;
    // Store both the original and a normalized key so callers can look
    // the target up with either the exact source name or any casing.
    mapping.set(sourceCollection.name, resolved);
    mapping.set(key, resolved);
  }
  return { mapping, creations };
};

/**
 * Mapping only, without creating anything. Kept for callers that need the
 * plain name match and the abort-on-missing behaviour.
 */
export const ensureMailboxCollections = (args: {
  readonly kind: DavKind;
  readonly source: readonly DavCollection[];
  readonly target: readonly DavCollection[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
}): Map<string, DavCollection> => planMailboxCollections(args).mapping;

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
  skippedBySince: 0,
  remindersCompleted: 0,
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
  readonly since?: SinceDate;
  readonly log: (message: string) => void;
}): Promise<CollectionReport> => {
  const { source, target, sourceCollection, targetCollection, dryRun, since, log } = args;

  const report: CollectionReport = emptyCollectionReport(
    sourceCollection.kind,
    sourceCollection.name,
    targetCollection.name,
  );

  const loaded: DavObject[] =
    sourceCollection.kind === "calendar"
      ? await source.fetchCalendarEvents(sourceCollection)
      : await source.fetchContacts(sourceCollection);

  // `--since` filters after reading and before any write (also in a dry run,
  // where the dropped objects are counted but nothing is sent). Address books
  // stay complete; only calendar objects pass through the filter.
  const filtered =
    sourceCollection.kind === "calendar" && since
      ? filterCalendarObjectsBySince({ objects: loaded, since, log })
      : { kept: loaded, skipped: 0 };
  const objects = filtered.kept;
  report.skippedBySince = filtered.skipped;

  report.fetched = loaded.length;
  log(
    `${sourceCollection.kind} "${sourceCollection.name}" -> "${targetCollection.name}": ${loaded.length} Objekte geladen`,
  );
  if (since && sourceCollection.kind === "calendar") {
    log(
      `  Zeitfilter ab ${formatSinceDate(since)}: ${report.skippedBySince} Termine ausgelassen, ${objects.length} werden übertragen`,
    );
  }

  for (const object of objects) {
    if (object.uid.length === 0) {
      report.failed += 1;
      report.errors.push(`object at ${object.sourceUrl} has missing UID — skipped`);
      continue;
    }

    // mailbox.org rejects a display reminder without text (HTTP 400). The
    // repair happens before the write; a dry run parses the same way and only
    // counts, so the number is known before the first live write.
    let prepared = object;
    if (sourceCollection.kind === "calendar") {
      const repaired = completeReminderDescriptions(object.data);
      if (repaired.completed > 0) {
        report.remindersCompleted += repaired.completed;
        prepared = { ...object, data: repaired.data };
      }
    }

    if (dryRun) {
      continue;
    }

    try {
      const outcome =
        sourceCollection.kind === "calendar"
          ? await target.putCalendarObject(targetCollection, prepared)
          : await target.putContactObject(targetCollection, prepared);
      countOutcome(report, outcome, `${object.uid} (${object.sourceUrl})`);
    } catch (error) {
      report.failed += 1;
      report.errors.push(
        error instanceof Error ? `${object.uid}: ${error.message}` : `${object.uid}: unknown error`,
      );
    }
  }

  if (report.remindersCompleted > 0) {
    log(
      dryRun
        ? `  ${report.remindersCompleted} textlose Erinnerungen würden ergänzt`
        : `  ${report.remindersCompleted} textlose Erinnerungen ergänzt`,
    );
  }

  return report;
};

export const runMigration = async (options: RunMigrationOptions): Promise<MigrationReport> => {
  const { source, target, dryRun, since } = options;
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
  const calendarPlan = planMailboxCollections({
    kind: "calendar",
    source: sourceCalendars,
    target: targetCalendars,
    ...(explicitMapping ? { mapping: explicitMapping } : {}),
    ...(options.createMissing ? { createMissing: true } : {}),
  });
  const addressbookPlan = planMailboxCollections({
    kind: "addressbook",
    source: sourceBooks,
    target: targetBooks,
    ...(explicitMapping ? { mapping: explicitMapping } : {}),
    ...(options.createMissing ? { createMissing: true } : {}),
  });
  const calendarMapping = calendarPlan.mapping;
  const addressbookMapping = addressbookPlan.mapping;

  log(
    `Kalender: ${selectedCalendars.length} Quell-Kollektionen, Adressbücher: ${selectedBooks.length} Quell-Kollektionen (dryRun=${dryRun ? "ja" : "nein"})`,
  );
  if (skipFilter && skipFilter.length > 0) {
    log(
      `Per --skip ausgelassen: ${skippedCalendars.length} Kalender, ${skippedBooks.length} Adressbücher`,
    );
  }
  if (since) {
    log(`Zeitfilter: Termine ab ${formatSinceDate(since)} (Adressbücher bleiben vollständig)`);
  }

  const collections: CollectionReport[] = [];
  const creations: CollectionCreation[] = [];

  // Only selected source collections may cause a new target collection; a
  // skipped collection keeps the old "nothing is created" behaviour.
  const selectedCalendarNames = new Set(selectedCalendars.map((c) => normalizeName(c.name)));
  const selectedBookNames = new Set(selectedBooks.map((c) => normalizeName(c.name)));
  const wantedCreations = (plan: MailboxCollectionPlan, selected: Set<string>) =>
    plan.creations.filter((creation) => selected.has(normalizeName(creation.source)));

  const applyCreations = async (
    kind: DavKind,
    requests: readonly PlannedCreation[],
    mapping: Map<string, DavCollection>,
  ): Promise<void> => {
    if (requests.length === 0) return;
    const label = kindLabel(kind);

    if (dryRun) {
      for (const request of requests) {
        log(`würde anlegen: ${label} "${request.name}"`);
        creations.push({ kind, name: request.name, created: false });
      }
      return;
    }

    for (const request of requests) {
      const outcome = await target.createCollection(kind, request.name);
      log(
        outcome === "created"
          ? `angelegt: ${label} "${request.name}"`
          : `${label} "${request.name}" ist bereits vorhanden`,
      );
      creations.push({ kind, name: request.name, created: outcome === "created" });
    }

    // Read the collection list again and look the new collections up by name:
    // a server that answered "ok" but did not really create anything must not
    // end up as a silent success.
    const refreshed =
      kind === "calendar" ? await target.listCalendars() : await target.listAddressBooks();
    for (const request of requests) {
      const found = refreshed.find(
        (candidate) => normalizeName(candidate.name) === normalizeName(request.name),
      );
      if (!found) {
        throw new MigrationRunError(
          `${label} "${request.name}" wurde angelegt, ist aber in der Kollektionsliste der Zielseite nicht zu finden`,
        );
      }
      for (const [key, value] of mapping) {
        // Placeholders are the only entries without a URL.
        if (value.url === "" && normalizeName(value.name) === normalizeName(request.name)) {
          mapping.set(key, found);
        }
      }
    }
  };

  await applyCreations(
    "calendar",
    wantedCreations(calendarPlan, selectedCalendarNames),
    calendarMapping,
  );
  await applyCreations(
    "addressbook",
    wantedCreations(addressbookPlan, selectedBookNames),
    addressbookMapping,
  );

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
        ...(since ? { since } : {}),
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
        ...(since ? { since } : {}),
        log,
      }),
    );
  }

  const totals = collections.reduce(
    (acc, report) => ({
      fetched: acc.fetched + report.fetched,
      created: acc.created + report.created,
      skippedExisting: acc.skippedExisting + report.skippedExisting,
      skippedBySince: acc.skippedBySince + report.skippedBySince,
      remindersCompleted: acc.remindersCompleted + report.remindersCompleted,
      failed: acc.failed + report.failed,
    }),
    {
      fetched: 0,
      created: 0,
      skippedExisting: 0,
      skippedBySince: 0,
      remindersCompleted: 0,
      failed: 0,
    },
  );

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    dryRun,
    ...(since ? { since: formatSinceDate(since) } : {}),
    collections,
    creations,
    totals,
  };
};
