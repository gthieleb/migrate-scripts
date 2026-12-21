import { describe, expect, it } from "vitest";
import { sanitizeFileBase, uniqueFileName } from "../../src/services/export/fileName.js";

describe("sanitizeFileBase", () => {
  it("transliterates umlauts and replaces brackets", () => {
    expect(sanitizeFileBase("Persönlich (privat)")).toBe("Persoenlich-privat");
  });

  it("replaces umlauts inside words", () => {
    expect(sanitizeFileBase("Kontakte Müller & Söhne")).toBe("Kontakte-Mueller-Soehne");
  });

  it("turns spaces into single dashes", () => {
    expect(sanitizeFileBase("Mein   Kalender")).toBe("Mein-Kalender");
  });

  it("keeps letters, digits, underscore and hyphen", () => {
    expect(sanitizeFileBase("Team_2025-10")).toBe("Team_2025-10");
  });

  it("drops leading and trailing dashes", () => {
    expect(sanitizeFileBase("  --Kontakte--  ")).toBe("Kontakte");
  });

  it("falls back when nothing usable is left", () => {
    expect(sanitizeFileBase("")).toBe("kollektion");
    expect(sanitizeFileBase(" ... ")).toBe("kollektion");
  });
});

describe("uniqueFileName", () => {
  const taken = (names: readonly string[]): ReadonlySet<string> =>
    new Set(names.map((name) => name.toLowerCase()));

  it("uses the plain name when it is free", () => {
    expect(uniqueFileName({ base: "Kontakte", extension: "vcf", taken: taken([]) })).toBe(
      "Kontakte.vcf",
    );
  });

  it("appends a counter on a collision", () => {
    expect(
      uniqueFileName({ base: "Kontakte", extension: "vcf", taken: taken(["kontakte.vcf"]) }),
    ).toBe("Kontakte-2.vcf");
  });

  it("counts up past several taken names", () => {
    expect(
      uniqueFileName({
        base: "Kontakte",
        extension: "vcf",
        taken: taken(["kontakte.vcf", "Kontakte-2.vcf"]),
      }),
    ).toBe("Kontakte-3.vcf");
  });

  it("does not mix the extensions", () => {
    expect(uniqueFileName({ base: "Arbeit", extension: "ics", taken: taken(["Arbeit.vcf"]) })).toBe(
      "Arbeit.ics",
    );
  });
});
