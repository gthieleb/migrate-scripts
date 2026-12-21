import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseSinceDate } from "../../src/services/export/since.js";
import { MigrationConfigError } from "../../src/services/migration/env.js";
import {
  ensureMailboxCollections,
  type MailboxTargetClient,
  MigrationRunError,
  type NextcloudSourceClient,
  planMailboxCollections,
  runMigration,
} from "../../src/services/migration/runner.js";
import type { DavCollection, DavObject } from "../../src/services/migration/types.js";

const ncCalendar: DavCollection = {
  kind: "calendar",
  name: "Persönlich",
  url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
};

const ncAddressbook: DavCollection = {
  kind: "addressbook",
  name: "Kontakte",
  url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
};

const mbCalendar: DavCollection = {
  kind: "calendar",
  name: "Kalender",
  url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/",
};

const mbAddressbook: DavCollection = {
  kind: "addressbook",
  name: "Kontakte",
  url: "https://dav.mailbox.org/carddav/32/",
};

const event: DavObject = {
  uid: "e1@nc",
  data: "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:e1@nc\nEND:VEVENT\nEND:VCALENDAR",
  sourceUrl: "https://cloud.example.com/…/e1.ics",
};

const contact: DavObject = {
  uid: "v1@nc",
  data: "BEGIN:VCARD\nVERSION:3.0\nUID:v1@nc\nEND:VCARD",
  sourceUrl: "https://cloud.example.com/…/v1.vcf",
};

/** Builds the raw iCalendar text of one event object, as Nextcloud returns it. */
const calendarData = (lines: readonly string[]): string =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR"].join(
    "\r\n",
  );

/** Single event in 2019, no repetition — before the 2025 cut. */
const oldEvent: DavObject = {
  uid: "old@nc",
  data: calendarData(["UID:old@nc", "DTSTART:20190115T100000Z", "SUMMARY:Alt"]),
  sourceUrl: "https://cloud.example.com/…/old.ics",
};

/** Single event in 2025-11, after the cut. */
const newEvent: DavObject = {
  uid: "new@nc",
  data: calendarData(["UID:new@nc", "DTSTART:20251120T100000Z", "SUMMARY:Neu"]),
  sourceUrl: "https://cloud.example.com/…/new.ics",
};

/** Yearly repetition started 2019, no end. */
const endlessRecurring: DavObject = {
  uid: "yearly@nc",
  data: calendarData([
    "UID:yearly@nc",
    "DTSTART:20190110T100000Z",
    "RRULE:FREQ=YEARLY",
    "SUMMARY:Jedes Jahr",
  ]),
  sourceUrl: "https://cloud.example.com/…/yearly.ics",
};

/** Yearly repetition that ended in 2020, before the cut. */
const endedRecurring: DavObject = {
  uid: "ended@nc",
  data: calendarData([
    "UID:ended@nc",
    "DTSTART:20190110T100000Z",
    "RRULE:FREQ=YEARLY;UNTIL=20200110T100000Z",
    "SUMMARY:Vorbei",
  ]),
  sourceUrl: "https://cloud.example.com/…/ended.ics",
};

/** Event whose only reminder has no text — mailbox.org rejects it with 400. */
const silentReminderEvent: DavObject = {
  uid: "silent@nc",
  data: calendarData([
    "UID:silent@nc",
    "DTSTART:20251120T100000Z",
    "DTEND:20251120T110000Z",
    "SUMMARY:Steuer",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-PT15M",
    "END:VALARM",
  ]),
  sourceUrl: "https://cloud.example.com/…/silent.ics",
};

/** Event whose reminder already carries the text it needs. */
const spokenReminderEvent: DavObject = {
  uid: "spoken@nc",
  data: calendarData([
    "UID:spoken@nc",
    "DTSTART:20251120T120000Z",
    "SUMMARY:Steuer",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Unterlagen mitnehmen",
    "TRIGGER:-PT15M",
    "END:VALARM",
  ]),
  sourceUrl: "https://cloud.example.com/…/spoken.ics",
};

