import ICAL from "ical.js";
import { describe, expect, it } from "vitest";
import {
  completeReminderDescriptions,
  fallbackReminderText,
} from "../../src/services/migration/reminderFix.js";

/** Builds the raw iCalendar text of one object, as Nextcloud returns it. */
const calendarText = (body: readonly string[]): string =>
  `${[
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nextcloud//NONSGML//DE",
    ...body,
    "END:VCALENDAR",
  ].join("\r\n")}\r\n`;

const parseCalendar = (data: string): ICAL.Component =>
  new ICAL.Component(ICAL.parse(data) as unknown[]);

const alarmsOf = (data: string): ICAL.Component[] => {
  const alarms: ICAL.Component[] = [];
  const calendar = parseCalendar(data);
  for (const event of calendar.getAllSubcomponents("vevent")) {
    alarms.push(...event.getAllSubcomponents("valarm"));
  }
  return alarms;
};

const descriptionOf = (alarm: ICAL.Component): unknown =>
  alarm.getFirstPropertyValue("description");

/** Event whose only reminder is a display reminder without text. */
const silentAlarmEvent = calendarText([
  "BEGIN:VEVENT",
  "UID:silent@nc",
  "DTSTART:20250115T100000Z",
  "DTEND:20250115T110000Z",
  "SUMMARY:Zahnarzt",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-PT15M",
  "END:VALARM",
  "END:VEVENT",
]);

