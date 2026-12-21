// Report types for the file export. Only the shared DAV kind type is imported,
// so the CLI can use these types without pulling in the export implementation.
import type { DavKind } from "../migration/types.js";

export interface ExportCollectionReport {
  readonly kind: DavKind;
  /** Name of the source collection in Nextcloud. */
  readonly source: string;
  /** Path of the written file (directory from `--export` plus file name). */
  readonly file: string;
  /** Objects/Termine read from the source. */
  readonly read: number;
  /** Objects/Termine that survived the `--since` filter. */
  readonly kept: number;
  /** Objects/Termine counted in the written file by the round trip check. */
  readonly written: number;
}

export interface ExportReport {
  readonly directory: string;
  /** `YYYY-MM-DD` when `--since` was set, otherwise undefined. */
  readonly since?: string;
  readonly collections: ExportCollectionReport[];
  readonly totals: {
    readonly read: number;
    readonly kept: number;
    readonly written: number;
  };
}
