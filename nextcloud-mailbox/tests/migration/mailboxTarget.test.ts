import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  collectionUrl,
  creationFailureMessage,
  defaultWriteDelayMs,
  failureMessage,
  isRetryableStatus,
  type MailboxTargetClient,
  mailboxTargetClient,
  maxExcerptLength,
  maxRetryAfterMs,
  maxWriteAttempts,
  mkAddressBookBody,
  mkCalendarBody,
  parseRetryAfterMs,
  resourceFileName,
  responseExcerpt,
  retryBaseDelayMs,
  retryDelayMs,
  type TargetDavClient,
  type TargetPutResponse,
  type WriteSleep,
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

/** Builds a response like the raw `fetch` answer tsdav hands back. */
const reply = (status: number, body?: string, retryAfter?: string): TargetPutResponse => ({
  status,
  ...(retryAfter === undefined ? {} : { headers: new Headers({ "retry-after": retryAfter }) }),
  ...(body === undefined ? {} : { text: () => Promise.resolve(body) }),
});

describe("resourceFileName", () => {
  it("keeps an at sign untouched", () => {
    expect(resourceFileName("e1@nextcloud", "ics")).toBe("e1@nextcloud.ics");
    expect(resourceFileName("040000008200E0@example", "ics")).toBe("040000008200E0@example.ics");
  });

  it("keeps other allowed characters and the extension", () => {
    expect(resourceFileName("abc-DEF_123.456", "vcf")).toBe("abc-DEF_123.456.vcf");
    expect(resourceFileName("a+b=c,d(e)f", "ics")).toBe("a+b=c,d(e)f.ics");
    expect(resourceFileName("Grüße", "vcf")).toBe("Grüße.vcf");
  });

  it("encodes a slash instead of the whole uid", () => {
    expect(resourceFileName("a/b", "ics")).toBe("a%2Fb.ics");
    expect(resourceFileName("e/1@nextcloud", "ics")).toBe("e%2F1@nextcloud.ics");
  });

  it("encodes question mark, hash, percent and control characters", () => {
    expect(resourceFileName("a?b#c%d", "vcf")).toBe("a%3Fb%23c%25d.vcf");
    expect(resourceFileName("a\\b", "ics")).toBe("a%5Cb.ics");
    expect(resourceFileName("a\u0007b", "ics")).toBe("a%07b.ics");
  });

  it("handles empty uid", () => {
    expect(resourceFileName("", "ics")).toBe("object.ics");
  });
});

describe("collectionUrl", () => {
  it("appends the encoded name as one segment and ends with a slash", () => {
    expect(collectionUrl("https://dav.mailbox.org/caldav/", "Personal")).toBe(
      "https://dav.mailbox.org/caldav/Personal/",
    );
    expect(collectionUrl("https://dav.mailbox.org/caldav", "Personal (katja)")).toBe(
      "https://dav.mailbox.org/caldav/Personal%20(katja)/",
    );
  });
});

describe("collection bodies", () => {
  it("builds an MKCALENDAR body with display name and VEVENT", () => {
    const body = mkCalendarBody('Personal & "Katja"');
    expect(body).toContain("<C:mkcalendar");
    expect(body).toContain('<C:comp name="VEVENT"/>');
    expect(body).toContain("<D:displayname>Personal &amp; &quot;Katja&quot;</D:displayname>");
  });

  it("builds an MKCOL body with the addressbook resourcetype", () => {
    const body = mkAddressBookBody("Kontakte (katja)");
    expect(body).toContain("<D:mkcol");
    expect(body).toContain("<D:resourcetype>");
    expect(body).toContain("<D:collection/>");
    expect(body).toContain("<CARD:addressbook/>");
    expect(body).toContain("<D:displayname>Kontakte (katja)</D:displayname>");
  });
});

describe("creationFailureMessage", () => {
  it("names kind, name, status and quotes the answer", () => {
    const message = creationFailureMessage({
      label: "Kalender",
      name: "Personal",
      status: 400,
      body: "MKCOL not allowed",
    });
    expect(message).toContain('Anlegen von Kalender "Personal" fehlgeschlagen');
    expect(message).toContain("HTTP-Status 400");
    expect(message).toContain("(erwartet 2xx, 405 oder 409)");
    expect(message).toContain('Antwort: "MKCOL not allowed"');
  });
});

