/**
 * Raised when an export cannot produce a usable file: a source object that is
 * not valid iCalendar/vCard, a missing timezone block, or a written file that
 * fails the round trip check. The CLI turns this into a German error message
 * and a non-zero exit code.
 */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}
