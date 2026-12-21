import { beforeEach, describe, expect, it, vi } from "vitest";
import { MigrationConfigError } from "../../src/services/migration/env.js";
import {
  ensureMailboxCollections,
  type MailboxTargetClient,
  type NextcloudSourceClient,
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
});
