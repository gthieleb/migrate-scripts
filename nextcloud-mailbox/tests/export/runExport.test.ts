import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportError } from "../../src/services/export/errors.js";
import { nodeExportFs } from "../../src/services/export/fileWrite.js";
import { runExport } from "../../src/services/export/runExport.js";
import { parseSinceDate } from "../../src/services/export/since.js";
import type { NextcloudSourceClient } from "../../src/services/migration/nextcloudSource.js";
import type { DavCollection, DavObject } from "../../src/services/migration/types.js";
import { davObject, eventObject } from "./fixtures.js";

const calendarCollection = (name: string): DavCollection => ({
  kind: "calendar",
  name,
  url: `https://cloud.example.com/remote.php/dav/calendars/alice/${encodeURIComponent(name)}/`,
});

const addressbookCollection = (name: string): DavCollection => ({
  kind: "addressbook",
  name,
  url: `https://cloud.example.com/remote.php/dav/addressbooks/users/alice/${name}/`,
});

const contactObject = (uid: string): DavObject => ({
  uid,
  data: `BEGIN:VCARD\r\nVERSION:3.0\r\nUID:${uid}\r\nFN:${uid}\r\nEND:VCARD\r\n`,
  sourceUrl: `https://cloud.example.com/remote.php/dav/addressbooks/users/alice/kontakte/${uid}.vcf`,
});

interface FakeSource {
  readonly source: NextcloudSourceClient;
  readonly fetchCalendarEvents: ReturnType<typeof vi.fn>;
  readonly fetchContacts: ReturnType<typeof vi.fn>;
}

const makeSource = (args: {
  readonly calendars: readonly DavCollection[];
  readonly addressbooks: readonly DavCollection[];
  readonly events?: Readonly<Record<string, readonly DavObject[]>>;
  readonly contacts?: Readonly<Record<string, readonly DavObject[]>>;
}): FakeSource => {
  const fetchCalendarEvents = vi.fn(async (collection: DavCollection) => [
    ...(args.events?.[collection.name] ?? []),
  ]);
  const fetchContacts = vi.fn(async (collection: DavCollection) => [
    ...(args.contacts?.[collection.name] ?? []),
  ]);
  const source: NextcloudSourceClient = {
    davBaseUrl: "https://cloud.example.com/remote.php/dav",
    listCalendars: async () => [...args.calendars],
    listAddressBooks: async () => [...args.addressbooks],
    fetchCalendarEvents,
    fetchContacts,
  };
  return { source, fetchCalendarEvents, fetchContacts };
};

const calendarEvents: Record<string, DavObject[]> = {
  Arbeit: [
    eventObject("a1@nc", ["UID:a1@nc", "DTSTART;TZID=Europe/Berlin:20251002T090000"]),
    eventObject("a2@nc", ["UID:a2@nc", "DTSTART;TZID=Europe/Berlin:20250901T090000"]),
  ],
  Privat: [eventObject("p1@nc", ["UID:p1@nc", "DTSTART;TZID=Europe/Berlin:20251005T180000"])],
};

const contactObjects: Record<string, DavObject[]> = {
  Kontakte: [contactObject("v1@nc"), contactObject("v2@nc")],
  Archiv: [contactObject("v3@nc")],
};

