/** File extensions the export writes. */
export type ExportExtension = "ics" | "vcf";

/** Fallback base name when a collection name has no usable characters left. */
export const fallbackFileBase = "kollektion";

const umlauts: Readonly<Record<string, string>> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "Ae",
  Ö: "Oe",
  Ü: "Ue",
  ß: "ss",
};

/**
 * Turns a collection name into a safe file base name.
 *
 * Letters, digits, `-` and `_` survive; umlauts are transliterated; every other
 * run of characters (spaces, brackets, slashes, punctuation) becomes a single
 * `-`. Leading and trailing dashes are dropped. A name without usable
 * characters falls back to `kollektion`.
 */
export const sanitizeFileBase = (name: string): string => {
  const transliterated = name
    .trim()
    .replace(/[äöüÄÖÜß]/g, (character) => umlauts[character] ?? character);
  const safe = transliterated
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
  return safe.length > 0 ? safe : fallbackFileBase;
};

/**
 * Picks a file name that is not taken yet. Collisions are resolved with a
 * counter (`Arbeit.ics`, `Arbeit-2.ics`, `Arbeit-3.ics`). Comparison is
 * case-insensitive, because the target file system may be.
 */
export const uniqueFileName = (args: {
  readonly base: string;
  readonly extension: ExportExtension;
  readonly taken: ReadonlySet<string>;
}): string => {
  let candidate = `${args.base}.${args.extension}`;
  let counter = 2;
  while (args.taken.has(candidate.toLowerCase())) {
    candidate = `${args.base}-${counter}.${args.extension}`;
    counter += 1;
  }
  return candidate;
};
