import { createDAVClient, type DAVCalendar, type DAVResponse } from "tsdav";
import type { DavCollection, DavObject, PutOutcome } from "./types.js";

/** tsdav client surface used by the target side (read + write). */
export interface TargetDavClient {
  fetchCalendars(): Promise<DAVCalendar[]>;
  fetchAddressBooks(): Promise<
    Array<{ url: string; displayName?: string | Record<string, unknown> }>
  >;
  createCalendarObject(args: {
    calendar: { url: string };
    filename: string;
    iCalString: string;
    headers?: Record<string, string>;
  }): Promise<DAVResponse>;
  createVCard(args: {
    addressBook: { url: string };
    filename: string;
    vCardString: string;
    headers?: Record<string, string>;
  }): Promise<DAVResponse>;
}

export interface MailboxTargetOptions {
  readonly caldav?: TargetDavClient;
  readonly carddav?: TargetDavClient;
}

export interface MailboxTargetClient {
  listCalendars(): Promise<DavCollection[]>;
  listAddressBooks(): Promise<DavCollection[]>;
  putCalendarObject(collection: DavCollection, object: DavObject): Promise<PutOutcome>;
  putContactObject(collection: DavCollection, object: DavObject): Promise<PutOutcome>;
}

/**
 * Special OX collections that must never receive migrated objects:
 * - schedule-inbox / schedule-outbox (iTIP scheduling, not a calendar)
 * - "Geburtstage" (virtual, contacts-derived; OX rejects writes)
 * - "Aufgaben" (VTODO-only collection; we migrate VEVENTs only)
 */
const SKIP_URL_PATTERNS: readonly RegExp[] = [/\/schedule-(inbox|outbox)\/?$/i];

const SKIP_NAME_PATTERNS: readonly RegExp[] = [/^geburtstage$/i, /^aufgaben$/i, /^birthday/i];

const isSkippedCollection = (collection: { name: string; url: string }): boolean =>
  SKIP_URL_PATTERNS.some((pattern) => pattern.test(collection.url)) ||
  SKIP_NAME_PATTERNS.some((pattern) => pattern.test(collection.name));

/** Maps a filename-safe string from an arbitrary UID. */
export const collectionFilename = (uid: string, extension: "ics" | "vcf"): string => {
  const safe = uid.replace(/[^A-Za-z0-9._-]/g, "_");
  const base = safe.length > 0 ? safe : "object";
  return `${base}.${extension}`;
};

const toOutcome = (status: number, context: string): PutOutcome => {
  if (status >= 200 && status < 300) return "created";
  if (status === 412) return "skipped-existing";
  if (status === 403) {
    // OX rejects writes to virtual collections (e.g. birthday calendar)
    // even when discovery lists them; treat as skip, not failure.
    return "skipped-existing";
  }
  throw new Error(`${context} failed: unexpected HTTP status ${status} (expected 2xx, 412 or 403)`);
};

const unwrapDisplayName = (displayName: string | Record<string, unknown> | undefined): string => {
  if (typeof displayName === "string") return displayName;
  return "";
};

export const mailboxTargetClient = (options: MailboxTargetOptions): MailboxTargetClient => {
  const caldav = options.caldav ?? null;
  const carddav = options.carddav ?? null;

  // createDAVClient resolves a Promise<DAVClient>, so creation is awaited. The pending
  // promise is memoized to keep one client per kind for the lifetime of this instance.
  let caldavClient: Promise<TargetDavClient> | null = null;
  let carddavClient: Promise<TargetDavClient> | null = null;

  const ensureCaldav = (): Promise<TargetDavClient> => {
    if (caldav) return Promise.resolve(caldav);
    caldavClient ??= createDAVClient({
      serverUrl: "https://dav.mailbox.org/caldav/",
      credentials: {
        username: process.env.MAILBOX_EMAIL ?? "",
        password: process.env.MAILBOX_PASSWORD ?? "",
      },
      authMethod: "Basic",
      defaultAccountType: "caldav",
    }).then((client) => client as unknown as TargetDavClient);
    return caldavClient;
  };

  const ensureCarddav = (): Promise<TargetDavClient> => {
    if (carddav) return Promise.resolve(carddav);
    carddavClient ??= createDAVClient({
      serverUrl: "https://dav.mailbox.org/carddav/",
      credentials: {
        username: process.env.MAILBOX_EMAIL ?? "",
        password: process.env.MAILBOX_PASSWORD ?? "",
      },
      authMethod: "Basic",
      defaultAccountType: "carddav",
    }).then((client) => client as unknown as TargetDavClient);
    return carddavClient;
  };

  return {
    async listCalendars(): Promise<DavCollection[]> {
      const client = await ensureCaldav();
      const calendars = await client.fetchCalendars();
      return calendars
        .map((cal: DAVCalendar) => ({
          kind: "calendar" as const,
          name: unwrapDisplayName(cal.displayName) || cal.url,
          url: cal.url,
        }))
        .filter((cal) => !isSkippedCollection(cal));
    },

    async listAddressBooks(): Promise<DavCollection[]> {
      const client = await ensureCarddav();
      const books = await client.fetchAddressBooks();
      return books.map((book) => ({
        kind: "addressbook" as const,
        name: unwrapDisplayName(book.displayName) || book.url,
        url: book.url,
      }));
    },

    async putCalendarObject(collection: DavCollection, object: DavObject): Promise<PutOutcome> {
      const client = await ensureCaldav();
      const response = await client.createCalendarObject({
        calendar: { url: collection.url },
        filename: collectionFilename(object.uid, "ics"),
        iCalString: object.data,
        headers: { "If-None-Match": "*" },
      });
      return toOutcome(
        response.status,
        `PUT ${collectionFilename(object.uid, "ics")} -> ${collection.url}`,
      );
    },

    async putContactObject(collection: DavCollection, object: DavObject): Promise<PutOutcome> {
      const client = await ensureCarddav();
      const response = await client.createVCard({
        addressBook: { url: collection.url },
        filename: collectionFilename(object.uid, "vcf"),
        vCardString: object.data,
        headers: { "If-None-Match": "*" },
      });
      return toOutcome(
        response.status,
        `PUT ${collectionFilename(object.uid, "vcf")} -> ${collection.url}`,
      );
    },
  };
};