interface RunnerFixture {
  source: NextcloudSourceClient;
  target: MailboxTargetClient;
  sourceMocks: {
    listCalendars: ReturnType<typeof vi.fn>;
    listAddressBooks: ReturnType<typeof vi.fn>;
    fetchCalendarEvents: ReturnType<typeof vi.fn>;
    fetchContacts: ReturnType<typeof vi.fn>;
  };
  targetMocks: {
    listCalendars: ReturnType<typeof vi.fn>;
    listAddressBooks: ReturnType<typeof vi.fn>;
    createCollection: ReturnType<typeof vi.fn>;
    putCalendarObject: ReturnType<typeof vi.fn>;
    putContactObject: ReturnType<typeof vi.fn>;
  };
}

const makeFixture = (): RunnerFixture => {
  const sourceMocks = {
    listCalendars: vi.fn(),
    listAddressBooks: vi.fn(),
    fetchCalendarEvents: vi.fn(),
    fetchContacts: vi.fn(),
  };
  const targetMocks = {
    listCalendars: vi.fn(),
    listAddressBooks: vi.fn(),
    createCollection: vi.fn(),
    putCalendarObject: vi.fn(),
    putContactObject: vi.fn(),
  };

  const source = {
    davBaseUrl: "https://cloud.example.com/remote.php/dav",
    listCalendars: sourceMocks.listCalendars,
    listAddressBooks: sourceMocks.listAddressBooks,
    fetchCalendarEvents: sourceMocks.fetchCalendarEvents,
    fetchContacts: sourceMocks.fetchContacts,
  } as NextcloudSourceClient;

  const target = {
    listCalendars: targetMocks.listCalendars,
    listAddressBooks: targetMocks.listAddressBooks,
    createCollection: targetMocks.createCollection,
    putCalendarObject: targetMocks.putCalendarObject,
    putContactObject: targetMocks.putContactObject,
  } as MailboxTargetClient;

  return { source, target, sourceMocks, targetMocks };
};

describe("ensureMailboxCollections", () => {
  it("maps nc calendar to mailbox calendar by normalized name", () => {
    const result = ensureMailboxCollections({
      kind: "calendar",
      source: [ncCalendar],
      target: [mbCalendar],
    });
    expect(result.get("Persönlich")?.name).toBe("Kalender");
    expect(result.get("persönlich")?.name).toBe("Kalender");
  });

  it("falls back to first target collection when no name matches", () => {
    const result = ensureMailboxCollections({
      kind: "calendar",
      source: [{ ...ncCalendar, name: "Familie" }],
      target: [mbCalendar],
    });
    expect(result.get("Familie")?.url).toBe(mbCalendar.url);
  });

  it("maps address books by name", () => {
    const result = ensureMailboxCollections({
      kind: "addressbook",
      source: [ncAddressbook],
      target: [mbAddressbook],
    });
    expect(result.get("Kontakte")?.url).toBe(mbAddressbook.url);
  });

  it("prefers an explicit mapping over an equal name", () => {
    const collected: DavCollection = {
      kind: "addressbook",
      name: "Gesammelte Adressen",
      url: "https://dav.mailbox.org/carddav/99/",
    };
    const result = ensureMailboxCollections({
      kind: "addressbook",
      source: [ncAddressbook],
      target: [collected, mbAddressbook],
      mapping: [{ source: "Kontakte", target: "Gesammelte Adressen" }],
    });
    expect(result.get("Kontakte")?.url).toBe(collected.url);
  });

  it("prefers an explicit mapping over the fallback collection", () => {
    const work: DavCollection = {
      kind: "calendar",
      name: "Arbeit",
      url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMg/",
    };
    const result = ensureMailboxCollections({
      kind: "calendar",
      source: [{ ...ncCalendar, name: "Familie" }],
      target: [mbCalendar, work],
      mapping: [{ source: "Familie", target: "Arbeit" }],
    });
    expect(result.get("Familie")?.url).toBe(work.url);
  });

  it("matches an explicit mapping without regard to case", () => {
    const collected: DavCollection = {
      kind: "addressbook",
      name: "Gesammelte Adressen",
      url: "https://dav.mailbox.org/carddav/99/",
    };
    const result = ensureMailboxCollections({
      kind: "addressbook",
      source: [{ ...ncAddressbook, name: "Contacts" }],
      target: [collected],
      mapping: [{ source: " contacts ", target: "GESAMMELTE adressen" }],
    });
    expect(result.get("Contacts")?.url).toBe(collected.url);
  });

  it("throws MigrationConfigError when the mapped target does not exist", () => {
    expect(() =>
      ensureMailboxCollections({
        kind: "addressbook",
        source: [{ ...ncAddressbook, name: "Contacts" }],
        target: [mbAddressbook],
        mapping: [{ source: "Contacts", target: "Kontakte (katja)" }],
      }),
    ).toThrow(MigrationConfigError);
    expect(() =>
      ensureMailboxCollections({
        kind: "addressbook",
        source: [{ ...ncAddressbook, name: "Contacts" }],
        target: [mbAddressbook],
        mapping: [{ source: "Contacts", target: "Kontakte (katja)" }],
      }),
    ).toThrow(/Ziel-Adressbuch "Kontakte \(katja\)" aus --map "Contacts=Kontakte \(katja\)"/);
  });

  it("ignores mapping entries for names outside the given kind", () => {
    const result = ensureMailboxCollections({
      kind: "calendar",
      source: [ncCalendar],
      target: [mbCalendar],
      mapping: [{ source: "Contacts", target: "Kontakte" }],
    });
    expect(result.get("Persönlich")?.url).toBe(mbCalendar.url);
  });
});

