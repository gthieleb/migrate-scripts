import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectionFilename,
  type MailboxTargetClient,
  mailboxTargetClient,
  type TargetDavClient,
} from "../../src/services/migration/mailboxTarget.js";
import type { DavCollection, DavObject } from "../../src/services/migration/types.js";

const collection: DavCollection = {
  kind: "calendar",
  name: "Persönlich",
  url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/",
};

const calendarObject: DavObject = {
  uid: "e1@nextcloud",
  data: "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:e1@nextcloud\nEND:VEVENT\nEND:VCALENDAR",
  sourceUrl: "https://cloud.example.com/remote.php/dav/calendars/alice/e1.ics",
};

const contactObject: DavObject = {
  uid: "v1@nextcloud",
  data: "BEGIN:VCARD\nVERSION:3.0\nFN:Alice\nUID:v1@nextcloud\nEND:VCARD",
  sourceUrl: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/v1.vcf",
};

describe("collectionFilename", () => {
  it("sanitizes uid into a safe ics filename", () => {
    expect(collectionFilename("e1@nextcloud", "ics")).toBe("e1_nextcloud.ics");
  });

  it("keeps allowed characters and extension", () => {
    expect(collectionFilename("abc-DEF_123.456", "vcf")).toBe("abc-DEF_123.456.vcf");
  });

  it("handles empty uid", () => {
    expect(collectionFilename("", "ics")).toBe("object.ics");
  });
});

describe("mailboxTargetClient", () => {
  let target: MailboxTargetClient;
  let mockClient: {
    fetchCalendars: ReturnType<typeof vi.fn>;
    fetchAddressBooks: ReturnType<typeof vi.fn>;
    createCalendarObject: ReturnType<typeof vi.fn>;
    createVCard: ReturnType<typeof vi.fn>;
    davRequest: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockClient = {
      fetchCalendars: vi.fn(),
      fetchAddressBooks: vi.fn(),
      createCalendarObject: vi.fn(),
      createVCard: vi.fn(),
      davRequest: vi.fn(),
    };
    target = mailboxTargetClient({
      caldav: mockClient as unknown as TargetDavClient,
      carddav: mockClient as unknown as TargetDavClient,
    });
  });

  it("lists mailbox calendars filtering special collections", async () => {
    mockClient.fetchCalendars.mockResolvedValue([
      {
        url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/",
        displayName: "Kalender",
      },
      {
        url: "https://dav.mailbox.org/caldav/Y2FsOi8vMS8w/",
        displayName: "Geburtstage",
      },
      {
        url: "https://dav.mailbox.org/caldav/schedule-inbox/",
        displayName: "Schedule Inbox",
      },
      { url: "https://dav.mailbox.org/caldav/MzM/", displayName: "Aufgaben" },
    ]);

    const calendars = await target.listCalendars();

    expect(calendars).toEqual([
      {
        kind: "calendar",
        name: "Kalender",
        url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/",
      },
    ]);
  });

  it("lists mailbox address books as-is", async () => {
    mockClient.fetchAddressBooks.mockResolvedValue([
      { url: "https://dav.mailbox.org/carddav/32/", displayName: "Kontakte" },
      {
        url: "https://dav.mailbox.org/carddav/6/",
        displayName: "Globales Adressbuch",
      },
    ]);

    const books = await target.listAddressBooks();

    expect(books).toEqual([
      {
        kind: "addressbook",
        name: "Kontakte",
        url: "https://dav.mailbox.org/carddav/32/",
      },
      {
        kind: "addressbook",
        name: "Globales Adressbuch",
        url: "https://dav.mailbox.org/carddav/6/",
      },
    ]);
  });

  it("creates calendar object with If-None-Match and returns created on 201", async () => {
    mockClient.createCalendarObject.mockResolvedValue({ status: 201 });

    const result = await target.putCalendarObject(collection, calendarObject);

    expect(mockClient.createCalendarObject).toHaveBeenCalledWith({
      calendar: { url: collection.url },
      filename: "e1_nextcloud.ics",
      iCalString: calendarObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
  });

  it("maps 412 to skipped-existing", async () => {
    mockClient.createCalendarObject.mockResolvedValue({ status: 412 });

    const result = await target.putCalendarObject(collection, calendarObject);
    expect(result).toBe("skipped-existing");
  });

  it("maps 403 on virtual Geburtstage collection to skipped-existing", async () => {
    const virtual: DavCollection = {
      ...collection,
      url: "https://dav.mailbox.org/caldav/Y2FsOi8vMS8w/",
    };
    mockClient.createCalendarObject.mockResolvedValue({ status: 403 });

    const result = await target.putCalendarObject(virtual, calendarObject);
    expect(result).toBe("skipped-existing");
  });

  it("throws on unexpected status so runner counts it as failed", async () => {
    mockClient.createCalendarObject.mockResolvedValue({ status: 500 });

    await expect(target.putCalendarObject(collection, calendarObject)).rejects.toThrow(
      "unexpected HTTP status 500",
    );
  });

  it("creates vCard object with If-None-Match and returns created on 201", async () => {
    mockClient.createVCard.mockResolvedValue({ status: 201 });

    const result = await target.putContactObject(
      { ...collection, kind: "addressbook" },
      contactObject,
    );

    expect(mockClient.createVCard).toHaveBeenCalledWith({
      addressBook: { url: collection.url },
      filename: "v1_nextcloud.vcf",
      vCardString: contactObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
  });

  it("maps vCard 412 to skipped-existing", async () => {
    mockClient.createVCard.mockResolvedValue({ status: 412 });

    const result = await target.putContactObject(
      { ...collection, kind: "addressbook" },
      contactObject,
    );
    expect(result).toBe("skipped-existing");
  });

  it("throws MigrationConfigError-like error on thrown fetch", async () => {
    mockClient.createCalendarObject.mockRejectedValue(new Error("network down"));

    await expect(target.putCalendarObject(collection, calendarObject)).rejects.toThrow(
      "network down",
    );
  });
});
