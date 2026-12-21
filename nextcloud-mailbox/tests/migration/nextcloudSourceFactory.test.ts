import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextcloudSourceClient } from "../../src/services/migration/nextcloudSource.js";
import type { DavCollection } from "../../src/services/migration/types.js";

/**
 * Covers the real code path: no `caldav`/`carddav` client is injected, so the
 * module has to build one via `createDAVClient`. tsdav returns a Promise there,
 * which is the exact shape that broke the live run.
 */
const { createDAVClientMock } = vi.hoisted(() => ({ createDAVClientMock: vi.fn() }));

vi.mock("tsdav", () => ({ createDAVClient: createDAVClientMock }));

const calendarIcs =
  "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:e1@nc\nDTSTART:20260101T090000Z\nEND:VEVENT\nEND:VCALENDAR";

const contactVcf = "BEGIN:VCARD\nVERSION:3.0\nFN:Bob\nUID:v1@nc\nEND:VCARD";

interface MockDavClient {
  fetchCalendars: ReturnType<typeof vi.fn>;
  fetchCalendarObjects: ReturnType<typeof vi.fn>;
  fetchAddressBooks: ReturnType<typeof vi.fn>;
  fetchVCards: ReturnType<typeof vi.fn>;
}

const makeDavClient = (): MockDavClient => ({
  fetchCalendars: vi.fn().mockResolvedValue([
    {
      url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
      displayName: "Persönlich",
    },
  ]),
  fetchCalendarObjects: vi.fn().mockResolvedValue([
    {
      url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/e1.ics",
      data: calendarIcs,
      etag: '"e1-etag"',
    },
  ]),
  fetchAddressBooks: vi.fn().mockResolvedValue([
    {
      url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
      displayName: "Kontakte",
    },
  ]),
  fetchVCards: vi.fn().mockResolvedValue([
    {
      url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/v1.vcf",
      data: contactVcf,
      etag: '"v1-etag"',
    },
  ]),
});

const calendarCollection: DavCollection = {
  kind: "calendar",
  name: "Persönlich",
  url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
};

const addressBookCollection: DavCollection = {
  kind: "addressbook",
  name: "Kontakte",
  url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
};

const buildSource = () =>
  nextcloudSourceClient({
    baseUrl: "https://cloud.example.com",
    user: "alice",
    appPassword: "app-password",
  });

let caldavClient: MockDavClient;
let carddavClient: MockDavClient;

beforeEach(() => {
  vi.clearAllMocks();
  caldavClient = makeDavClient();
  carddavClient = makeDavClient();
  createDAVClientMock.mockImplementation((params: { defaultAccountType?: string }) =>
    Promise.resolve(params.defaultAccountType === "carddav" ? carddavClient : caldavClient),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("nextcloudSourceClient without injected DAV clients", () => {
  it("awaits the promise from createDAVClient and lists calendars", async () => {
    const source = buildSource();

    const calendars = await source.listCalendars();

    expect(caldavClient.fetchCalendars).toHaveBeenCalledOnce();
    expect(calendars).toEqual([
      {
        kind: "calendar",
        name: "Persönlich",
        url: "https://cloud.example.com/remote.php/dav/calendars/alice/p/",
      },
    ]);
  });

  it("passes server url, credentials and account type to createDAVClient", async () => {
    const source = buildSource();

    await source.listCalendars();
    await source.listAddressBooks();

    expect(createDAVClientMock).toHaveBeenCalledWith({
      serverUrl: "https://cloud.example.com/remote.php/dav",
      credentials: { username: "alice", password: "app-password" },
      authMethod: "Basic",
      defaultAccountType: "caldav",
    });
    expect(createDAVClientMock).toHaveBeenCalledWith({
      serverUrl: "https://cloud.example.com/remote.php/dav",
      credentials: { username: "alice", password: "app-password" },
      authMethod: "Basic",
      defaultAccountType: "carddav",
    });
  });

  it("lists address books through the created carddav client", async () => {
    const source = buildSource();

    const books = await source.listAddressBooks();

    expect(carddavClient.fetchAddressBooks).toHaveBeenCalledOnce();
    expect(books).toEqual([
      {
        kind: "addressbook",
        name: "Kontakte",
        url: "https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/",
      },
    ]);
  });

  it("fetches calendar events through the created caldav client", async () => {
    const source = buildSource();

    const events = await source.fetchCalendarEvents(calendarCollection);

    expect(caldavClient.fetchCalendarObjects).toHaveBeenCalledWith({
      calendar: { url: calendarCollection.url },
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.uid).toBe("e1@nc");
    expect(events[0]?.etag).toBe('"e1-etag"');
  });

  it("fetches contacts through the created carddav client", async () => {
    const source = buildSource();

    const contacts = await source.fetchContacts(addressBookCollection);

    expect(carddavClient.fetchVCards).toHaveBeenCalledWith({
      addressBook: { url: addressBookCollection.url },
    });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.uid).toBe("v1@nc");
  });

  it("creates each DAV client only once per client kind", async () => {
    const source = buildSource();

    await source.listCalendars();
    await source.fetchCalendarEvents(calendarCollection);
    await source.fetchCalendarEvents(calendarCollection);
    await source.listCalendars();
    await source.listAddressBooks();
    await source.fetchContacts(addressBookCollection);
    await source.listAddressBooks();

    const accountTypes = createDAVClientMock.mock.calls.map(
      (call) => (call[0] as { defaultAccountType?: string }).defaultAccountType,
    );
    expect(createDAVClientMock).toHaveBeenCalledTimes(2);
    expect(accountTypes).toEqual(["caldav", "carddav"]);
    expect(caldavClient.fetchCalendars).toHaveBeenCalledTimes(2);
    expect(caldavClient.fetchCalendarObjects).toHaveBeenCalledTimes(2);
    expect(carddavClient.fetchAddressBooks).toHaveBeenCalledTimes(2);
    expect(carddavClient.fetchVCards).toHaveBeenCalledOnce();
  });

  it("shares one in-flight creation when calls run concurrently", async () => {
    const source = buildSource();

    await Promise.all([source.listCalendars(), source.fetchCalendarEvents(calendarCollection)]);

    expect(createDAVClientMock).toHaveBeenCalledOnce();
  });

  it("does not create a client when one is injected", async () => {
    const injected = makeDavClient();
    const source = nextcloudSourceClient({
      baseUrl: "https://cloud.example.com",
      user: "alice",
      appPassword: "app-password",
      caldav: injected as never,
    });

    await source.listCalendars();

    expect(createDAVClientMock).not.toHaveBeenCalled();
    expect(injected.fetchCalendars).toHaveBeenCalledOnce();
  });
});
