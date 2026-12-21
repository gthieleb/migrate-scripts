import ICAL from "ical.js";
import { isKeptEvent, type SinceDate } from "../export/since.js";
import type { DavObject } from "./types.js";

/** Result of applying `--since` to the calendar objects of one collection. */
export interface SinceFilterResult {
  readonly kept: readonly DavObject[];
  /** Objects dropped because every VEVENT inside them lies before the cut. */
  readonly skipped: number;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Decides for one source object whether it is transferred. The `--since` rule
 * lives in `isKeptEvent` (shared with the export); this function only unpacks
 * the VEVENTs of the object and asks that rule.
 *
 * Fail-safe: an object that cannot be parsed, or that has no judgeable event
 * (no VEVENT, missing DTSTART), is kept. `--since` must never silently drop
 * data it does not understand.
 */
const keepsObject = (
  object: DavObject,
  since: SinceDate,
  log: (message: string) => void,
): boolean => {
  let calendar: ICAL.Component;
  try {
    calendar = new ICAL.Component(ICAL.parse(object.data) as unknown[]);
  } catch (error) {
    log(
      `Hinweis: ${object.sourceUrl} ist kein gültiges iCalendar (${errorText(error)}) — wird ohne Zeitfilter übertragen`,
    );
    return true;
  }

  const events = calendar.getAllSubcomponents("vevent");
  if (events.length === 0) return true;

  for (const event of events) {
    try {
      if (isKeptEvent(event, since)) return true;
    } catch (error) {
      log(
        `Hinweis: ${object.sourceUrl} lässt sich nicht nach dem Stichtag beurteilen (${errorText(error)}) — wird ohne Zeitfilter übertragen`,
      );
      return true;
    }
  }
  return false;
};

/**
 * Applies `--since` to loaded calendar objects before anything is written.
 * Only calendars call this; address book objects stay complete.
 */
export const filterCalendarObjectsBySince = (args: {
  readonly objects: readonly DavObject[];
  readonly since: SinceDate;
  readonly log?: (message: string) => void;
}): SinceFilterResult => {
  const log = args.log ?? (() => undefined);
  const kept: DavObject[] = [];
  let skipped = 0;
  for (const object of args.objects) {
    if (keepsObject(object, args.since, log)) {
      kept.push(object);
      continue;
    }
    skipped += 1;
  }
  return { kept, skipped };
};