describe("runExport", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "export-run-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("writes one calendar file and one contact file", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [addressbookCollection("Kontakte")],
      events: calendarEvents,
      contacts: contactObjects,
    });

    const report = await runExport({ source, directory });

    expect(report.collections).toHaveLength(2);
    expect(report.collections[0]).toMatchObject({
      kind: "calendar",
      source: "Arbeit",
      file: join(directory, "Arbeit.ics"),
      read: 2,
      kept: 2,
      written: 2,
    });
    expect(report.collections[1]).toMatchObject({
      kind: "addressbook",
      source: "Kontakte",
      file: join(directory, "Kontakte.vcf"),
      read: 2,
      kept: 2,
      written: 2,
    });
    expect(report.totals).toEqual({ read: 4, kept: 4, written: 4 });

    const calendarText = await readFile(join(directory, "Arbeit.ics"), "utf8");
    expect(calendarText.startsWith("BEGIN:VCALENDAR")).toBe(true);
    expect(calendarText).toContain("BEGIN:VTIMEZONE");
    expect(calendarText.match(/BEGIN:VEVENT/g)).toHaveLength(2);

    const contactText = await readFile(join(directory, "Kontakte.vcf"), "utf8");
    expect(contactText.match(/BEGIN:VCARD/g)).toHaveLength(2);
  });

  it("sanitizes file names and keeps umlauts readable", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Persönlich (privat)")],
      addressbooks: [],
      events: {
        "Persönlich (privat)": [
          eventObject("x@nc", ["UID:x@nc", "DTSTART;TZID=Europe/Berlin:20251002T090000"]),
        ],
      },
    });

    const report = await runExport({ source, directory });
    expect(report.collections[0]?.file).toBe(join(directory, "Persoenlich-privat.ics"));
    expect(await readdir(directory)).toEqual(["Persoenlich-privat.ics"]);
  });

  it("resolves a collision with an existing file", async () => {
    await writeFile(join(directory, "Arbeit.ics"), "alter Inhalt", "utf8");
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [],
      events: calendarEvents,
    });

    const report = await runExport({ source, directory });
    expect(report.collections[0]?.file).toBe(join(directory, "Arbeit-2.ics"));
    expect(await readFile(join(directory, "Arbeit.ics"), "utf8")).toBe("alter Inhalt");
  });

  it("resolves a collision between two collections of the same name", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit"), calendarCollection("arbeit")],
      addressbooks: [],
      events: {
        Arbeit: calendarEvents.Arbeit ?? [],
        arbeit: [],
      },
    });

    const report = await runExport({ source, directory });
    expect(report.collections.map((collection) => collection.file)).toEqual([
      join(directory, "Arbeit.ics"),
      join(directory, "arbeit-2.ics"),
    ]);
  });

  it("honours --calendars and --addressbooks", async () => {
    const fake = makeSource({
      calendars: [calendarCollection("Arbeit"), calendarCollection("Privat")],
      addressbooks: [addressbookCollection("Kontakte"), addressbookCollection("Archiv")],
      events: calendarEvents,
      contacts: contactObjects,
    });

    const report = await runExport({
      source: fake.source,
      directory,
      calendars: ["arbeit"],
      addressbooks: ["Kontakte"],
    });

    expect(report.collections.map((collection) => collection.source)).toEqual([
      "Arbeit",
      "Kontakte",
    ]);
    expect(fake.fetchCalendarEvents).toHaveBeenCalledTimes(1);
    expect(fake.fetchContacts).toHaveBeenCalledTimes(1);
  });

  it("honours --skip", async () => {
    const fake = makeSource({
      calendars: [calendarCollection("Arbeit"), calendarCollection("Privat")],
      addressbooks: [addressbookCollection("Kontakte"), addressbookCollection("Archiv")],
      events: calendarEvents,
      contacts: contactObjects,
    });

    const report = await runExport({
      source: fake.source,
      directory,
      skip: ["Privat", "Archiv"],
    });

    expect(report.collections.map((collection) => collection.source)).toEqual([
      "Arbeit",
      "Kontakte",
    ]);
  });

  it("applies --since to calendars only", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [addressbookCollection("Kontakte")],
      events: calendarEvents,
      contacts: contactObjects,
    });

    const report = await runExport({
      source,
      directory,
      since: parseSinceDate("2025-10-01"),
    });

    expect(report.since).toBe("2025-10-01");
    expect(report.collections[0]).toMatchObject({ read: 2, kept: 1, written: 1 });
    expect(report.collections[1]).toMatchObject({ read: 2, kept: 2, written: 2 });
    const calendarText = await readFile(join(directory, "Arbeit.ics"), "utf8");
    expect(calendarText.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("leaves no file behind when the round trip check fails", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [],
      events: calendarEvents,
    });
    const brokenFs = {
      ...nodeExportFs,
      readFile: async () => "kaputt",
    };

    await expect(runExport({ source, directory, fs: brokenFs })).rejects.toThrow(ExportError);
    expect(await readdir(directory)).toEqual([]);
  });

  it("leaves no file behind when a source object is broken", async () => {
    const broken = davObject("kaputt@nc", "kaputt", "kaputt.ics");
    const { source } = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [],
      events: { Arbeit: [broken] },
    });

    await expect(runExport({ source, directory })).rejects.toThrow(ExportError);
    expect(await readdir(directory)).toEqual([]);
  });

  it("creates the export directory when it does not exist", async () => {
    const nested = join(directory, "tief", "drin");
    const { source } = makeSource({ calendars: [], addressbooks: [] });

    await runExport({ source, directory: nested });
    expect(await readdir(nested)).toEqual([]);
  });

  it("keeps working when a collection is empty", async () => {
    const { source } = makeSource({
      calendars: [calendarCollection("Leer")],
      addressbooks: [],
      events: { Leer: [] },
    });

    const report = await runExport({ source, directory });
    expect(report.collections[0]).toMatchObject({ read: 0, kept: 0, written: 0 });
    const text = await readFile(join(directory, "Leer.ics"), "utf8");
    expect(text.startsWith("BEGIN:VCALENDAR")).toBe(true);
    expect(text).not.toContain("BEGIN:VEVENT");
  });

  it("writes an empty contact file for an empty address book", async () => {
    const { source } = makeSource({
      calendars: [],
      addressbooks: [addressbookCollection("Leer")],
      contacts: { Leer: [] },
    });

    const report = await runExport({ source, directory });
    expect(report.collections[0]).toMatchObject({ read: 0, kept: 0, written: 0 });
    expect(await readFile(join(directory, "Leer.vcf"), "utf8")).toBe("");
  });

  it("does not touch the address books when only calendars are exported", async () => {
    const fake = makeSource({
      calendars: [calendarCollection("Arbeit")],
      addressbooks: [addressbookCollection("Kontakte")],
      events: calendarEvents,
      contacts: contactObjects,
    });

    await runExport({ source: fake.source, directory, addressbooks: ["Nichts"] });
    expect(fake.fetchContacts).not.toHaveBeenCalled();
  });
});
