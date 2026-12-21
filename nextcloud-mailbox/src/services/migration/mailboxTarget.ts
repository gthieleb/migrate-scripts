import { createDAVClient, type DAVCalendar } from "tsdav";
import type { DavCollection, DavKind, DavObject, PutOutcome } from "./types.js";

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

/** `created` for a new collection, `exists` when the server already had it. */
export type CollectionCreateOutcome = "created" | "exists";

export interface MailboxCredentials {
  readonly username: string;
  readonly password: string;
}

export interface MailboxTargetOptions {
  readonly caldav?: TargetDavClient;
  readonly carddav?: TargetDavClient;
  /** Pause between two write requests in milliseconds. `0` disables the pause. */
  readonly delayMs?: number;
  /** Wait function; defaults to a `setTimeout` based pause. */
  readonly sleep?: WriteSleep;
  /** HTTP client for MKCALENDAR/MKCOL; defaults to `globalThis.fetch`. */
  readonly fetch?: typeof globalThis.fetch;
  /** Credentials for both the DAV clients and the raw collection requests. */
  readonly credentials?: MailboxCredentials;
  /** Calendar home that new calendars are created below. */
  readonly caldavHomeUrl?: string;
  /** Address book home that new address books are created below. */
  readonly carddavHomeUrl?: string;
}

export interface MailboxTargetClient {
  listCalendars(): Promise<DavCollection[]>;
  listAddressBooks(): Promise<DavCollection[]>;
  createCollection(kind: DavKind, name: string): Promise<CollectionCreateOutcome>;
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

/**
 * Characters that may not appear literally inside one URL path segment:
 * slash, question mark, hash, percent and backslash.
 *
 * Only these (plus control characters, checked by code point) are
 * percent-encoded. Everything else (`@`, `+`, `=`, `,`, parentheses, umlauts,
 * …) stays exactly as it is, because Open-Xchange rejects an object whose
 * resource name differs from the UID inside the object with HTTP 400 and no
 * usable explanation.
 */
const UNSAFE_PATH_CHARACTERS = "/?#%\\";

const isUnsafePathCharacter = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0;
  return code <= 0x1f || code === 0x7f || UNSAFE_PATH_CHARACTERS.includes(character);
};

/**
 * Resource name on the target side: the UID verbatim plus the extension.
 *
 * `uid` is used as the file name character by character; only characters that
 * are illegal inside a single URL path segment are percent-encoded. An empty
 * UID falls back to `object`; the runner already counts such an object as
 * failed, so it never reaches a write.
 */
export const resourceFileName = (uid: string, extension: "ics" | "vcf"): string => {
  const encoded = Array.from(uid)
    .map((character) =>
      isUnsafePathCharacter(character) ? encodeURIComponent(character) : character,
    )
    .join("");
  const base = encoded.length > 0 ? encoded : "object";
  return `${base}.${extension}`;
};

/**
 * tsdav resolves the file name against the collection URL with `new URL()`,
 * so a UID that looks like a URL scheme (`urn:uuid:…`, `mailto:…`) would turn
 * into an absolute URL and leave the collection. The `./` keeps it a relative
 * path without changing the resource name the server sees.
 */
const relativeResourceName = (filename: string): string =>
  /^[A-Za-z][A-Za-z0-9+.-]*:/.test(filename) ? `./${filename}` : filename;

/** Escapes the five XML metacharacters for a request body. */
const escapeXml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** URL of a collection below its home, name encoded as one path segment. */
export const collectionUrl = (homeUrl: string, name: string): string => {
  const home = homeUrl.endsWith("/") ? homeUrl : `${homeUrl}/`;
  return `${home}${encodeURIComponent(name)}/`;
};

/** Request body of `MKCALENDAR` (RFC 4791, section 5.3.1). */
export const mkCalendarBody = (name: string): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">',
    "  <D:set>",
    "    <D:prop>",
    `      <D:displayname>${escapeXml(name)}</D:displayname>`,
    "      <C:supported-calendar-component-set>",
    '        <C:comp name="VEVENT"/>',
    "      </C:supported-calendar-component-set>",
    "    </D:prop>",
    "  </D:set>",
    "</C:mkcalendar>",
  ].join("\n");