describe("planMailboxCollections", () => {
  it("records a missing mapped target and maps a placeholder", () => {
    const plan = planMailboxCollections({
      kind: "calendar",
      source: [ncCalendar],
      target: [mbCalendar],
      mapping: [{ source: "Persönlich", target: "Personal" }],
      createMissing: true,
    });

    expect(plan.creations).toEqual([{ kind: "calendar", source: "Persönlich", name: "Personal" }]);
    expect(plan.mapping.get("Persönlich")).toEqual({
      kind: "calendar",
      name: "Personal",
      url: "",
    });
    expect(plan.mapping.get("persönlich")?.url).toBe("");
  });

  it("announces the same new target only once", () => {
    const plan = planMailboxCollections({
      kind: "calendar",
      source: [ncCalendar, { ...ncCalendar, name: "Arbeit", url: "…/a/" }],
      target: [mbCalendar],
      mapping: [
        { source: "Persönlich", target: "Gemeinsam" },
        { source: "Arbeit", target: "gemeinsam" },
      ],
      createMissing: true,
    });

    expect(plan.creations).toHaveLength(1);
    expect(plan.mapping.get("Arbeit")?.name).toBe("Gemeinsam");
    expect(plan.mapping.get("Persönlich")).toBe(plan.mapping.get("Arbeit"));
  });

  it("keeps the fallback and creates nothing without createMissing", () => {
    const plan = planMailboxCollections({
      kind: "calendar",
      source: [{ ...ncCalendar, name: "Familie" }],
      target: [mbCalendar],
    });

    expect(plan.creations).toEqual([]);
    expect(plan.mapping.get("Familie")?.name).toBe("Kalender");
  });

  it("still aborts for a missing mapped target without createMissing", () => {
    expect(() =>
      planMailboxCollections({
        kind: "calendar",
        source: [ncCalendar],
        target: [mbCalendar],
        mapping: [{ source: "Persönlich", target: "Personal" }],
      }),
    ).toThrow(MigrationConfigError);
  });

  it("creates a collection named after the source when the target side has none", () => {
    const plan = planMailboxCollections({
      kind: "calendar",
      source: [ncCalendar],
      target: [],
      createMissing: true,
    });

    expect(plan.creations).toEqual([
      { kind: "calendar", source: "Persönlich", name: "Persönlich" },
    ]);
    expect(plan.mapping.get("Persönlich")?.name).toBe("Persönlich");
  });
});

