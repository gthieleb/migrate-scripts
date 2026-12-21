import ICAL from "ical.js";

/**
 * Fixed text used when neither the reminder nor its event carries any text.
 * Open-Xchange rejects a display reminder without a description, so leaving the
 * property out is not an option.
 */
export const fallbackReminderText = "Erinnerung";

/** Result of repairing the reminders of one calendar object. */
export interface ReminderFixResult {
  /**
   * Serialised object. Identical to the input when nothing had to be added,
   * so untouched objects are transferred byte for byte.
   */
  readonly data: string;
  /** Number of display reminders that received a `DESCRIPTION`. */
  readonly completed: number;
}

/**
 * A display reminder is the only kind that needs a text: `ACTION:DISPLAY`
 * renders a message on screen, while `AUDIO` and `EMAIL` carry their own
 * payload. The check ignores case and surrounding blanks.
 */
const isDisplayAlarm = (alarm: ICAL.Component): boolean => {
  const action = alarm.getFirstPropertyValue("action");
  return typeof action === "string" && action.trim().toUpperCase() === "DISPLAY";
};

/**
 * Text for a repaired reminder: the `SUMMARY` of its event, otherwise the
 * fixed fallback. An empty summary counts as missing.
 */
const reminderText = (owner: ICAL.Component): string => {
  const summary = owner.getFirstPropertyValue("summary");
  if (typeof summary === "string" && summary.trim().length > 0) return summary;
  return fallbackReminderText;
};

/**
 * Components that can hold reminders: the events themselves when the object is
 * a bare `VEVENT`, otherwise every entry of the wrapping `VCALENDAR`.
 */
const reminderOwners = (component: ICAL.Component): ICAL.Component[] =>
  component.name === "vcalendar" ? component.getAllSubcomponents() : [component];

/**
 * Adds the missing `DESCRIPTION` to every `ACTION:DISPLAY` reminder.
 *
 * mailbox.org (Open-Xchange) answers HTTP 400 with “The supplied reminder is
 * invalid. Please correct the reminder and try again.” whenever a display
 * reminder has no text, independent of its trigger. The repair therefore runs
 * before a calendar object is written:
 *
 * - every `ACTION:DISPLAY` reminder without `DESCRIPTION` gets the `SUMMARY`
 *   of its event as text, or {@link fallbackReminderText} when that is missing;
 * - reminders that already carry a `DESCRIPTION` stay untouched;
 * - `AUDIO` and `EMAIL` reminders and all other properties stay untouched.
 *
 * The object is parsed and written with `ical.js`, so the value is escaped
 * (`\,` `\;` `\n`), long lines are folded at 75 octets and the CRLF line
 * endings of RFC 5545 are used. Property order, parameters, time zones and
 * `DTSTART`/`DTEND` survive the round trip. Input that cannot be parsed is
 * returned unchanged with a count of zero: a repair must never make a write
 * worse than it already is.
 */
export const completeReminderDescriptions = (data: string): ReminderFixResult => {
  let calendar: ICAL.Component;
  try {
    calendar = new ICAL.Component(ICAL.parse(data) as unknown[]);
  } catch {
    return { data, completed: 0 };
  }

  let completed = 0;
  for (const owner of reminderOwners(calendar)) {
    for (const alarm of owner.getAllSubcomponents("valarm")) {
      if (!isDisplayAlarm(alarm)) continue;
      if (alarm.hasProperty("description")) continue;
      alarm.updatePropertyWithValue("description", reminderText(owner));
      completed += 1;
    }
  }

  if (completed === 0) return { data, completed };
  // ical.js ends every property and subcomponent line with CRLF but leaves out
  // the final one after END:VCALENDAR, which RFC 5545 expects.
  return { data: `${calendar.toString()}\r\n`, completed };
};
