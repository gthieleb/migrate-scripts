import ICAL from "ical.js";
import { MigrationConfigError } from "../migration/env.js";
import { ExportError } from "./errors.js";

/** Calendar date of the `--since` cut. Month and day are 1-based. */
export interface SinceDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/**
 * Parses `--since <YYYY-MM-DD>`. Rejects other formats and impossible dates
 * (e.g. 2025-02-30), so a typo fails before any network access.
 */
export const parseSinceDate = (raw: string): SinceDate => {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new MigrationConfigError(
      `Ungültiger Wert für --since: "${raw}" — erwartet wird ein Datum als YYYY-MM-DD, z.B. 2025-10-01`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Date.UTC normalises 2025-02-30 to 2025-03-02; comparing the parts back
  // catches such impossible dates without a calendar dependency.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new MigrationConfigError(
      `Ungültiger Wert für --since: "${raw}" — dieses Datum gibt es nicht (Format YYYY-MM-DD)`,
    );
  }
  return { year, month, day };
};

/** Formats a `SinceDate` back to `YYYY-MM-DD` for logs and reports. */
export const formatSinceDate = (since: SinceDate): string =>
  `${String(since.year).padStart(4, "0")}-${String(since.month).padStart(2, "0")}-${String(
    since.day,
  ).padStart(2, "0")}`;

/**
 * Comparable number of a calendar date. ical.js `Time` keeps the wall clock of
 * the value together with its zone, so `year/month/day` are the date as written
 * in the file: for UTC values that is UTC, for `TZID` values the date in that
 * zone. Exactly what `--since` needs: no conversion through the machine zone.
 */
export const dateKeyOfTime = (time: ICAL.Time): number =>
  time.year * 10_000 + time.month * 100 + time.day;

const dateKeyOf = (since: SinceDate): number => since.year * 10_000 + since.month * 100 + since.day;

const timeOf = (event: ICAL.Component, property: "dtstart" | "recurrence-id"): ICAL.Time | null => {
  const value = event.getFirstPropertyValue(property);
  return value instanceof ICAL.Time ? value : null;
};

/**
 * Decides whether a VEVENT survives `--since`. Kept when any of these holds:
 * - `DTSTART` is on/after the cut,
 * - the event repeats (`RRULE`/`RDATE`) without `UNTIL`, or with `UNTIL` on/after the cut,
 * - the event is a single occurrence (`RECURRENCE-ID`) on/after the cut.
 * Everything else is dropped.
 *
 * A single occurrence (a VEVENT with `RECURRENCE-ID`) is judged by that
 * property, not by `DTSTART`: `RECURRENCE-ID` names the occurrence, `DTSTART`
 * is only its shifted time. So an occurrence moved into the future still drops
 * when the occurrence itself lies before the cut, and vice versa.
 */
export const isKeptEvent = (event: ICAL.Component, since: SinceDate): boolean => {
  const cut = dateKeyOf(since);
  const starts = timeOf(event, "dtstart");
  if (!starts) {
    const uid = event.getFirstPropertyValue("uid");
    throw new ExportError(
      `Termin ohne DTSTART${typeof uid === "string" ? ` (UID "${uid}")` : ""} — nicht exportierbar`,
    );
  }

  const recurrenceId = timeOf(event, "recurrence-id");
  if (recurrenceId) return dateKeyOfTime(recurrenceId) >= cut;

  if (dateKeyOfTime(starts) >= cut) return true;

  const rruleProperty = event.getFirstProperty("rrule");
  const repeats = rruleProperty !== null || event.getAllProperties("rdate").length > 0;
  if (!repeats) return false;

  const until = rruleProperty?.getFirstValue();
  if (!(until instanceof ICAL.Recur) || !until.until) return true;
  return dateKeyOfTime(until.until) >= cut;
};