describe("completeReminderDescriptions", () => {
  it("adds the event summary as the missing reminder text", () => {
    const result = completeReminderDescriptions(silentAlarmEvent);

    expect(result.completed).toBe(1);
    expect(result.data).toContain("DESCRIPTION:Zahnarzt");

    const alarms = alarmsOf(result.data);
    expect(alarms).toHaveLength(1);
    const alarm = alarms[0] as ICAL.Component;
    expect(alarm.getFirstPropertyValue("action")).toBe("DISPLAY");
    const trigger = alarm.getFirstPropertyValue("trigger") as ICAL.Duration;
    expect(trigger.toString()).toBe("-PT15M");
    expect(descriptionOf(alarm)).toBe("Zahnarzt");
  });

  it("leaves a reminder that already has a text byte for byte", () => {
    const withText = calendarText([
      "BEGIN:VEVENT",
      "UID:text@nc",
      "DTSTART:20250115T100000Z",
      "SUMMARY:Zahnarzt",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Bitte pünktlich sein",
      "TRIGGER:-PT15M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(withText);

    expect(result.completed).toBe(0);
    expect(result.data).toBe(withText);
  });

  it("uses the fixed fallback text when the event has no summary", () => {
    const withoutSummary = calendarText([
      "BEGIN:VEVENT",
      "UID:nosummary@nc",
      "DTSTART:20250115T100000Z",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:PT0S",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(withoutSummary);

    expect(result.completed).toBe(1);
    expect(result.data).toContain(`DESCRIPTION:${fallbackReminderText}`);
    expect(descriptionOf(alarmsOf(result.data)[0] as ICAL.Component)).toBe("Erinnerung");
  });

  it("repairs only the reminder of two that lacks a text", () => {
    const mixed = calendarText([
      "BEGIN:VEVENT",
      "UID:mixed@nc",
      "DTSTART:20250115T100000Z",
      "SUMMARY:Termin",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Vorhanden",
      "TRIGGER:-PT30M",
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT5M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(mixed);

    expect(result.completed).toBe(1);
    const descriptions = alarmsOf(result.data).map((alarm) => descriptionOf(alarm));
    expect(descriptions).toEqual(["Vorhanden", "Termin"]);
    expect(result.data.match(/DESCRIPTION:/g)).toHaveLength(2);
  });

  it("leaves an audio reminder without text untouched", () => {
    const audio = calendarText([
      "BEGIN:VEVENT",
      "UID:audio@nc",
      "DTSTART:20250115T100000Z",
      "SUMMARY:Mit Ton",
      "BEGIN:VALARM",
      "ACTION:AUDIO",
      "TRIGGER:-PT15M",
      "ATTACH;FMTTYPE=audio/basic:https://example.com/alarm.aud",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(audio);

    expect(result.completed).toBe(0);
    expect(result.data).toBe(audio);
  });

  it("repairs a lowercase action as well", () => {
    const lowercase = calendarText([
      "BEGIN:VEVENT",
      "UID:lower@nc",
      "DTSTART:20250115T100000Z",
      "SUMMARY:Klein geschrieben",
      "BEGIN:VALARM",
      "ACTION:display",
      "TRIGGER:-PT15M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(lowercase);

    expect(result.completed).toBe(1);
    expect(descriptionOf(alarmsOf(result.data)[0] as ICAL.Component)).toBe("Klein geschrieben");
  });

  it("escapes comma, semicolon, newline and umlauts in the text", () => {
    const special = calendarText([
      "BEGIN:VEVENT",
      "UID:special@nc",
      "DTSTART:20250115T100000Z",
      "SUMMARY:Kommen\\, bitte\\; Kaffee\\nund Kuchen für Ünal",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT15M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(special);

    expect(result.completed).toBe(1);
    expect(result.data).toContain("DESCRIPTION:Kommen\\, bitte\\; Kaffee\\nund Kuchen für Ünal");

    // The written object must still be valid iCalendar and read back to the
    // same text, not to the escaped source.
    const alarm = alarmsOf(result.data)[0] as ICAL.Component;
    expect(descriptionOf(alarm)).toBe("Kommen, bitte; Kaffee\nund Kuchen für Ünal");
  });

  it("folds a long reminder text at 75 octets and keeps it readable", () => {
    const longSummary = "Ein sehr langer Terminname mit vielen Wörtern für die Erinnerung";
    const long = calendarText([
      "BEGIN:VEVENT",
      "UID:long@nc",
      "DTSTART:20250115T100000Z",
      `SUMMARY:${longSummary}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT15M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(long);
    const lines = result.data.split("\r\n").filter((line) => line.length > 0);

    expect(result.completed).toBe(1);
    expect(result.data).toContain("DESCRIPTION:Ein sehr langer Terminname mit");
    for (const line of lines) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(descriptionOf(alarmsOf(result.data)[0] as ICAL.Component)).toBe(longSummary);
  });

  it("keeps time zone, DTSTART, DTEND and the trigger untouched", () => {
    const withZone = calendarText([
      "BEGIN:VTIMEZONE",
      "TZID:Europe/Berlin",
      "BEGIN:STANDARD",
      "DTSTART:19701025T030000",
      "TZOFFSETFROM:+0200",
      "TZOFFSETTO:+0100",
      "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10",
      "END:STANDARD",
      "BEGIN:DAYLIGHT",
      "DTSTART:19700329T020000",
      "TZOFFSETFROM:+0100",
      "TZOFFSETTO:+0200",
      "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3",
      "END:DAYLIGHT",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:zone@nc",
      "DTSTART;TZID=Europe/Berlin:20250115T100000",
      "DTEND;TZID=Europe/Berlin:20250115T110000",
      "SUMMARY:Mit Zeitzone",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER;RELATED=END:-PT30M",
      "END:VALARM",
      "END:VEVENT",
    ]);

    const result = completeReminderDescriptions(withZone);
    const lines = result.data.split("\r\n");

    expect(result.completed).toBe(1);
    expect(lines).toContain("DTSTART;TZID=Europe/Berlin:20250115T100000");
    expect(lines).toContain("DTEND;TZID=Europe/Berlin:20250115T110000");
    expect(lines).toContain("TRIGGER;RELATED=END:-PT30M");
    expect(lines).toContain("TZID:Europe/Berlin");

    const calendar = parseCalendar(result.data);
    const event = calendar.getFirstSubcomponent("vevent") as ICAL.Component;
    const start = event.getFirstPropertyValue("dtstart") as ICAL.Time;
    expect(start.toString()).toBe("2025-01-15T10:00:00");
    expect(start.zone.tzid).toBe("Europe/Berlin");
  });

  it("returns unparseable input unchanged instead of guessing", () => {
    const broken = "kein iCalendar";

    const result = completeReminderDescriptions(broken);

    expect(result.completed).toBe(0);
    expect(result.data).toBe(broken);
  });
});
