import { describe, expect, it } from "vitest";
import { ExportError } from "../../src/services/export/errors.js";
import {
  buildVcardFile,
  scanVcardBlocks,
  verifyVcardText,
} from "../../src/services/export/vcardFile.js";
import type { DavObject } from "../../src/services/migration/types.js";

const contact = (uid: string, name: string): DavObject => ({
  uid,
  data: ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, `FN:${name}`, "END:VCARD", ""].join("\r\n"),
  sourceUrl: `https://cloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/${uid}.vcf`,
});

const contacts = [contact("v1@nc", "Anna Beispiel"), contact("v2@nc", "Bert Beispiel")];

describe("scanVcardBlocks", () => {
  it("counts pairwise blocks and tolerates blank lines between them", () => {
    const scan = scanVcardBlocks(
      "BEGIN:VCARD\r\nUID:a\r\nEND:VCARD\r\n\r\nBEGIN:VCARD\r\nEND:VCARD",
    );
    expect(scan.error).toBeUndefined();
    expect(scan.blocks).toBe(2);
  });

  it("reports a line outside a block", () => {
    const scan = scanVcardBlocks("BEGIN:VCARD\r\nEND:VCARD\r\nFN:verirrt");
    expect(scan.blocks).toBe(1);
    expect(scan.error).toMatch(/Zeile 3: Zeile außerhalb/);
  });

  it("reports an unclosed block", () => {
    const scan = scanVcardBlocks("BEGIN:VCARD\r\nUID:a");
    expect(scan.error).toMatch(/ohne END:VCARD/);
  });

  it("reports a nested BEGIN", () => {
    const scan = scanVcardBlocks("BEGIN:VCARD\r\nBEGIN:VCARD\r\nEND:VCARD");
    expect(scan.error).toMatch(/BEGIN:VCARD innerhalb/);
  });

  it("reports a blank line inside a block", () => {
    const scan = scanVcardBlocks("BEGIN:VCARD\r\n\r\nEND:VCARD");
    expect(scan.error).toMatch(/Leerzeile innerhalb/);
  });
});

describe("buildVcardFile", () => {
  it("joins two contacts with exactly one blank line", () => {
    const result = buildVcardFile({ objects: contacts });
    expect(result.read).toBe(2);
    expect(result.kept).toBe(2);
    expect(result.text).toContain("END:VCARD\r\n\r\nBEGIN:VCARD");
    expect(result.text.startsWith("BEGIN:VCARD")).toBe(true);
    expect(result.text.endsWith("END:VCARD\r\n")).toBe(true);
    expect(result.text.match(/BEGIN:VCARD/g)).toHaveLength(2);
    expect(result.text.match(/END:VCARD/g)).toHaveLength(2);
  });

  it("keeps the source text unchanged", () => {
    const result = buildVcardFile({ objects: [contact("v1@nc", "Anna Beispiel")] });
    expect(result.text).toContain("FN:Anna Beispiel");
  });

  it("counts several cards inside one source object", () => {
    const doubled: DavObject = {
      uid: "doppelt@nc",
      data: "BEGIN:VCARD\r\nUID:1@nc\r\nEND:VCARD\r\n\r\nBEGIN:VCARD\r\nUID:2@nc\r\nEND:VCARD\r\n",
      sourceUrl: "https://cloud.example.com/…/doppelt.vcf",
    };
    const result = buildVcardFile({ objects: [doubled] });
    expect(result.read).toBe(2);
    expect(verifyVcardText(result.text, 2)).toBe(2);
  });

  it("writes nothing for an empty address book", () => {
    const result = buildVcardFile({ objects: [] });
    expect(result.text).toBe("");
    expect(result.read).toBe(0);
  });

  it("rejects a malformed source object and names it", () => {
    const broken: DavObject = {
      uid: "kaputt@nc",
      data: "FN:ohne Rahmen",
      sourceUrl: "https://cloud.example.com/…/kaputt.vcf",
    };
    expect(() => buildVcardFile({ objects: [broken] })).toThrow(ExportError);
    expect(() => buildVcardFile({ objects: [broken] })).toThrow(/kaputt\.vcf/);
  });
});

describe("verifyVcardText", () => {
  it("accepts the built file and returns the block count", () => {
    const result = buildVcardFile({ objects: contacts });
    expect(verifyVcardText(result.text, 2)).toBe(2);
  });

  it("rejects text with a stray line", () => {
    expect(() => verifyVcardText("BEGIN:VCARD\nEND:VCARD\n\nverirrt", 1)).toThrow(
      /kein gültiges vCard/,
    );
  });

  it("rejects a wrong block count", () => {
    const result = buildVcardFile({ objects: contacts });
    expect(() => verifyVcardText(result.text, 3)).toThrow(/enthält 2 Kontakte, erwartet waren 3/);
  });
});
