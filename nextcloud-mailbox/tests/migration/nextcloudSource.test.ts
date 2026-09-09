import { afterEach, describe, expect, it, vi } from "vitest";
import { extractUid, nextcloudSourceClient } from "../../src/services/migration/nextcloudSource.js";
import type { DavCollection } from "../../src/services/migration/types.js";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("extractUid", () => {
  it("extracts UID from an iCalendar string", () => {
    const uid = extractUid(
      "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:abc-123@nextcloud\nEND:VEVENT\nEND:VCALENDAR",
      "ics",
    );
    expect(uid).toBe("abc-123@nextcloud");
  });

  it("extracts UID from a vCard string", () => {
    const uid = extractUid("BEGIN:VCARD\nVERSION:3.0\nFN:Alice\nUID:vc-xyz\nEND:VCARD", "vcf");
    expect(uid).toBe("vc-xyz");
  });

  it("returns null for malformed data", () => {
    expect(extractUid("not an ical", "ics")).toBeNull();
    expect(extractUid("", "ics")).toBeNull();
  });

  it("returns null when VEVENT has no UID", () => {
    const data =
      "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:no uid\nEND:VEVENT\nEND:VCALENDAR";
    expect(extractUid(data, "ics")).toBeNull();
  });
});

describe("nextcloudSourceClient", () => {
  it("builds DAV base url from server url and user", () => {
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "t",
    });
    expect(source.davBaseUrl).toBe("https://cloud.example.com/remote.php/dav");
  });

  it("strips trailing slash and remote.php/dav suffix before building", () => {
    const client = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com/remote.php/dav/",
      user: "alice",
      appPassword: "t",
    });
    expect(client.davBaseUrl).toBe("https://cloud.example.com/remote.php/dav");
  });

  it("lists calendars via injected caldav client", async () => {
    const inject = {
      fetchCalendars: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
          displayName: "Persönlich",
        },
        {
          url: "https://cloud.example.com/remote.php/dav/calendars/alice/w/",
          displayName: "Arbeit",
        },
      ]),
    };
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "t",
      caldav: inject as never,
    });

    const calendars = await source.listCalendars();

    expect(inject.fetchCalendars).toHaveBeenCalledOnce();
    expect(calendars).toEqual([
      {
        kind: "calendar",
        name: "Persönlich",
        url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
      },
      {
        kind: "calendar",
        name: "Arbeit",
        url: "https://cloud.example.com/remote.php/dav/calendars/alice/w/",
      },
    ]);
  });

  it("lists address books via injected carddav client", async () => {
    const inject = {
      fetchAddressBooks: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
          displayName: "Kontakte",
        },
      ]),
    };
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "t",
      carddav: inject as never,
    });

    const books = await source.listAddressBooks();

    expect(inject.fetchAddressBooks).toHaveBeenCalledOnce();
    expect(books).toEqual([
      {
        kind: "addressbook",
        name: "Kontakte",
        url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
      },
    ]);
  });

  it("fetches calendar objects for one collection", async () => {
    const ics =
      "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:e1@nc\nDTSTART:20260101T090000Z\nDTEND:20260101T100000Z\nSUMMARY:Test\nEND:VEVENT\nEND:VCALENDAR";
    const inject = {
      fetchCalendars: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
          displayName: "P",
        },
      ]),
      fetchCalendarObjects: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/e1.ics",
          data: ics,
          etag: '"e1-etag"',
        },
      ]),
    };
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "t",
      caldav: inject as never,
    });

    const collection: DavCollection = {
      kind: "calendar",
      name: "P",
      url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
    };
    const events = await source.fetchCalendarEvents(collection);

    expect(inject.fetchCalendarObjects).toHaveBeenCalledWith({
      calendar: expect.objectContaining({ url: collection.url }),
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.uid).toBe("e1@nc");
    expect(events[0]?.data).toContain("BEGIN:VCALENDAR");
    expect(events[0]?.etag).toBe('"e1-etag"');
  });

  it("fetches vCards for one collection", async () => {
    const vcard = "BEGIN:VCARD\nVERSION:3.0\nFN:Bob\nUID:v1@nc\nEND:VCARD";
    const inject = {
      fetchAddressBooks: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
          displayName: "C",
        },
      ]),
      fetchVCards: vi.fn().mockResolvedValue([
        {
          url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/v1.vcf",
          data: vcard,
          etag: '"v1-etag"',
        },
      ]),
    };
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "t",
      carddav: inject as never,
    });

    const collection: DavCollection = {
      kind: "addressbook",
      name: "C",
      url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
    };
    const contacts = await source.fetchContacts(collection);

    expect(inject.fetchVCards).toHaveBeenCalledOnce();
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.uid).toBe("v1@nc");
    expect(contacts[0]?.data).toContain("BEGIN:VCARD");
  });
});
