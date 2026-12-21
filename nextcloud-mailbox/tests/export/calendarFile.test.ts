import ICAL from "ical.js";
import { describe, expect, it } from "vitest";
import {
  buildCalendarFile,
  exportProdid,
  verifyCalendarText,
} from "../../src/services/export/calendarFile.js";
import { ExportError } from "../../src/services/export/errors.js";
import { parseSinceDate } from "../../src/services/export/since.js";
import {
  berlinTimezone,
  calendarObjectData,
  davObject,
  eventComponent,
  eventObject,
  eventsOf,
} from "./fixtures.js";

const newerEvent = eventObject("e1@nc", [
  "UID:e1@nc",
  "DTSTART;TZID=Europe/Berlin:20251002T090000",
  "SUMMARY:Zweiter",
]);

const olderEvent = eventObject("e2@nc", [
  "UID:e2@nc",
  "DTSTART;TZID=Europe/Berlin:20250930T090000",
  "SUMMARY:Erster",
]);

const twoEvents = [newerEvent, olderEvent];

describe("buildCalendarFile", () => {
  it("merges two source objects into one readable calendar", () => {
    const result = buildCalendarFile({ objects: twoEvents });

    expect(result.read).toBe(2);
    expect(result.kept).toBe(2);
    expect(result.timezones).toEqual(["Europe/Berlin"]);

    const events = eventsOf(result.text);
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.getFirstPropertyValue("uid"))).toEqual(["e1@nc", "e2@nc"]);

    const calendar = new ICAL.Component(ICAL.parse(result.text) as unknown[]);
    expect(result.text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(calendar.getFirstPropertyValue("version")).toBe("2.0");
    expect(calendar.getFirstPropertyValue("calscale")).toBe("GREGORIAN");
    expect(calendar.getFirstPropertyValue("prodid")).toBe(exportProdid);
    expect(calendar.getAllSubcomponents("vtimezone")).toHaveLength(1);
    expect(result.text.endsWith("\r\n")).toBe(true);
  });

  it("includes the timezone block only once for two objects", () => {
    const result = buildCalendarFile({ objects: [newerEvent, newerEvent] });
    const calendar = new ICAL.Component(ICAL.parse(result.text) as unknown[]);
    expect(calendar.getAllSubcomponents("vtimezone")).toHaveLength(1);
    expect(calendar.getAllSubcomponents("vevent")).toHaveLength(2);
  });

  it("applies the since filter and reports read and kept", () => {
    const result = buildCalendarFile({ objects: twoEvents, since: parseSinceDate("2025-10-01") });

    expect(result.read).toBe(2);
    expect(result.kept).toBe(1);
    expect(eventsOf(result.text)).toHaveLength(1);
    expect(eventsOf(result.text)[0]?.getFirstPropertyValue("uid")).toBe("e1@nc");
  });

  it("counts several events inside one source object", () => {
    const object = davObject(
      "multi@nc",
      calendarObjectData([
        berlinTimezone,
        eventComponent(["UID:multi@nc", "DTSTART;TZID=Europe/Berlin:20251002T090000"]),
        eventComponent([
          "UID:multi@nc",
          "RECURRENCE-ID;TZID=Europe/Berlin:20251009T090000",
          "DTSTART;TZID=Europe/Berlin:20251009T110000",
        ]),
      ]),
    );

    const result = buildCalendarFile({ objects: [object] });
    expect(result.read).toBe(2);
    expect(result.kept).toBe(2);
    expect(eventsOf(result.text)).toHaveLength(2);
  });

  it("rejects a source object that is not iCalendar", () => {
    const broken = davObject("kaputt@nc", "kaputt", "kaputt.ics");
    expect(() => buildCalendarFile({ objects: [broken] })).toThrow(ExportError);
    expect(() => buildCalendarFile({ objects: [broken] })).toThrow(/kaputt\.ics/);
  });

  it("fails when a referenced timezone block is missing", () => {
    const withoutTimezone = davObject(
      "tz@nc",
      calendarObjectData([
        eventComponent(["UID:tz@nc", "DTSTART;TZID=Europe/Berlin:20251002T090000"]),
      ]),
    );
    expect(() => buildCalendarFile({ objects: [withoutTimezone] })).toThrow(ExportError);
    expect(() => buildCalendarFile({ objects: [withoutTimezone] })).toThrow(/Europe\/Berlin/);
  });
});

describe("verifyCalendarText", () => {
  it("accepts a file that was built correctly", () => {
    const result = buildCalendarFile({ objects: twoEvents });
    expect(verifyCalendarText(result.text, 2)).toBe(2);
  });

  it("rejects text that is not iCalendar", () => {
    expect(() => verifyCalendarText("kaputt", 0)).toThrow(ExportError);
    expect(() => verifyCalendarText("kaputt", 0)).toThrow(/nicht als iCalendar einlesen/);
  });

  it("rejects a wrong event count", () => {
    const result = buildCalendarFile({ objects: twoEvents });
    expect(() => verifyCalendarText(result.text, 3)).toThrow(/enthält 2 Termine, erwartet waren 3/);
  });

  it("rejects a file whose timezone block is missing", () => {
    const result = buildCalendarFile({ objects: [newerEvent] });
    const withoutTimezone = result.text.replace(`${berlinTimezone}\r\n`, "");
    expect(() => verifyCalendarText(withoutTimezone, 1)).toThrow(/VTIMEZONE/);
  });
});
