import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailboxTargetClient } from "../../src/services/migration/mailboxTarget.js";
import type { DavCollection, DavObject } from "../../src/services/migration/types.js";

/**
 * Covers the real code path: no `caldav`/`carddav` client is injected, so the
 * module has to build one via `createDAVClient`. tsdav returns a Promise there,
 * which is the exact shape that broke the live run.
 */
const { createDAVClientMock } = vi.hoisted(() => ({ createDAVClientMock: vi.fn() }));

vi.mock("tsdav", () => ({ createDAVClient: createDAVClientMock }));

const collection: DavCollection = {
  kind: "calendar",
  name: "Persönlich",
  url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/",
};

const addressBook: DavCollection = {
  kind: "addressbook",
  name: "Kontakte",
  url: "https://dav.mailbox.org/carddav/32/",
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

interface MockDavClient {
  fetchCalendars: ReturnType<typeof vi.fn>;
  fetchAddressBooks: ReturnType<typeof vi.fn>;
  createCalendarObject: ReturnType<typeof vi.fn>;
  createVCard: ReturnType<typeof vi.fn>;
}

const makeDavClient = (): MockDavClient => ({
  fetchCalendars: vi.fn().mockResolvedValue([
    { url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/", displayName: "Kalender" },
    { url: "https://dav.mailbox.org/caldav/schedule-inbox/", displayName: "Schedule Inbox" },
  ]),
  fetchAddressBooks: vi
    .fn()
    .mockResolvedValue([{ url: "https://dav.mailbox.org/carddav/32/", displayName: "Kontakte" }]),
  createCalendarObject: vi.fn().mockResolvedValue({ status: 201 }),
  createVCard: vi.fn().mockResolvedValue({ status: 201 }),
});

let caldavClient: MockDavClient;
let carddavClient: MockDavClient;
const originalEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.MAILBOX_EMAIL = "owner@mailbox.org";
  process.env.MAILBOX_PASSWORD = "mailbox-password";
  caldavClient = makeDavClient();
  carddavClient = makeDavClient();
  createDAVClientMock.mockImplementation((params: { defaultAccountType?: string }) =>
    Promise.resolve(params.defaultAccountType === "carddav" ? carddavClient : caldavClient),
  );
});

afterEach(() => {
  vi.clearAllMocks();
  process.env = { ...originalEnv };
});

describe("mailboxTargetClient without injected DAV clients", () => {
  it("awaits the promise from createDAVClient and lists calendars", async () => {
    const target = mailboxTargetClient({});

    const calendars = await target.listCalendars();

    expect(caldavClient.fetchCalendars).toHaveBeenCalledOnce();
    expect(calendars).toEqual([
      { kind: "calendar", name: "Kalender", url: "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/" },
    ]);
  });

  it("passes mailbox server urls and env credentials to createDAVClient", async () => {
    const target = mailboxTargetClient({});

    await target.listCalendars();
    await target.listAddressBooks();

    expect(createDAVClientMock).toHaveBeenCalledWith({
      serverUrl: "https://dav.mailbox.org/caldav/",
      credentials: { username: "owner@mailbox.org", password: "mailbox-password" },
      authMethod: "Basic",
      defaultAccountType: "caldav",
    });
    expect(createDAVClientMock).toHaveBeenCalledWith({
      serverUrl: "https://dav.mailbox.org/carddav/",
      credentials: { username: "owner@mailbox.org", password: "mailbox-password" },
      authMethod: "Basic",
      defaultAccountType: "carddav",
    });
  });

  it("lists address books through the created carddav client", async () => {
    const target = mailboxTargetClient({});

    const books = await target.listAddressBooks();

    expect(carddavClient.fetchAddressBooks).toHaveBeenCalledOnce();
    expect(books).toEqual([
      { kind: "addressbook", name: "Kontakte", url: "https://dav.mailbox.org/carddav/32/" },
    ]);
  });

  it("puts a calendar object through the created caldav client", async () => {
    const target = mailboxTargetClient({});

    const result = await target.putCalendarObject(collection, calendarObject);

    expect(caldavClient.createCalendarObject).toHaveBeenCalledWith({
      calendar: { url: collection.url },
      filename: "e1@nextcloud.ics",
      iCalString: calendarObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
  });

  it("puts a vCard through the created carddav client", async () => {
    const target = mailboxTargetClient({});

    const result = await target.putContactObject(addressBook, contactObject);

    expect(carddavClient.createVCard).toHaveBeenCalledWith({
      addressBook: { url: addressBook.url },
      filename: "v1@nextcloud.vcf",
      vCardString: contactObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
  });

  it("creates a calendar by plain fetch with the env credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 201, text: () => Promise.resolve("") });
    const target = mailboxTargetClient({
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      delayMs: 0,
    });

    const result = await target.createCollection("calendar", "Personal");

    expect(result).toBe("created");
    expect(createDAVClientMock).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://dav.mailbox.org/caldav/Personal/");
    expect(init?.method).toBe("MKCALENDAR");
    expect(init?.headers).toEqual({
      Authorization: `Basic ${Buffer.from("owner@mailbox.org:mailbox-password").toString("base64")}`,
      "Content-Type": "application/xml; charset=utf-8",
    });
  });

  it("creates each DAV client only once per client kind", async () => {
    const target = mailboxTargetClient({});

    await target.listCalendars();
    await target.putCalendarObject(collection, calendarObject);
    await target.putCalendarObject(collection, calendarObject);
    await target.listAddressBooks();
    await target.putContactObject(addressBook, contactObject);

    const accountTypes = createDAVClientMock.mock.calls.map(
      (call) => (call[0] as { defaultAccountType?: string }).defaultAccountType,
    );
    expect(createDAVClientMock).toHaveBeenCalledTimes(2);
    expect(accountTypes).toEqual(["caldav", "carddav"]);
    expect(caldavClient.fetchCalendars).toHaveBeenCalledOnce();
    expect(caldavClient.createCalendarObject).toHaveBeenCalledTimes(2);
    expect(carddavClient.fetchAddressBooks).toHaveBeenCalledOnce();
    expect(carddavClient.createVCard).toHaveBeenCalledOnce();
  });

  it("does not create a client when one is injected", async () => {
    const injected = makeDavClient();
    const target = mailboxTargetClient({ caldav: injected as never });

    await target.listCalendars();

    expect(createDAVClientMock).not.toHaveBeenCalled();
    expect(injected.fetchCalendars).toHaveBeenCalledOnce();
  });
});
