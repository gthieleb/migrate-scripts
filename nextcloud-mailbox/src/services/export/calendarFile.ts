import ICAL from "ical.js";
import type { DavObject } from "../migration/types.js";
import { ExportError } from "./errors.js";
import { isKeptEvent, type SinceDate } from "./since.js";

/** Product id written into every exported calendar file. */
export const exportProdid = "-//migrate-scripts//nextcloud-mailbox export//DE";

export interface CalendarFileResult {
  readonly text: string;
  /** Number of VEVENTs read from all source objects (before the filter). */
  readonly read: number;
  /** Number of VEVENTs that survived the filter and were written. */
  readonly kept: number;
  /** TZIDs whose VTIMEZONE block is part of the file. */
  readonly timezones: readonly string[];
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const parseSourceCalendar = (object: DavObject): ICAL.Component => {
  try {
    return new ICAL.Component(ICAL.parse(object.data) as unknown[]);
  } catch (error) {
    throw new ExportError(
      `Quellobjekt ${object.sourceUrl} ist kein gültiges iCalendar (${errorText(error)})`,
    );
  }
};

/** All `TZID` parameter values of a component, including its subcomponents. */
const collectTzids = (component: ICAL.Component): string[] => {
  const tzids: string[] = [];
  for (const property of component.getAllProperties()) {
    const tzid = property.getParameter("tzid");
    if (typeof tzid === "string" && tzid.length > 0) tzids.push(tzid);
  }
  for (const subcomponent of component.getAllSubcomponents()) {
    tzids.push(...collectTzids(subcomponent));
  }
  return tzids;
};

/**
 * Builds one iCalendar file from the source objects of a collection.
 *
 * Every source object is parsed with ical.js, its VEVENTs are collected and
 * filtered by `--since`; the VTIMEZONE blocks they reference are taken from the
 * source data, deduplicated by TZID. The result is serialised by ical.js with
 * the usual calendar headers, so the file is not text assembled by hand.
 */
export const buildCalendarFile = (args: {
  readonly objects: readonly DavObject[];
  readonly since?: SinceDate;
}): CalendarFileResult => {
  const timezones = new Map<string, ICAL.Component>();
  const keptEvents: ICAL.Component[] = [];
  let read = 0;

  for (const object of args.objects) {
    const source = parseSourceCalendar(object);
    for (const vtimezone of source.getAllSubcomponents("vtimezone")) {
      const tzid = vtimezone.getFirstPropertyValue("tzid");
      if (typeof tzid === "string" && tzid.length > 0 && !timezones.has(tzid)) {
        timezones.set(tzid, vtimezone);
      }
    }
    for (const event of source.getAllSubcomponents("vevent")) {
      read += 1;
      if (args.since && !isKeptEvent(event, args.since)) continue;
      keptEvents.push(event);
    }
  }

  const referenced = new Set<string>();
  for (const event of keptEvents) {
    for (const tzid of collectTzids(event)) referenced.add(tzid);
  }
  const usedTimezones: string[] = [];
  for (const tzid of referenced) {
    const block = timezones.get(tzid);
    if (!block) {
      throw new ExportError(
        `Zeitzone "${tzid}" wird von einem Termin verwendet, fehlt aber als VTIMEZONE-Block in den Quelldaten — Datei würde unvollständig`,
      );
    }
    usedTimezones.push(tzid);
  }

  const calendar = new ICAL.Component(["vcalendar", [], []]);
  // VERSION first: the order most servers emit and importers expect.
  calendar.updatePropertyWithValue("version", "2.0");
  calendar.updatePropertyWithValue("prodid", exportProdid);
  calendar.updatePropertyWithValue("calscale", "GREGORIAN");
  // Properties first, then timezones, then events: ical.js stringify writes
  // properties before subcomponents and keeps the subcomponent order.
  for (const tzid of usedTimezones) {
    const block = timezones.get(tzid);
    if (block) calendar.addSubcomponent(block);
  }
  for (const event of keptEvents) calendar.addSubcomponent(event);

  // ical.js does not terminate the last line; RFC 5545 wants CRLF everywhere.
  return {
    text: `${calendar.toString()}\r\n`,
    read,
    kept: keptEvents.length,
    timezones: usedTimezones,
  };
};

/**
 * Round trip check for a written calendar file: it must parse, be a
 * VCALENDAR, contain exactly the reported number of VEVENTs and carry a
 * VTIMEZONE block for every TZID the events reference. Returns the counted
 * number of VEVENTs.
 */
export const verifyCalendarText = (text: string, expectedEvents: number): number => {
  let calendar: ICAL.Component;
  try {
    calendar = new ICAL.Component(ICAL.parse(text) as unknown[]);
  } catch (error) {
    throw new ExportError(
      `Die erzeugte Kalenderdatei lässt sich nicht als iCalendar einlesen (${errorText(error)})`,
    );
  }
  if (calendar.name !== "vcalendar") {
    throw new ExportError(
      `Die erzeugte Kalenderdatei beginnt nicht mit BEGIN:VCALENDAR (gefunden: "${calendar.name}")`,
    );
  }

  const events = calendar.getAllSubcomponents("vevent");
  if (events.length !== expectedEvents) {
    throw new ExportError(
      `Die erzeugte Kalenderdatei enthält ${events.length} Termine, erwartet waren ${expectedEvents}`,
    );
  }

  const available = new Set(
    calendar
      .getAllSubcomponents("vtimezone")
      .map((block) => block.getFirstPropertyValue("tzid"))
      .filter((tzid): tzid is string => typeof tzid === "string"),
  );
  const missing = new Set<string>();
  for (const event of events) {
    for (const tzid of collectTzids(event)) {
      if (!available.has(tzid)) missing.add(tzid);
    }
  }
  if (missing.size > 0) {
    throw new ExportError(
      `Der erzeugten Kalenderdatei fehlen VTIMEZONE-Blöcke für: ${[...missing].join(", ")}`,
    );
  }
  return events.length;
};