describe("runMigration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("dry run performs zero writes and reports planned objects", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event, { ...event, uid: "e2@nc" }]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);

    const report = await runMigration({
      source,
      target,
      dryRun: true,
    });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(targetMocks.putContactObject).not.toHaveBeenCalled();
    expect(report.dryRun).toBe(true);
    expect(report.totals.fetched).toBe(3);
    expect(report.totals.created).toBe(0);
    expect(report.collections).toHaveLength(2);
  });

  it("write run PUTs each object once and counts created", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);
    targetMocks.putCalendarObject.mockResolvedValue("created");
    targetMocks.putContactObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
    });

    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(targetMocks.putContactObject).toHaveBeenCalledOnce();
    expect(report.totals.created).toBe(2);
    expect(report.totals.failed).toBe(0);
  });

  it("counts skipped-existing and failed per collection", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([
      event,
      { ...event, uid: "e2@nc" },
      { ...event, uid: "e3@nc" },
    ]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.putCalendarObject
      .mockResolvedValueOnce("skipped-existing")
      .mockResolvedValueOnce("created")
      .mockResolvedValueOnce("failed");

    const report = await runMigration({ source, target, dryRun: false });

    const cal = report.collections.find((c) => c.kind === "calendar");
    expect(cal?.skippedExisting).toBe(1);
    expect(cal?.created).toBe(1);
    expect(cal?.failed).toBe(1);
    expect(report.totals.skippedExisting).toBe(1);
  });

  it("counts an object with empty uid as failed without calling target", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([{ ...event, uid: "" }]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);

    const report = await runMigration({ source, target, dryRun: false });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    const cal = report.collections.find((c) => c.kind === "calendar");
    expect(cal?.failed).toBe(1);
    expect(cal?.errors[0]).toContain("missing UID");
  });

  it("respects calendar/addressbook name filters", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([
      ncCalendar,
      { ...ncCalendar, name: "Arbeit", url: "…/w/" },
    ]);
    sourceMocks.listAddressBooks.mockResolvedValue([
      ncAddressbook,
      { ...ncAddressbook, name: "Privat", url: "…/personal/" },
    ]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([]);
    sourceMocks.fetchContacts.mockResolvedValue([]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);

    await runMigration({
      source,
      target,
      dryRun: true,
      calendars: ["Arbeit"],
      addressbooks: ["Privat"],
    });

    expect(sourceMocks.fetchCalendarEvents).toHaveBeenCalledOnce();
    expect(sourceMocks.fetchCalendarEvents.mock.calls[0]?.[0]?.name).toBe("Arbeit");
    expect(sourceMocks.fetchContacts).toHaveBeenCalledOnce();
    expect(sourceMocks.fetchContacts.mock.calls[0]?.[0]?.name).toBe("Privat");
  });

  it("skips excluded calendars and address books without loading them", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([
      ncCalendar,
      { ...ncCalendar, name: "Contact birthdays", url: "…/birthdays/" },
    ]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);
    targetMocks.putCalendarObject.mockResolvedValue("created");
    targetMocks.putContactObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      skip: ["contact BIRTHDAYS", " kontakte "],
    });

    expect(sourceMocks.fetchCalendarEvents).toHaveBeenCalledOnce();
    expect(sourceMocks.fetchCalendarEvents.mock.calls[0]?.[0]?.name).toBe("Persönlich");
    expect(sourceMocks.fetchContacts).not.toHaveBeenCalled();
    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(targetMocks.putContactObject).not.toHaveBeenCalled();

    const skippedCalendar = report.collections.find((c) => c.source === "Contact birthdays");
    expect(skippedCalendar?.skippedByFilter).toBe(true);
    expect(skippedCalendar?.fetched).toBe(0);
    expect(skippedCalendar?.created).toBe(0);
    expect(skippedCalendar?.skippedExisting).toBe(0);
    expect(skippedCalendar?.failed).toBe(0);

    const skippedBook = report.collections.find((c) => c.source === "Kontakte");
    expect(skippedBook?.skippedByFilter).toBe(true);
    expect(skippedBook?.fetched).toBe(0);

    expect(report.totals.fetched).toBe(1);
    expect(report.totals.created).toBe(1);
    expect(report.collections).toHaveLength(3);
  });

  it("does not mark migrated collections as skipped", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);

    const report = await runMigration({ source, target, dryRun: true, skip: ["Familie"] });

    const calendar = report.collections.find((c) => c.kind === "calendar");
    expect(calendar?.source).toBe("Persönlich");
    expect(calendar?.skippedByFilter).toBeUndefined();
    expect(calendar?.fetched).toBe(1);
  });

  it("writes into the explicitly mapped target collection", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const collected: DavCollection = {
      kind: "addressbook",
      name: "Gesammelte Adressen",
      url: "https://dav.mailbox.org/carddav/99/",
    };
    const sourceContacts: DavCollection = { ...ncAddressbook, name: "Contacts" };
    targetMocks.putContactObject.mockResolvedValue("created");
    sourceMocks.listCalendars.mockResolvedValue([]);
    sourceMocks.listAddressBooks.mockResolvedValue([sourceContacts]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([]);
    targetMocks.listAddressBooks.mockResolvedValue([collected, mbAddressbook]);

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      mapping: [{ source: "contacts", target: "KONTAKTE" }],
    });

    expect(targetMocks.putContactObject).toHaveBeenCalledOnce();
    expect(targetMocks.putContactObject.mock.calls[0]?.[0]?.name).toBe("Kontakte");
    const book = report.collections.find((c) => c.kind === "addressbook");
    expect(book?.target).toBe("Kontakte");
    expect(book?.created).toBe(1);
  });

  it("uses an explicit calendar mapping instead of an equal name", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const ownCalendar: DavCollection = { ...mbCalendar, name: "Persönlich", url: "…/pers/" };
    const work: DavCollection = { ...mbCalendar, name: "Arbeit", url: "…/work/" };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.listCalendars.mockResolvedValue([ownCalendar, work]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    await runMigration({
      source,
      target,
      dryRun: false,
      mapping: [{ source: "Persönlich", target: "Arbeit" }],
    });

    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(targetMocks.putCalendarObject.mock.calls[0]?.[0]?.name).toBe("Arbeit");
  });

  it("aborts on a missing mapping target without loading or writing", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const sourceContacts: DavCollection = { ...ncAddressbook, name: "Contacts" };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([sourceContacts]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);

    await expect(
      runMigration({
        source,
        target,
        dryRun: false,
        mapping: [{ source: "Contacts", target: "Kontakte (katja)" }],
      }),
    ).rejects.toBeInstanceOf(MigrationConfigError);

    expect(sourceMocks.fetchCalendarEvents).not.toHaveBeenCalled();
    expect(sourceMocks.fetchContacts).not.toHaveBeenCalled();
    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(targetMocks.putContactObject).not.toHaveBeenCalled();
  });

  it("aborts on a missing mapping target in dry run as well", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);

    await expect(
      runMigration({
        source,
        target,
        dryRun: true,
        mapping: [{ source: "Persönlich", target: "Gibt es nicht" }],
      }),
    ).rejects.toThrow(/Ziel-Kalender "Gibt es nicht"/);

    expect(sourceMocks.fetchCalendarEvents).not.toHaveBeenCalled();
    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
  });

  it("creates a missing mapped calendar and writes into it", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const personal: DavCollection = {
      kind: "calendar",
      name: "Personal",
      url: "https://dav.mailbox.org/caldav/Personal/",
    };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listCalendars
      .mockResolvedValueOnce([mbCalendar])
      .mockResolvedValueOnce([mbCalendar, personal]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.createCollection.mockResolvedValue("created");
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      createMissing: true,
      mapping: [{ source: "Persönlich", target: "Personal" }],
    });

    expect(targetMocks.createCollection).toHaveBeenCalledOnce();
    expect(targetMocks.createCollection).toHaveBeenCalledWith("calendar", "Personal");
    expect(targetMocks.listCalendars).toHaveBeenCalledTimes(2);
    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(targetMocks.putCalendarObject.mock.calls[0]?.[0]?.name).toBe("Personal");
    expect(report.creations).toEqual([{ kind: "calendar", name: "Personal", created: true }]);
    expect(report.totals.created).toBe(1);
  });

  it("creates a missing mapped address book and writes into it", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const sourceContacts: DavCollection = { ...ncAddressbook, name: "Contacts" };
    const targetBook: DavCollection = {
      kind: "addressbook",
      name: "Kontakte (katja)",
      url: "https://dav.mailbox.org/carddav/77/",
    };
    sourceMocks.listCalendars.mockResolvedValue([]);
    sourceMocks.listAddressBooks.mockResolvedValue([sourceContacts]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([]);
    targetMocks.listAddressBooks
      .mockResolvedValueOnce([mbAddressbook])
      .mockResolvedValueOnce([mbAddressbook, targetBook]);
    targetMocks.createCollection.mockResolvedValue("created");
    targetMocks.putContactObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      createMissing: true,
      mapping: [{ source: "Contacts", target: "Kontakte (katja)" }],
    });

    expect(targetMocks.createCollection).toHaveBeenCalledWith("addressbook", "Kontakte (katja)");
    expect(targetMocks.putContactObject).toHaveBeenCalledOnce();
    expect(targetMocks.putContactObject.mock.calls[0]?.[0]?.name).toBe("Kontakte (katja)");
    expect(report.creations).toEqual([
      { kind: "addressbook", name: "Kontakte (katja)", created: true },
    ]);
  });

  it("accepts an existing collection answered with 405 or 409", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const personal: DavCollection = {
      kind: "calendar",
      name: "Personal",
      url: "https://dav.mailbox.org/caldav/Personal/",
    };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listCalendars
      .mockResolvedValueOnce([mbCalendar])
      .mockResolvedValueOnce([mbCalendar, personal]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.createCollection.mockResolvedValue("exists");
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      createMissing: true,
      mapping: [{ source: "Persönlich", target: "Personal" }],
    });

    expect(report.creations).toEqual([{ kind: "calendar", name: "Personal", created: false }]);
    expect(report.totals.failed).toBe(0);
    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
  });

  it("announces a missing collection in a dry run without creating it", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const messages: string[] = [];
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);

    const report = await runMigration({
      source,
      target,
      dryRun: true,
      createMissing: true,
      mapping: [{ source: "Persönlich", target: "Personal" }],
      log: (message) => messages.push(message),
    });

    expect(targetMocks.createCollection).not.toHaveBeenCalled();
    expect(targetMocks.listCalendars).toHaveBeenCalledOnce();
    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(report.creations).toEqual([{ kind: "calendar", name: "Personal", created: false }]);
    expect(messages).toContain('würde anlegen: Kalender "Personal"');
    expect(report.totals.fetched).toBe(1);
  });

  it("creates nothing for a skipped source collection", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      createMissing: true,
      skip: ["Persönlich"],
      mapping: [{ source: "Persönlich", target: "Personal" }],
    });

    expect(targetMocks.createCollection).not.toHaveBeenCalled();
    expect(report.creations).toEqual([]);
    expect(report.collections[0]?.skippedByFilter).toBe(true);
  });

  it("fails when the created collection is missing from the refreshed list", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([event]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.createCollection.mockResolvedValue("created");

    await expect(
      runMigration({
        source,
        target,
        dryRun: false,
        createMissing: true,
        mapping: [{ source: "Persönlich", target: "Personal" }],
      }),
    ).rejects.toBeInstanceOf(MigrationRunError);

    await expect(
      runMigration({
        source,
        target,
        dryRun: false,
        createMissing: true,
        mapping: [{ source: "Persönlich", target: "Personal" }],
      }),
    ).rejects.toThrow(/Kalender "Personal" wurde angelegt/);

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
  });

  it("skips a single event before the cut and counts it as skippedBySince", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([oldEvent, newEvent]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(targetMocks.putCalendarObject.mock.calls[0]?.[1]?.uid).toBe("new@nc");
    const calendar = report.collections.find((c) => c.kind === "calendar");
    expect(calendar?.fetched).toBe(2);
    expect(calendar?.skippedBySince).toBe(1);
    expect(calendar?.created).toBe(1);
    expect(report.totals.skippedBySince).toBe(1);
    expect(report.since).toBe("2025-01-01");
  });

  it("keeps a recurring event from the past without an end", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([endlessRecurring]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(report.totals.created).toBe(1);
    expect(report.totals.skippedBySince).toBe(0);
  });

  it("drops a recurring event whose UNTIL lies before the cut", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([endedRecurring]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    const calendar = report.collections.find((c) => c.kind === "calendar");
    expect(calendar?.skippedBySince).toBe(1);
    expect(calendar?.created).toBe(0);
    expect(report.totals.skippedBySince).toBe(1);
  });

  it("leaves address book contacts untouched when --since is set", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([oldEvent]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);
    targetMocks.putCalendarObject.mockResolvedValue("created");
    targetMocks.putContactObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(targetMocks.putContactObject).toHaveBeenCalledOnce();
    const book = report.collections.find((c) => c.kind === "addressbook");
    expect(book?.fetched).toBe(1);
    expect(book?.created).toBe(1);
    expect(book?.skippedBySince).toBe(0);
  });

  it("counts the dropped events in a dry run without writing anything", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([oldEvent, newEvent, endedRecurring]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);

    const report = await runMigration({
      source,
      target,
      dryRun: true,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(targetMocks.putContactObject).not.toHaveBeenCalled();
    const calendar = report.collections.find((c) => c.kind === "calendar");
    expect(calendar?.fetched).toBe(3);
    expect(calendar?.skippedBySince).toBe(2);
    expect(report.totals.fetched).toBe(4);
    expect(report.totals.skippedBySince).toBe(2);
  });

  it("keeps calendar data it cannot judge instead of dropping it", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const broken: DavObject = {
      uid: "broken@nc",
      data: "kein iCalendar",
      sourceUrl: "https://cloud.example.com/…/broken.ics",
    };
    const withoutStart: DavObject = {
      uid: "nostart@nc",
      data: calendarData(["UID:nostart@nc", "SUMMARY:Ohne Start"]),
      sourceUrl: "https://cloud.example.com/…/nostart.ics",
    };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([broken, withoutStart]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    expect(targetMocks.putCalendarObject).toHaveBeenCalledTimes(2);
    expect(report.totals.skippedBySince).toBe(0);
  });

  it("completes a textless reminder before writing and counts it", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([ncAddressbook]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([silentReminderEvent]);
    sourceMocks.fetchContacts.mockResolvedValue([contact]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([mbAddressbook]);
    targetMocks.putCalendarObject.mockResolvedValue("created");
    targetMocks.putContactObject.mockResolvedValue("created");

    const report = await runMigration({ source, target, dryRun: false });

    const written = targetMocks.putCalendarObject.mock.calls[0]?.[1] as DavObject;
    expect(written.data).toContain("DESCRIPTION:Steuer");

    const calendar = report.collections.find((c) => c.kind === "calendar");
    const book = report.collections.find((c) => c.kind === "addressbook");
    expect(calendar?.remindersCompleted).toBe(1);
    expect(book?.remindersCompleted).toBe(0);
    expect(report.totals.remindersCompleted).toBe(1);

    // The balance stays intact: the repair is not a new bucket.
    const totals = report.totals;
    expect(totals.fetched).toBe(
      totals.created + totals.skippedExisting + totals.skippedBySince + totals.failed,
    );
  });

  it("passes an object that already has reminder text through unchanged", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([spokenReminderEvent]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({ source, target, dryRun: false });

    const written = targetMocks.putCalendarObject.mock.calls[0]?.[1] as DavObject;
    expect(written.data).toBe(spokenReminderEvent.data);
    expect(report.totals.remindersCompleted).toBe(0);
  });

  it("counts the reminders a dry run would complete without writing", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const messages: string[] = [];
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([silentReminderEvent]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);

    const report = await runMigration({
      source,
      target,
      dryRun: true,
      log: (message) => messages.push(message),
    });

    expect(targetMocks.putCalendarObject).not.toHaveBeenCalled();
    expect(report.totals.remindersCompleted).toBe(1);
    expect(messages).toContain("  1 textlose Erinnerungen würden ergänzt");
  });

  it("does not count reminders of events dropped by --since", async () => {
    const { source, target, sourceMocks, targetMocks } = makeFixture();
    const oldSilent: DavObject = {
      ...silentReminderEvent,
      uid: "alt@nc",
      data: calendarData([
        "UID:alt@nc",
        "DTSTART:20190110T100000Z",
        "SUMMARY:Alt",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT15M",
        "END:VALARM",
      ]),
    };
    sourceMocks.listCalendars.mockResolvedValue([ncCalendar]);
    sourceMocks.listAddressBooks.mockResolvedValue([]);
    sourceMocks.fetchCalendarEvents.mockResolvedValue([oldSilent, silentReminderEvent]);
    targetMocks.listCalendars.mockResolvedValue([mbCalendar]);
    targetMocks.listAddressBooks.mockResolvedValue([]);
    targetMocks.putCalendarObject.mockResolvedValue("created");

    const report = await runMigration({
      source,
      target,
      dryRun: false,
      since: parseSinceDate("2025-01-01"),
    });

    const calendar = report.collections.find((c) => c.kind === "calendar");
    expect(calendar?.skippedBySince).toBe(1);
    expect(calendar?.remindersCompleted).toBe(1);
    expect(report.totals.remindersCompleted).toBe(1);
    expect(targetMocks.putCalendarObject).toHaveBeenCalledOnce();
    expect(report.totals.fetched).toBe(
      report.totals.created +
        report.totals.skippedExisting +
        report.totals.skippedBySince +
        report.totals.failed,
    );
  });
});
