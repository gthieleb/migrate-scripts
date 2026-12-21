import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  collectionFilename,
  defaultWriteDelayMs,
  failureMessage,
  isRetryableStatus,
  type MailboxTargetClient,
  mailboxTargetClient,
  maxExcerptLength,
  maxRetryAfterMs,
  maxWriteAttempts,
  parseRetryAfterMs,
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

  beforeEach(() => {
    mockClient = {
      fetchCalendars: vi.fn(),
      fetchAddressBooks: vi.fn(),
      createCalendarObject: vi.fn(),
      createVCard: vi.fn(),
    };
    sleep = vi.fn<WriteSleep>(() => Promise.resolve());
    target = buildTarget();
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
      filename: "e1_nextcloud.ics",
      iCalString: calendarObject.data,
      headers: { "If-None-Match": "*" },
    });
    expect(result).toBe("created");
    expect(sleep).not.toHaveBeenCalled();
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
      filename: "v1_nextcloud.vcf",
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
