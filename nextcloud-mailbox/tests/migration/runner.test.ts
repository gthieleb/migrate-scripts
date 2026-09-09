import { beforeEach, describe, expect, it, vi } from "vitest";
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
});
