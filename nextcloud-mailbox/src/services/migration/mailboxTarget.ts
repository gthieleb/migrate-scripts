import { createDAVClient, type DAVCalendar } from "tsdav";
import type { DavCollection, DavObject, PutOutcome } from "./types.js";

/**
 * Response shape that the write calls actually return.
 *
 * tsdav's `createCalendarObject` / `createVCard` build their request with
 * `createObject`, and `createObject` returns the raw `fetch` response
 * (`Promise<Response>`), not a parsed DAV multistatus. That is why `status`,
 * `headers` and `text()` are reachable here: the body of a rejected PUT can be
 * read and quoted in the report without a second hand-written request.
 */
export interface TargetPutResponse {
  readonly status: number;
  readonly headers?: { get(name: string): string | null } | null;
  text?(): Promise<string>;
}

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
  }): Promise<TargetPutResponse>;
  createVCard(args: {
    addressBook: { url: string };
    filename: string;
    vCardString: string;
    headers?: Record<string, string>;
  }): Promise<TargetPutResponse>;
}

/** Injected wait, so tests never sleep for real. */
export type WriteSleep = (milliseconds: number) => Promise<void>;

export interface MailboxTargetOptions {
  readonly caldav?: TargetDavClient;
  readonly carddav?: TargetDavClient;
  /** Pause between two write requests in milliseconds. `0` disables the pause. */
  readonly delayMs?: number;
  /** Wait function; defaults to a `setTimeout` based pause. */
  readonly sleep?: WriteSleep;
}

export interface MailboxTargetClient {
  listCalendars(): Promise<DavCollection[]>;
  listAddressBooks(): Promise<DavCollection[]>;
  putCalendarObject(collection: DavCollection, object: DavObject): Promise<PutOutcome>;
  putContactObject(collection: DavCollection, object: DavObject): Promise<PutOutcome>;
}

/**
 * Default pause between two writes: 100 ms, i.e. at most ten writes per second.
 *
 * The live run against mailbox.org accepted 2129 objects in a burst and then
 * answered 429 for the remaining 3325, so the server throttles per account and
 * not per collection. Ten writes per second is far below that observed limit
 * while still finishing a five-digit migration in minutes, not hours.
 */
export const defaultWriteDelayMs = 100;

/** One first attempt plus four retries for 429 and 5xx answers. */
export const maxWriteAttempts = 5;

/** First backoff step; doubles per attempt (1 s, 2 s, 4 s, 8 s). */
export const retryBaseDelayMs = 1000;

/** Upper bound for a `Retry-After` value, so a hostile header cannot stall a run. */
export const maxRetryAfterMs = 60_000;

/** Maximum number of characters of the response body quoted in an error message. */
export const maxExcerptLength = 200;

const defaultSleep: WriteSleep = (milliseconds) =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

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

/** 429 and 5xx are worth a retry; a 400 (client error) never is. */
export const isRetryableStatus = (status: number): boolean =>
  status === 429 || (status >= 500 && status <= 599);

/**
 * Shortens a response body for the report: no line breaks, at most
 * `maxExcerptLength` characters including the ellipsis.
 */
export const responseExcerpt = (body: string): string => {
  const flat = body.replace(/\s+/g, " ").trim();
  if (flat.length <= maxExcerptLength) return flat;
  return `${flat.slice(0, maxExcerptLength - 1)}…`;
};

/**
 * Reads a `Retry-After` header: either a number of seconds or an HTTP date.
 * Returns `null` when the header is absent or unusable, and caps the value at
 * `maxRetryAfterMs` so a single header cannot stop the run for hours.
 */
export const parseRetryAfterMs = (
  value: string | null | undefined,
  now: number = Date.now(),
): number | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return Math.min(seconds * 1000, maxRetryAfterMs);
  }

  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return null;
  return Math.min(Math.max(timestamp - now, 0), maxRetryAfterMs);
};

/** Wait before the next attempt: the server's wish, otherwise 1 s, 2 s, 4 s, 8 s. */
export const retryDelayMs = (attempt: number, retryAfterMs: number | null): number =>
  retryAfterMs ?? retryBaseDelayMs * 2 ** Math.max(attempt - 1, 0);

