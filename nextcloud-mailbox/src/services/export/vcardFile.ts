import type { DavObject } from "../migration/types.js";
import { ExportError } from "./errors.js";

export interface VcardFileResult {
  readonly text: string;
  /** Number of complete vCard blocks read from all source objects. */
  readonly read: number;
  /** Number of vCard blocks written (no filter on address books). */
  readonly kept: number;
}

export interface VcardScan {
  readonly blocks: number;
  /** Set when a line breaks the BEGIN/END pairing; names the line number. */
  readonly error?: string;
}

/**
 * Counts vCard blocks and checks that every line sits inside a BEGIN:VCARD /
 * END:VCARD pair. Blank lines are allowed only between blocks. Used both for
 * the source data and for the round trip check of the written file.
 */
export const scanVcardBlocks = (text: string): VcardScan => {
  const lines = text.split(/\r\n|\n|\r/);
  let inside = false;
  let blocks = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? "").trim();
    if (line.length === 0) {
      if (inside) {
        return { blocks, error: `Zeile ${index + 1}: Leerzeile innerhalb eines vCard-Blocks` };
      }
      continue;
    }
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VCARD") {
      if (inside) {
        return { blocks, error: `Zeile ${index + 1}: BEGIN:VCARD innerhalb eines Blocks` };
      }
      inside = true;
      blocks += 1;
      continue;
    }
    if (upper === "END:VCARD") {
      if (!inside) {
        return { blocks, error: `Zeile ${index + 1}: END:VCARD ohne BEGIN:VCARD` };
      }
      inside = false;
      continue;
    }
    if (!inside) {
      return { blocks, error: `Zeile ${index + 1}: Zeile außerhalb eines vCard-Blocks` };
    }
  }
  if (inside) return { blocks, error: "Block ohne END:VCARD am Dateiende" };
  return { blocks };
};

/**
 * Builds one vCard file from the source objects of an address book. The
 * multi-contact vCard format is a plain concatenation of complete
 * `BEGIN:VCARD`…`END:VCARD` blocks, so the source texts are kept unchanged and
 * only joined by exactly one empty line (`CRLF CRLF`, the vCard line ending).
 */
export const buildVcardFile = (args: {
  readonly objects: readonly DavObject[];
}): VcardFileResult => {
  const blocks: string[] = [];
  let read = 0;
  for (const object of args.objects) {
    const scan = scanVcardBlocks(object.data);
    if (scan.error) {
      throw new ExportError(`Quellobjekt ${object.sourceUrl}: ${scan.error}`);
    }
    // Count blocks, not objects: a source object normally holds exactly one
    // vCard, but the reported number must match the blocks in the file.
    read += scan.blocks;
    const trimmed = object.data.trim();
    if (trimmed.length > 0) blocks.push(trimmed);
  }
  const text = blocks.length > 0 ? `${blocks.join("\r\n\r\n")}\r\n` : "";
  return { text, read, kept: read };
};

/**
 * Round trip check for a written vCard file: pairing and block count.
 * Returns the counted number of blocks.
 */
export const verifyVcardText = (text: string, expectedBlocks: number): number => {
  const scan = scanVcardBlocks(text);
  if (scan.error) {
    throw new ExportError(`Die erzeugte Kontaktdatei ist kein gültiges vCard: ${scan.error}`);
  }
  if (scan.blocks !== expectedBlocks) {
    throw new ExportError(
      `Die erzeugte Kontaktdatei enthält ${scan.blocks} Kontakte, erwartet waren ${expectedBlocks}`,
    );
  }
  return scan.blocks;
};
