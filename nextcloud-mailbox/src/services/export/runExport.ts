import { join } from "node:path";
import type { NextcloudSourceClient } from "../migration/nextcloudSource.js";
import type { DavCollection, DavKind } from "../migration/types.js";
import { buildCalendarFile, verifyCalendarText } from "./calendarFile.js";
import { ExportError } from "./errors.js";
import { sanitizeFileBase, uniqueFileName } from "./fileName.js";
import { type ExportFs, nodeExportFs, writeVerifiedFile } from "./fileWrite.js";
import { formatSinceDate, type SinceDate } from "./since.js";
import type { ExportCollectionReport, ExportReport } from "./types.js";
import { buildVcardFile, verifyVcardText } from "./vcardFile.js";

export interface RunExportOptions {
  readonly source: NextcloudSourceClient;
  /** Directory from `--export`; created when missing. */
  readonly directory: string;
  /** Cut from `--since`; only used for calendars. */
  readonly since?: SinceDate;
  readonly calendars?: readonly string[];
  readonly addressbooks?: readonly string[];
  readonly skip?: readonly string[];
  readonly log?: (message: string) => void;
  readonly fs?: ExportFs;
}

const normalizeName = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

const matchesFilter = (name: string, filter: readonly string[] | undefined): boolean => {
  if (!filter || filter.length === 0) return true;
  const normalized = filter.map(normalizeName);
  return normalized.includes(normalizeName(name));
};

const isSkipped = (name: string, skip: readonly string[] | undefined): boolean => {
  if (!skip || skip.length === 0) return false;
  return skip.map(normalizeName).includes(normalizeName(name));
};

const selectCollections = (
  collections: readonly DavCollection[],
  filter: readonly string[] | undefined,
  skip: readonly string[] | undefined,
  log: (message: string) => void,
): DavCollection[] => {
  const selected: DavCollection[] = [];
  for (const collection of collections) {
    if (isSkipped(collection.name, skip)) {
      log(`"${collection.name}" per --skip ausgelassen`);
      continue;
    }
    if (!matchesFilter(collection.name, filter)) continue;
    selected.push(collection);
  }
  return selected;
};

const kindLabel = (kind: DavKind): string => (kind === "calendar" ? "Kalender" : "Adressbuch");

/**
 * Export mode: reads every selected source collection and writes one file per
 * collection. The target side is never contacted; the only writes happen in
 * `directory`.
 */
export const runExport = async (options: RunExportOptions): Promise<ExportReport> => {
  const fs = options.fs ?? nodeExportFs;
  const log = options.log ?? (() => undefined);
  const { source, directory } = options;

  await fs.mkdir(directory, { recursive: true });
  const taken = new Set((await fs.readdir(directory)).map((entry) => entry.toLowerCase()));

  const [calendarCollections, addressbookCollections] = await Promise.all([
    source.listCalendars(),
    source.listAddressBooks(),
  ]);

  const calendars = selectCollections(calendarCollections, options.calendars, options.skip, log);
  const addressbooks = selectCollections(
    addressbookCollections,
    options.addressbooks,
    options.skip,
    log,
  );

  log(
    `Export nach "${directory}": ${calendars.length} Kalender, ${addressbooks.length} Adressbücher, Zeitfilter ${options.since ? `ab ${formatSinceDate(options.since)}` : "aus"}`,
  );

  const collections: ExportCollectionReport[] = [];

  for (const collection of calendars) {
    const objects = await source.fetchCalendarEvents(collection);
    log(`${kindLabel(collection.kind)} "${collection.name}": ${objects.length} Objekte geladen`);
    const result = buildCalendarFile({
      objects,
      ...(options.since ? { since: options.since } : {}),
    });
    const fileName = uniqueFileName({
      base: sanitizeFileBase(collection.name),
      extension: "ics",
      taken,
    });
    const path = join(directory, fileName);
    const written = await writeVerifiedFile({
      path,
      text: result.text,
      verify: (onDisk) => verifyCalendarText(onDisk, result.kept),
      ...(options.fs ? { fs: options.fs } : {}),
    });
    taken.add(fileName.toLowerCase());
    collections.push({
      kind: collection.kind,
      source: collection.name,
      file: path,
      read: result.read,
      kept: result.kept,
      written,
    });
  }

  for (const collection of addressbooks) {
    const objects = await source.fetchContacts(collection);
    log(`${kindLabel(collection.kind)} "${collection.name}": ${objects.length} Objekte geladen`);
    const result = buildVcardFile({ objects });
    const fileName = uniqueFileName({
      base: sanitizeFileBase(collection.name),
      extension: "vcf",
      taken,
    });
    const path = join(directory, fileName);
    const written = await writeVerifiedFile({
      path,
      text: result.text,
      verify: (onDisk) => verifyVcardText(onDisk, result.kept),
      ...(options.fs ? { fs: options.fs } : {}),
    });
    taken.add(fileName.toLowerCase());
    collections.push({
      kind: collection.kind,
      source: collection.name,
      file: path,
      read: result.read,
      kept: result.kept,
      written,
    });
  }

  const totals = collections.reduce(
    (acc, report) => ({
      read: acc.read + report.read,
      kept: acc.kept + report.kept,
      written: acc.written + report.written,
    }),
    { read: 0, kept: 0, written: 0 },
  );

  if (collections.some((collection) => collection.written !== collection.kept)) {
    throw new ExportError("Interner Fehler: geschriebene Zahl weicht von der behaltenen Zahl ab");
  }

  return {
    directory,
    ...(options.since ? { since: formatSinceDate(options.since) } : {}),
    collections,
    totals,
  };
};