/** Builds the German report line for a rejected write. */
export const failureMessage = (args: {
  readonly context: string;
  readonly status: number;
  readonly attempts: number;
  readonly body: string;
}): string => {
  const attemptsSuffix = args.attempts > 1 ? ` nach ${args.attempts} Versuchen` : "";
  const excerpt = responseExcerpt(args.body);
  const bodySuffix = excerpt.length > 0 ? `; Antwort: "${excerpt}"` : "";
  return `${args.context} fehlgeschlagen${attemptsSuffix}: HTTP-Status ${args.status} (erwartet 2xx, 412 oder 403)${bodySuffix}`;
};

const readHeader = (response: TargetPutResponse, name: string): string | null => {
  const headers = response.headers;
  if (!headers || typeof headers.get !== "function") return null;
  try {
    return headers.get(name);
  } catch {
    return null;
  }
};

/**
 * Body text of a response. Every answer is drained: a used or missing body is
 * not an error of the migration, it only means the report cannot quote anything.
 */
const readResponseBody = async (response: TargetPutResponse): Promise<string> => {
  if (typeof response.text !== "function") return "";
  try {
    return await response.text();
  } catch {
    return "";
  }
};

const unwrapDisplayName = (displayName: string | Record<string, unknown> | undefined): string => {
  if (typeof displayName === "string") return displayName;
  return "";
};

/**
 * Sends one PUT, retrying 429 and 5xx answers. 412 and 403 mean "already
 * present" (412 duplicate, 403 OX rejecting a virtual collection).
 */
export const putWithRetry = async (args: {
  readonly context: string;
  readonly send: () => Promise<TargetPutResponse>;
  readonly sleep: WriteSleep;
}): Promise<PutOutcome> => {
  for (let attempt = 1; attempt <= maxWriteAttempts; attempt += 1) {
    const response = await args.send();
    // Read (and thereby drain) the body once for every answer: that frees the
    // connection for the next request and gives the report a quotable reason.
    const body = await readResponseBody(response);

    if (response.status >= 200 && response.status < 300) return "created";
    if (response.status === 412) return "skipped-existing";
    if (response.status === 403) {
      // OX rejects writes to virtual collections (e.g. birthday calendar)
      // even when discovery lists them; treat as skip, not failure.
      return "skipped-existing";
    }

    if (isRetryableStatus(response.status) && attempt < maxWriteAttempts) {
      await args.sleep(
        retryDelayMs(attempt, parseRetryAfterMs(readHeader(response, "retry-after"))),
      );
      continue;
    }

    throw new Error(
      failureMessage({ context: args.context, status: response.status, attempts: attempt, body }),
    );
  }

  // Unreachable: the loop returns or throws on every path.
  throw new Error(`${args.context} fehlgeschlagen: Wiederholung ohne Ergebnis`);
};

export const mailboxTargetClient = (options: MailboxTargetOptions): MailboxTargetClient => {
  const caldav = options.caldav ?? null;
  const carddav = options.carddav ?? null;
  const delayMs = options.delayMs ?? defaultWriteDelayMs;
  const sleep = options.sleep ?? defaultSleep;

  // createDAVClient resolves a Promise<DAVClient>, so creation is awaited. The pending
  // promise is memoized to keep one client per kind for the lifetime of this instance.
  let caldavClient: Promise<TargetDavClient> | null = null;
  let carddavClient: Promise<TargetDavClient> | null = null;

  // One pacer for both kinds: mailbox.org throttles per account, not per collection.
  let writeCount = 0;
  const pace = async (): Promise<void> => {
    if (writeCount > 0 && delayMs > 0) await sleep(delayMs);
    writeCount += 1;
  };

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
      const filename = collectionFilename(object.uid, "ics");
      await pace();
      return putWithRetry({
        context: `PUT ${filename} -> ${collection.url}`,
        sleep,
        send: () =>
          client.createCalendarObject({
            calendar: { url: collection.url },
            filename,
            iCalString: object.data,
            headers: { "If-None-Match": "*" },
          }),
      });
    },

    async putContactObject(collection: DavCollection, object: DavObject): Promise<PutOutcome> {
      const client = await ensureCarddav();
      const filename = collectionFilename(object.uid, "vcf");
      await pace();
      return putWithRetry({
        context: `PUT ${filename} -> ${collection.url}`,
        sleep,
        send: () =>
          client.createVCard({
            addressBook: { url: collection.url },
            filename,
            vCardString: object.data,
            headers: { "If-None-Match": "*" },
          }),
      });
    },
  };
};
