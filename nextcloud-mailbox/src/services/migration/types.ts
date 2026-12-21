// Shared types for the Nextcloud -> mailbox.org migration tooling.
// Keep this file free of imports so it can be used from CLI and services.

export type DavKind = "calendar" | "addressbook";

export interface DavCollection {
  readonly kind: DavKind;
  name: string;
  url: string;
}

export interface DavObject {
  readonly uid: string;
  data: string;
  etag?: string;
  sourceUrl: string;
}

export type PutOutcome = "created" | "skipped-existing" | "failed";

export interface CollectionReport {
  readonly kind: DavKind;
  readonly source: string;
  readonly target: string;
  // Mutable counters: the report object is an accumulator that the runner
  // fills during migration (documented builder-style mutation).
  fetched: number;
  created: number;
  skippedExisting: number;
  failed: number;
  // Calendar objects dropped by --since before the write attempt. They are
  // read from the source (part of `fetched`) but deliberately not transferred.
  skippedBySince: number;
  // Display reminders that received the missing DESCRIPTION before the write
  // (mailbox.org rejects them with HTTP 400 otherwise). In a dry run this is
  // the number that would have been completed: nothing was sent.
  remindersCompleted: number;
  errors: string[];
  // Set when the collection was excluded by --skip. Such a collection is
  // listed for transparency but never fetched or transferred.
  skippedByFilter?: boolean;
}

/**
 * A target collection that had to be created (or, in a dry run, would be
 * created). `created` is false in a dry run: nothing was sent to the target.
 */
export interface CollectionCreation {
  readonly kind: DavKind;
  readonly name: string;
  readonly created: boolean;
}

export interface MigrationReport {
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly dryRun: boolean;
  /** `YYYY-MM-DD` when `--since` was set, otherwise undefined. */
  readonly since?: string;
  readonly collections: CollectionReport[];
  // Target collections that were created (or, in a dry run, announced).
  readonly creations: CollectionCreation[];
  readonly totals: {
    readonly fetched: number;
    created: number;
    skippedExisting: number;
    skippedBySince: number;
    remindersCompleted: number;
    failed: number;
  };
}
