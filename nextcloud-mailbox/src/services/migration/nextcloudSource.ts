import ICAL from "ical.js";
import { createDAVClient, type DAVCalendar, type DAVObject, type DAVResponse } from "tsdav";
import type { DavCollection, DavObject } from "./types.js";

/** tsdav client surface used by the source side (read-only). */
export interface SourceDavClient {
  fetchCalendars(): Promise<DAVCalendar[]>;
  fetchCalendarObjects(args: {
    calendar: DAVCalendar;
    headers?: Record<string, string>;
  }): Promise<DAVObject[]>;
  fetchAddressBooks(): Promise<Array<{ url: string; displayName?: string }>>;
  fetchVCards(args: { addressBook: { url: string } }): Promise<DAVObject[]>;
}

export interface NextcloudSourceOptions {
  readonly baseUrl: string;
  readonly user: string;
  readonly appPassword: string;
  readonly caldav?: SourceDavClient;
  readonly carddav?: SourceDavClient;
}

export interface NextcloudSourceClient {
  readonly davBaseUrl: string;
  listCalendars(): Promise<DavCollection[]>;
  listAddressBooks(): Promise<DavCollection[]>;
  fetchCalendarEvents(collection: DavCollection): Promise<DavObject[]>;
  fetchContacts(collection: DavCollection): Promise<DavObject[]>;
}

/** Extracts the UID from raw iCalendar or vCard data. Returns null on parse failure. */
export const extractUid = (data: string, kind: "ics" | "vcf"): string | null => {
  try {
    const parsed = ICAL.parse(data);
    const component = new ICAL.Component(parsed as unknown as unknown[]);
    if (kind === "ics") {
      const event = component.getFirstSubcomponent("vevent");
      if (!event) return null;
      const uid = event.getFirstPropertyValue("uid");
      return typeof uid === "string" && uid.length > 0 ? uid : null;
    }
    const uidProp = component.getFirstPropertyValue("uid");
    return typeof uidProp === "string" && uidProp.length > 0 ? uidProp : null;
  } catch (error) {
    if (error instanceof Error) {
      return null;
    }
    return null;
  }
};

const normalizeBase = (input: string): string => {
  const trimmed = input.trim();
  const withoutDav = trimmed.replace(/\/remote\.php\/dav\/?$/i, "");
  return withoutDav.replace(/\/+$/, "");
};

const displayName = (collection: {
  displayName?: string | Record<string, unknown> | null;
  url: string;
}): string => {
  const name = collection.displayName;
  if (typeof name === "string" && name.length > 0) return name;
  return collection.url;
};

export const nextcloudSourceClient = (options: NextcloudSourceOptions): NextcloudSourceClient => {
  const davBaseUrl = `${normalizeBase(options.baseUrl)}/remote.php/dav`;

  const caldav = options.caldav ?? null;
  const carddav = options.carddav ?? null;

  // createDAVClient resolves a Promise<DAVClient>, so creation is awaited. The pending
  // promise is memoized to keep one client per kind for the lifetime of this instance.
  let caldavClient: Promise<SourceDavClient> | null = null;
  let carddavClient: Promise<SourceDavClient> | null = null;

  const ensureCaldav = (): Promise<SourceDavClient> => {
    if (caldav) return Promise.resolve(caldav);
    caldavClient ??= createDAVClient({
      serverUrl: davBaseUrl,
      credentials: {
        username: options.user,
        password: options.appPassword,
      },
      authMethod: "Basic",
      defaultAccountType: "caldav",
    }).then((client) => client as unknown as SourceDavClient);
    return caldavClient;
  };

  const ensureCarddav = (): Promise<SourceDavClient> => {
    if (carddav) return Promise.resolve(carddav);
    carddavClient ??= createDAVClient({
      serverUrl: davBaseUrl,
      credentials: {
        username: options.user,
        password: options.appPassword,
      },
      authMethod: "Basic",
      defaultAccountType: "carddav",
    }).then((client) => client as unknown as SourceDavClient);
    return carddavClient;
  };

  const toCollection =
    (kind: "calendar" | "addressbook") =>
    (collection: {
      displayName?: string | Record<string, unknown> | null;
      url: string;
    }): DavCollection => ({
      kind,
      name: displayName(collection),
      url: collection.url,
    });

  return {
    davBaseUrl,

    async listCalendars(): Promise<DavCollection[]> {
      const client = await ensureCaldav();
      const calendars = await client.fetchCalendars();
      return calendars.map(toCollection("calendar"));
    },

    async listAddressBooks(): Promise<DavCollection[]> {
      const client = await ensureCarddav();
      const books = await client.fetchAddressBooks();
      return books.map(toCollection("addressbook"));
    },

    async fetchCalendarEvents(collection: DavCollection): Promise<DavObject[]> {
      const client = await ensureCaldav();
      const objects = await client.fetchCalendarObjects({
        calendar: { url: collection.url } as DAVCalendar,
      });
      return objects
        .map((obj: DAVObject) => {
          const uid = extractUid(obj.data ?? "", "ics") ?? "";
          const result: DavObject = { uid, data: obj.data ?? "", sourceUrl: obj.url };
          return obj.etag === undefined ? result : { ...result, etag: obj.etag };
        })
        .filter((obj) => obj.uid.length > 0);
    },

    async fetchContacts(collection: DavCollection): Promise<DavObject[]> {
      const client = await ensureCarddav();
      const objects = await client.fetchVCards({
        addressBook: { url: collection.url },
      });
      return objects
        .map((obj: DAVObject) => {
          const uid = extractUid(obj.data ?? "", "vcf") ?? "";
          const result: DavObject = { uid, data: obj.data ?? "", sourceUrl: obj.url };
          return obj.etag === undefined ? result : { ...result, etag: obj.etag };
        })
        .filter((obj) => obj.uid.length > 0);
    },
  };
};

export type { DAVResponse };
