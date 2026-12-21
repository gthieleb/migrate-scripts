import ICAL from "ical.js";
import type { DavObject } from "../../src/services/migration/types.js";

/** Realistic Europe/Berlin block, as Nextcloud puts it into every object. */
export const berlinTimezone = [
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
].join("\r\n");

/** Zone west of UTC, to prove the filter compares wall clock, not UTC. */
export const newYorkTimezone = [
  "BEGIN:VTIMEZONE",
  "TZID:America/New_York",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "TZNAME:EDT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "TZNAME:EST",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
].join("\r\n");

/** One VEVENT from its content lines. */
export const eventComponent = (lines: readonly string[]): string =>
  ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");

/** A complete VCALENDAR with the given components (timezones, events). */
export const calendarObjectData = (components: readonly string[]): string =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nextcloud//NONSGML Calendar//DE",
    ...components,
    "END:VCALENDAR",
  ].join("\r\n");

/** A source object as the CalDAV client hands it over. */
export const davObject = (uid: string, data: string, file = `${uid}.ics`): DavObject => ({
  uid,
  data,
  sourceUrl: `https://cloud.example.com/remote.php/dav/calendars/alice/p/${file}`,
});

/** Calendar object with the Berlin timezone and one event. */
export const eventObject = (uid: string, lines: readonly string[]): DavObject =>
  davObject(uid, calendarObjectData([berlinTimezone, eventComponent(lines)]));

/** Parses a calendar text and returns its VEVENTs. */
export const eventsOf = (text: string): ICAL.Component[] =>
  new ICAL.Component(ICAL.parse(text) as unknown[]).getAllSubcomponents("vevent");

/** Parses a single VEVENT component for filter tests. */
export const parseEvent = (args: {
  readonly lines: readonly string[];
  readonly timezone?: string;
}): ICAL.Component => {
  const data = calendarObjectData([
    ...(args.timezone ? [args.timezone] : []),
    eventComponent(args.lines),
  ]);
  const component = new ICAL.Component(ICAL.parse(data) as unknown[]);
  const event = component.getFirstSubcomponent("vevent");
  if (!event) throw new Error("fixture has no vevent");
  return event;
};