describe("responseExcerpt", () => {
  it("flattens line breaks and surrounding whitespace", () => {
    expect(responseExcerpt("  Ungültig\n\n  UID  stimmt\r\nnicht  ")).toBe(
      "Ungültig UID stimmt nicht",
    );
  });

  it("keeps short bodies verbatim", () => {
    expect(responseExcerpt("Bad Request")).toBe("Bad Request");
  });

  it("cuts a long body to the maximum length including the ellipsis", () => {
    const excerpt = responseExcerpt("x".repeat(500));
    expect(excerpt).toHaveLength(maxExcerptLength);
    expect(excerpt.endsWith("…")).toBe(true);
  });

  it("returns an empty string for an empty body", () => {
    expect(responseExcerpt("   ")).toBe("");
  });
});

describe("parseRetryAfterMs", () => {
  it("reads seconds", () => {
    expect(parseRetryAfterMs("3")).toBe(3000);
    expect(parseRetryAfterMs(" 0 ")).toBe(0);
  });

  it("reads an HTTP date relative to now", () => {
    const now = Date.parse("Mon, 21 Dec 2026 10:00:00 GMT");
    expect(parseRetryAfterMs("Mon, 21 Dec 2026 10:00:20 GMT", now)).toBe(20_000);
  });

  it("never returns a negative wait for a past date", () => {
    const now = Date.parse("Mon, 21 Dec 2026 10:00:00 GMT");
    expect(parseRetryAfterMs("Mon, 21 Dec 2026 09:59:00 GMT", now)).toBe(0);
  });

  it("caps an extreme value", () => {
    expect(parseRetryAfterMs("86400")).toBe(maxRetryAfterMs);
  });

  it("returns null for a missing or unusable header", () => {
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs(undefined)).toBeNull();
    expect(parseRetryAfterMs("")).toBeNull();
    expect(parseRetryAfterMs("bald")).toBeNull();
  });
});

describe("retryDelayMs", () => {
  it("doubles the backoff per attempt", () => {
    expect(retryDelayMs(1, null)).toBe(retryBaseDelayMs);
    expect(retryDelayMs(2, null)).toBe(2000);
    expect(retryDelayMs(3, null)).toBe(4000);
    expect(retryDelayMs(4, null)).toBe(8000);
  });

  it("prefers the server's Retry-After value", () => {
    expect(retryDelayMs(4, 250)).toBe(250);
  });
});

describe("isRetryableStatus", () => {
  it("retries 429 and 5xx only", () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(599)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(403)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(600)).toBe(false);
  });
});

describe("failureMessage", () => {
  it("names the status and quotes the body", () => {
    const message = failureMessage({
      context: "PUT e1.ics -> https://dav.mailbox.org/caldav/1/",
      status: 400,
      attempts: 1,
      body: "Der Kalender-Eintrag ist ungültig",
    });
    expect(message).toContain("HTTP-Status 400");
    expect(message).toContain('Antwort: "Der Kalender-Eintrag ist ungültig"');
    expect(message).toContain("(erwartet 2xx, 412 oder 403)");
  });

  it("counts the attempts when it retried", () => {
    const message = failureMessage({
      context: "PUT e1.ics",
      status: 429,
      attempts: 5,
      body: "",
    });
    expect(message).toContain("nach 5 Versuchen");
  });

  it("omits the answer part when the body is empty", () => {
    const message = failureMessage({ context: "PUT e1.ics", status: 500, attempts: 1, body: "" });
    expect(message).not.toContain("Antwort");
  });
});

