import ICAL from "ical.js";
import { describe, expect, it } from "vitest";
import { ExportError } from "../../src/services/export/errors.js";
import { formatSinceDate, isKeptEvent, parseSinceDate } from "../../src/services/export/since.js";
import { MigrationConfigError } from "../../src/services/migration/env.js";
import { berlinTimezone, newYorkTimezone, parseEvent } from "./fixtures.js";

const since = parseSinceDate("2025-10-01");

describe("parseSinceDate", () => {
  it("parses a valid date", () => {
    expect(parseSinceDate("2025-10-01")).toEqual({ year: 2025, month: 10, day: 1 });
    expect(parseSinceDate(" 2024-02-29 ")).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it("rejects another format", () => {
    for (const raw of ["01.10.2025", "2025-1-1", "20251001", "", "2025-10-01T00:00:00"]) {
      expect(() => parseSinceDate(raw)).toThrow(MigrationConfigError);
    }
  });

  it("rejects dates that do not exist", () => {
    for (const raw of ["2025-02-30", "2025-13-01", "2025-00-10", "2025-04-31"]) {
      expect(() => parseSinceDate(raw)).toThrow(/dieses Datum gibt es nicht/);
    }
  });

  it("names the expected format in the error", () => {
    expect(() => parseSinceDate("Oktober")).toThrow(/YYYY-MM-DD/);
  });
});

describe("formatSinceDate", () => {
  it("pads month and day", () => {
    expect(formatSinceDate({ year: 2025, month: 3, day: 7 })).toBe("2025-03-07");
    expect(formatSinceDate(since)).toBe("2025-10-01");
  });
});

describe("isKeptEvent", () => {
  it("keeps an event that starts after the cut", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: ["UID:a", "DTSTART;TZID=Europe/Berlin:20251002T090000"],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("drops an event that starts before the cut", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: ["UID:b", "DTSTART;TZID=Europe/Berlin:20250930T090000"],
    });
    expect(isKeptEvent(event, since)).toBe(false);
  });

  it("keeps an event that starts on the cut day itself", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: ["UID:c", "DTSTART;TZID=Europe/Berlin:20251001T000000"],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("keeps a recurring event from the past without UNTIL", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: ["UID:d", "DTSTART;TZID=Europe/Berlin:20240110T100000", "RRULE:FREQ=WEEKLY"],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("keeps a recurring event with RDATE in the past", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:e",
        "DTSTART;TZID=Europe/Berlin:20240110T100000",
        "RDATE;TZID=Europe/Berlin:20250110T100000,20260110T100000",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("drops a recurring event whose UNTIL is before the cut", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:f",
        "DTSTART;TZID=Europe/Berlin:20240110T100000",
        "RRULE:FREQ=WEEKLY;UNTIL=20250110T100000Z",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(false);
  });

  it("keeps a recurring event whose UNTIL is on the cut day", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:g",
        "DTSTART;TZID=Europe/Berlin:20240110T100000",
        "RRULE:FREQ=WEEKLY;UNTIL=20251001T100000Z",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("drops a single occurrence before the cut", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:h",
        "DTSTART;TZID=Europe/Berlin:20251015T100000",
        "RECURRENCE-ID;TZID=Europe/Berlin:20250915T100000",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(false);
  });

  it("keeps a single occurrence on or after the cut", () => {
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:i",
        "DTSTART;TZID=Europe/Berlin:20251015T100000",
        "RECURRENCE-ID;TZID=Europe/Berlin:20251015T100000",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("keeps a moved occurrence whose original slot is after the cut", () => {
    // DTSTART lies before the cut, but the occurrence itself was rescheduled
    // to 2025-10-15 — the RECURRENCE-ID decides.
    const event = parseEvent({
      timezone: berlinTimezone,
      lines: [
        "UID:i2",
        "DTSTART;TZID=Europe/Berlin:20250920T100000",
        "RECURRENCE-ID;TZID=Europe/Berlin:20251015T100000",
      ],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("keeps an all-day event on the cut day", () => {
    const event = parseEvent({
      lines: ["UID:j", "DTSTART;VALUE=DATE:20251001"],
    });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("drops an all-day event the day before", () => {
    const event = parseEvent({
      lines: ["UID:k", "DTSTART;VALUE=DATE:20250930"],
    });
    expect(isKeptEvent(event, since)).toBe(false);
  });

  it("compares in the event timezone, not in UTC", () => {
    // 2025-09-30 23:30 in New York is already 2025-10-01 03:30 UTC; the
    // wall clock date in the event's zone is what counts, so it is dropped.
    const event = parseEvent({
      timezone: newYorkTimezone,
      lines: ["UID:l", "DTSTART;TZID=America/New_York:20250930T233000"],
    });
    const start = event.getFirstPropertyValue("dtstart");
    expect(start).toBeInstanceOf(ICAL.Time);
    expect((start as ICAL.Time).toJSDate().toISOString()).toBe("2025-10-01T03:30:00.000Z");
    expect(isKeptEvent(event, since)).toBe(false);
  });

  it("keeps a floating event on the cut day", () => {
    const event = parseEvent({ lines: ["UID:m", "DTSTART:20251001T080000"] });
    expect(isKeptEvent(event, since)).toBe(true);
  });

  it("fails on an event without DTSTART instead of dropping it silently", () => {
    const event = parseEvent({ lines: ["UID:n", "SUMMARY:ohne Start"] });
    expect(() => isKeptEvent(event, since)).toThrow(ExportError);
    expect(() => isKeptEvent(event, since)).toThrow(/ohne DTSTART/);
  });
});