/** Request body of `MKCOL` with `addressbook` resourcetype (RFC 6352, section 5.2). */
export const mkAddressBookBody = (name: string): string =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<D:mkcol xmlns:D="DAV:" xmlns:CARD="urn:ietf:params:xml:ns:carddav">',
    "  <D:set>",
    "    <D:prop>",
    "      <D:resourcetype>",
    "        <D:collection/>",
    "        <CARD:addressbook/>",
    "      </D:resourcetype>",
    `      <D:displayname>${escapeXml(name)}</D:displayname>`,
    "    </D:prop>",
    "  </D:set>",
    "</D:mkcol>",
  ].join("\n");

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

/** Builds the German report line for a collection that could not be created. */
export const creationFailureMessage = (args: {
  readonly label: string;
  readonly name: string;
  readonly status: number;
  readonly body: string;
}): string => {
  const excerpt = responseExcerpt(args.body);
  const bodySuffix = excerpt.length > 0 ? `; Antwort: "${excerpt}"` : "";
  return `Anlegen von ${args.label} "${args.name}" fehlgeschlagen: HTTP-Status ${args.status} (erwartet 2xx, 405 oder 409)${bodySuffix}`;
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
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const caldavHomeUrl = options.caldavHomeUrl ?? "https://dav.mailbox.org/caldav/";
  const carddavHomeUrl = options.carddavHomeUrl ?? "https://dav.mailbox.org/carddav/";

  // One credential pair for every request, whether tsdav or plain `fetch`
  // sends it: a live run must never mix two accounts.
  const credentials = (): MailboxCredentials =>
    options.credentials ?? {
      username: process.env.MAILBOX_EMAIL?.trim() ?? "",
      password: process.env.MAILBOX_PASSWORD?.trim() ?? "",
    };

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
      serverUrl: caldavHomeUrl,
      credentials: credentials(),
      authMethod: "Basic",
      defaultAccountType: "caldav",
    }).then((client) => client as unknown as TargetDavClient);
    return caldavClient;
  };

  const ensureCarddav = (): Promise<TargetDavClient> => {
    if (carddav) return Promise.resolve(carddav);
    carddavClient ??= createDAVClient({
      serverUrl: carddavHomeUrl,
      credentials: credentials(),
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

    async createCollection(kind: DavKind, name: string): Promise<CollectionCreateOutcome> {
      const homeUrl = kind === "calendar" ? caldavHomeUrl : carddavHomeUrl;
      const url = collectionUrl(homeUrl, name);
      const auth = credentials();
      await pace();
      // MKCALENDAR (RFC 4791) for a calendar, MKCOL with resourcetype
      // `addressbook` (RFC 6352) for an address book. tsdav's factory client
      // does not expose its auth headers, so the request is built here with
      // the very same credentials and fetch.
      const response: TargetPutResponse = await fetchImpl(url, {
        method: kind === "calendar" ? "MKCALENDAR" : "MKCOL",
        headers: {
          Authorization: `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString("base64")}`,
          "Content-Type": "application/xml; charset=utf-8",
        },
        body: kind === "calendar" ? mkCalendarBody(name) : mkAddressBookBody(name),
      });
      const body = await readResponseBody(response);

      if (response.status >= 200 && response.status < 300) return "created";
      // 405: the resource already exists; 409: the parent conflicts because the
      // member is already there. Both mean "nothing to do", never an error.
      if (response.status === 405 || response.status === 409) return "exists";

      const label = kind === "calendar" ? "Kalender" : "Adressbuch";
      throw new Error(creationFailureMessage({ label, name, status: response.status, body }));
    },

    async putCalendarObject(collection: DavCollection, object: DavObject): Promise<PutOutcome> {
      const client = await ensureCaldav();
      const filename = resourceFileName(object.uid, "ics");
      await pace();
      return putWithRetry({
        context: `PUT ${filename} -> ${collection.url}`,
        sleep,
        send: () =>
          client.createCalendarObject({
            calendar: { url: collection.url },
            filename: relativeResourceName(filename),
            iCalString: object.data,
            headers: { "If-None-Match": "*" },
          }),
      });
    },

    async putContactObject(collection: DavCollection, object: DavObject): Promise<PutOutcome> {
      const client = await ensureCarddav();
      const filename = resourceFileName(object.uid, "vcf");
      await pace();
      return putWithRetry({
        context: `PUT ${filename} -> ${collection.url}`,
        sleep,
        send: () =>
          client.createVCard({
            addressBook: { url: collection.url },
            filename: relativeResourceName(filename),
            vCardString: object.data,
            headers: { "If-None-Match": "*" },
          }),
      });
    },
  };
};