describe("mailboxTargetClient", () => {
  let target: MailboxTargetClient;
  let sleep: Mock<WriteSleep>;
  let fetchMock: Mock<typeof globalThis.fetch>;
  let mockClient: {
    fetchCalendars: ReturnType<typeof vi.fn>;
    fetchAddressBooks: ReturnType<typeof vi.fn>;
    createCalendarObject: ReturnType<typeof vi.fn>;
    createVCard: ReturnType<typeof vi.fn>;
  };

  const buildTarget = (delayMs?: number): MailboxTargetClient =>
    mailboxTargetClient({
      caldav: mockClient as unknown as TargetDavClient,
      carddav: mockClient as unknown as TargetDavClient,
      sleep,
      ...(delayMs === undefined ? {} : { delayMs }),
    });

  const buildCreatingTarget = (): MailboxTargetClient =>
    mailboxTargetClient({
      caldav: mockClient as unknown as TargetDavClient,
      carddav: mockClient as unknown as TargetDavClient,
      sleep,
      delayMs: 0,
      credentials: { username: "owner@mailbox.org", password: "app-password" },
      fetch: fetchMock,
    });

  const replyWithBody = (status: number, body = ""): TargetPutResponse => ({
    status,
    text: () => Promise.resolve(body),
  });

  beforeEach(() => {
    mockClient = {
      fetchCalendars: vi.fn(),
      fetchAddressBooks: vi.fn(),
      createCalendarObject: vi.fn(),
      createVCard: vi.fn(),
    };
    sleep = vi.fn<WriteSleep>(() => Promise.resolve());
    fetchMock = vi.fn<typeof globalThis.fetch>();
    target = buildTarget();
  });

  it("creates a calendar with MKCALENDAR below the calendar home", async () => {
    fetchMock.mockResolvedValue(replyWithBody(201) as Response);

    const result = await buildCreatingTarget().createCollection("calendar", "Personal");

    expect(result).toBe("created");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://dav.mailbox.org/caldav/Personal/");
    expect(init?.method).toBe("MKCALENDAR");
    expect(init?.headers).toEqual({
      Authorization: `Basic ${Buffer.from("owner@mailbox.org:app-password").toString("base64")}`,
      "Content-Type": "application/xml; charset=utf-8",
    });
    expect(init?.body).toContain("<C:mkcalendar");
    expect(init?.body).toContain("<D:displayname>Personal</D:displayname>");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("creates an address book with MKCOL and the addressbook resourcetype", async () => {
    fetchMock.mockResolvedValue(replyWithBody(201) as Response);

    const result = await buildCreatingTarget().createCollection("addressbook", "Kontakte (katja)");

    expect(result).toBe("created");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://dav.mailbox.org/carddav/Kontakte%20(katja)/");
    expect(init?.method).toBe("MKCOL");
    expect(init?.body).toContain("<D:mkcol");
    expect(init?.body).toContain("<CARD:addressbook/>");
    expect(init?.body).toContain("<D:displayname>Kontakte (katja)</D:displayname>");
  });

  it("treats 405 and 409 as an existing collection without an error", async () => {
    fetchMock
      .mockResolvedValueOnce(replyWithBody(405) as Response)
      .mockResolvedValueOnce(replyWithBody(409) as Response);
    const creating = buildCreatingTarget();

    await expect(creating.createCollection("calendar", "Personal")).resolves.toBe("exists");
    await expect(creating.createCollection("addressbook", "Kontakte")).resolves.toBe("exists");
  });

  it("throws with status and answer for any other status", async () => {
    fetchMock.mockResolvedValue(replyWithBody(400, "MKCOL not allowed") as Response);

    await expect(buildCreatingTarget().createCollection("calendar", "Personal")).rejects.toThrow(
      /Anlegen von Kalender "Personal" fehlgeschlagen: HTTP-Status 400 .*MKCOL not allowed/,
    );
  });

  it("waits the configured delay before a second collection request", async () => {
    fetchMock.mockResolvedValue(replyWithBody(201) as Response);
    const paced = mailboxTargetClient({
      caldav: mockClient as unknown as TargetDavClient,
      carddav: mockClient as unknown as TargetDavClient,
      sleep,
      delayMs: 150,
      credentials: { username: "owner@mailbox.org", password: "app-password" },
      fetch: fetchMock,
    });

    await paced.createCollection("calendar", "Personal");
    await paced.createCollection("calendar", "Arbeit");

    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(150);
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
    mockClient.createCalendarObject.mockResolvedValue(reply(201));

    const result = await target.putCalendarObject(collection, calendarObject);

    expect(mockClient.createCalendarObject).toHaveBeenCalledWith({
      calendar: { url: collection.url },
      filename: "e1@nextcloud.ics",
      iCalString: calendarObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sends the raw object unchanged while encoding only the resource name", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(201));
    const slashed: DavObject = {
      ...calendarObject,
      uid: "e/1@nextcloud",
      data: "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:e/1@nextcloud\nEND:VEVENT\nEND:VCALENDAR",
    };

    await target.putCalendarObject(collection, slashed);

    const call = mockClient.createCalendarObject.mock.calls[0]?.[0];
    expect(call?.filename).toBe("e%2F1@nextcloud.ics");
    expect(call?.iCalString).toContain("UID:e/1@nextcloud");
  });

  it("keeps a scheme-like uid a relative resource and does not leave the collection", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(201));
    const urnObject: DavObject = {
      ...calendarObject,
      uid: "urn:uuid:1234",
      data: "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:urn:uuid:1234\nEND:VEVENT\nEND:VCALENDAR",
    };

    await target.putCalendarObject(collection, urnObject);

    const call = mockClient.createCalendarObject.mock.calls[0]?.[0];
    // `new URL("./urn:uuid:1234.ics", collection.url)` stays inside the collection.
    expect(call?.filename).toBe("./urn:uuid:1234.ics");
    expect(new URL(call?.filename, collection.url).href).toBe(
      "https://dav.mailbox.org/caldav/Y2FsOi8vMC8zMQ/urn:uuid:1234.ics",
    );
  });

  it("drains the response body of a successful write", async () => {
    const text = vi.fn(() => Promise.resolve(""));
    mockClient.createCalendarObject.mockResolvedValue({ status: 201, text });

    await target.putCalendarObject(collection, calendarObject);

    expect(text).toHaveBeenCalledOnce();
  });

  it("maps 412 to skipped-existing", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(412));

    const result = await target.putCalendarObject(collection, calendarObject);
    expect(result).toBe("skipped-existing");
    expect(sleep).not.toHaveBeenCalled();
    expect(mockClient.createCalendarObject).toHaveBeenCalledOnce();
  });

  it("maps 403 on virtual Geburtstage collection to skipped-existing", async () => {
    const virtual: DavCollection = {
      ...collection,
      url: "https://dav.mailbox.org/caldav/Y2FsOi8vMS8w/",
    };
    mockClient.createCalendarObject.mockResolvedValue(reply(403));

    const result = await target.putCalendarObject(virtual, calendarObject);
    expect(result).toBe("skipped-existing");
    expect(sleep).not.toHaveBeenCalled();
    expect(mockClient.createCalendarObject).toHaveBeenCalledOnce();
  });

  it("waits the default delay between two writes, but not before the first", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(201));

    await target.putCalendarObject(collection, calendarObject);
    await target.putCalendarObject(collection, { ...calendarObject, uid: "e2@nextcloud" });
    await target.putCalendarObject(collection, { ...calendarObject, uid: "e3@nextcloud" });

    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([
      defaultWriteDelayMs,
      defaultWriteDelayMs,
    ]);
  });

  it("uses the configured delay", async () => {
    target = buildTarget(250);
    mockClient.createCalendarObject.mockResolvedValue(reply(201));

    await target.putCalendarObject(collection, calendarObject);
    await target.putCalendarObject(collection, { ...calendarObject, uid: "e2@nextcloud" });

    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(250);
  });

  it("does not wait at all with a delay of zero", async () => {
    target = buildTarget(0);
    mockClient.createCalendarObject.mockResolvedValue(reply(201));

    await target.putCalendarObject(collection, calendarObject);
    await target.putCalendarObject(collection, { ...calendarObject, uid: "e2@nextcloud" });

    expect(sleep).not.toHaveBeenCalled();
  });

  it("paces across calendar and address book writes with one pause", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(201));
    mockClient.createVCard.mockResolvedValue(reply(201));

    await target.putCalendarObject(collection, calendarObject);
    await target.putContactObject({ ...collection, kind: "addressbook" }, contactObject);

    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(defaultWriteDelayMs);
  });

  it("retries a single 429 and honours Retry-After in seconds", async () => {
    mockClient.createCalendarObject
      .mockResolvedValueOnce(reply(429, "Zu viele Anfragen", "2"))
      .mockResolvedValueOnce(reply(201));

    const result = await target.putCalendarObject(collection, calendarObject);

    expect(result).toBe("created");
    expect(mockClient.createCalendarObject).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("retries a permanent 429 five times and then counts an error", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(429, "Zu viele Anfragen"));

    await expect(target.putCalendarObject(collection, calendarObject)).rejects.toThrow(
      `nach ${maxWriteAttempts} Versuchen`,
    );
    expect(mockClient.createCalendarObject).toHaveBeenCalledTimes(maxWriteAttempts);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000, 2000, 4000, 8000]);
  });

  it("retries a 500 with growing backoff", async () => {
    mockClient.createCalendarObject
      .mockResolvedValueOnce(reply(500, "Interner Fehler"))
      .mockResolvedValueOnce(reply(503))
      .mockResolvedValueOnce(reply(201));

    const result = await target.putCalendarObject(collection, calendarObject);

    expect(result).toBe("created");
    expect(mockClient.createCalendarObject).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000, 2000]);
  });

  it("does not retry a 400 and quotes status and body in the error", async () => {
    mockClient.createCalendarObject.mockResolvedValue(
      reply(400, "Ungültiger Kalender-Eintrag: UID stimmt nicht mit dem Dateinamen überein"),
    );

    await expect(target.putCalendarObject(collection, calendarObject)).rejects.toThrow(
      /HTTP-Status 400 .*UID stimmt nicht mit dem Dateinamen überein/,
    );
    expect(mockClient.createCalendarObject).toHaveBeenCalledOnce();
    expect(sleep).not.toHaveBeenCalled();
  });

  it("reports a 400 without a readable body without an answer part", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(400));

    const error = await target
      .putCalendarObject(collection, calendarObject)
      .then(() => null)
      .catch((caught: unknown) => caught as Error);

    expect(error?.message).toContain("HTTP-Status 400");
    expect(error?.message).not.toContain("Antwort");
  });

  it("limits the quoted body to 200 characters", async () => {
    mockClient.createCalendarObject.mockResolvedValue(reply(400, `Fehler ${"y".repeat(500)}`));

    const error = await target
      .putCalendarObject(collection, calendarObject)
      .then(() => null)
      .catch((caught: unknown) => caught as Error);

    const quoted = error?.message.split('Antwort: "')[1]?.replace(/"$/, "") ?? "";
    expect(quoted).toHaveLength(maxExcerptLength);
  });

  it("creates vCard object with If-None-Match and returns created on 201", async () => {
    mockClient.createVCard.mockResolvedValue(reply(201));

    const result = await target.putContactObject(
      { ...collection, kind: "addressbook" },
      contactObject,
    );

    expect(mockClient.createVCard).toHaveBeenCalledWith({
      addressBook: { url: collection.url },
      filename: "v1@nextcloud.vcf",
      vCardString: contactObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
  });

  it("maps vCard 412 to skipped-existing", async () => {
    mockClient.createVCard.mockResolvedValue(reply(412));

    const result = await target.putContactObject(
      { ...collection, kind: "addressbook" },
      contactObject,
    );
    expect(result).toBe("skipped-existing");
  });

  it("retries a 429 on a vCard write as well", async () => {
    mockClient.createVCard.mockResolvedValueOnce(reply(429)).mockResolvedValueOnce(reply(201));

    const result = await target.putContactObject(
      { ...collection, kind: "addressbook" },
      contactObject,
    );

    expect(result).toBe("created");
    expect(mockClient.createVCard).toHaveBeenCalledTimes(2);
  });

  it("throws MigrationConfigError-like error on thrown fetch", async () => {
    mockClient.createCalendarObject.mockRejectedValue(new Error("network down"));

    await expect(target.putCalendarObject(collection, calendarObject)).rejects.toThrow(
      "network down",
    );
  });
});
