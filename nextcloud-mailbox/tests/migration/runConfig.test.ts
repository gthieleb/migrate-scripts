import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MigrationConfigError } from "../../src/services/migration/env.js";
import {
  loadRunConfig,
  parseRunConfig,
  resolveRunOptions,
} from "../../src/services/migration/runConfig.js";

describe("parseRunConfig", () => {
  it("accepts an empty object", () => {
    expect(parseRunConfig({}, "config.json")).toEqual({});
  });

  it("accepts skip, map and report together", () => {
    const config = parseRunConfig(
      {
        skip: ["Contact birthdays", "Aufgaben"],
        map: [{ source: "Contacts", target: "Kontakte" }],
        report: "bericht.json",
      },
      "config.json",
    );
    expect(config).toEqual({
      skip: ["Contact birthdays", "Aufgaben"],
      mapping: [{ source: "Contacts", target: "Kontakte" }],
      report: "bericht.json",
    });
  });

  it("trims names from skip and map", () => {
    const config = parseRunConfig(
      {
        skip: ["  Contact birthdays  "],
        map: [{ source: "  Contacts ", target: " Kontakte " }],
        report: "  bericht.json  ",
      },
      "config.json",
    );
    expect(config).toEqual({
      skip: ["Contact birthdays"],
      mapping: [{ source: "Contacts", target: "Kontakte" }],
      report: "bericht.json",
    });
  });

  it("rejects a value that is not an object", () => {
    expect(() => parseRunConfig([], "config.json")).toThrow(MigrationConfigError);
    expect(() => parseRunConfig("skip", "config.json")).toThrow(/muss ein JSON-Objekt/);
    expect(() => parseRunConfig(null, "config.json")).toThrow(/muss ein JSON-Objekt/);
  });

  it("names an unknown key verbatim", () => {
    expect(() => parseRunConfig({ skips: ["A"] }, "config.json")).toThrow(MigrationConfigError);
    expect(() => parseRunConfig({ skips: ["A"] }, "config.json")).toThrow(
      /Unbekannter Schlüssel "skips"/,
    );
  });

  it("names the config path in an unknown key message", () => {
    expect(() => parseRunConfig({ skips: ["A"] }, "/tmp/run.json")).toThrow(/\/tmp\/run\.json/);
  });

  it("rejects skip as a plain string", () => {
    expect(() => parseRunConfig({ skip: "A" }, "config.json")).toThrow(MigrationConfigError);
    expect(() => parseRunConfig({ skip: "A" }, "config.json")).toThrow(/muss eine Liste/);
  });

  it("rejects non-string and empty skip entries", () => {
    expect(() => parseRunConfig({ skip: [1] }, "config.json")).toThrow(/keine Zeichenkette/);
    expect(() => parseRunConfig({ skip: ["   "] }, "config.json")).toThrow(/ist leer/);
  });

  it("rejects map that is not a list", () => {
    expect(() => parseRunConfig({ map: { source: "A", target: "B" } }, "config.json")).toThrow(
      /muss eine Liste von Objekten/,
    );
  });

  it("rejects map entries that are not objects", () => {
    expect(() => parseRunConfig({ map: ["Contacts=Kontakte"] }, "config.json")).toThrow(
      /ist kein Objekt/,
    );
  });

  it("rejects map entries without source", () => {
    expect(() => parseRunConfig({ map: [{ target: "Kontakte" }] }, "config.json")).toThrow(
      /hat kein "source"/,
    );
    expect(() =>
      parseRunConfig({ map: [{ source: " ", target: "Kontakte" }] }, "config.json"),
    ).toThrow(/hat kein "source"/);
  });

  it("rejects map entries without target", () => {
    expect(() => parseRunConfig({ map: [{ source: "Contacts" }] }, "config.json")).toThrow(
      /hat kein "target"/,
    );
    expect(() =>
      parseRunConfig({ map: [{ source: "Contacts", target: 7 }] }, "config.json"),
    ).toThrow(/hat kein "target"/);
  });

  it("numbers the offending map entry", () => {
    expect(() =>
      parseRunConfig({ map: [{ source: "A", target: "B" }, { source: "C" }] }, "config.json"),
    ).toThrow(/Eintrag 2/);
  });

  it("rejects report that is not a string", () => {
    expect(() => parseRunConfig({ report: 42 }, "config.json")).toThrow(
      /"report".*muss eine Zeichenkette sein/,
    );
  });

  it("rejects an empty report", () => {
    expect(() => parseRunConfig({ report: "  " }, "config.json")).toThrow(/darf nicht leer sein/);
  });

  it("accepts a delay in milliseconds", () => {
    expect(parseRunConfig({ delay: 250 }, "config.json")).toEqual({ delay: 250 });
    expect(parseRunConfig({ delay: 0 }, "config.json")).toEqual({ delay: 0 });
  });

  it("accepts delay next to the other keys", () => {
    const config = parseRunConfig(
      { skip: ["A"], report: "bericht.json", delay: 150 },
      "config.json",
    );
    expect(config).toEqual({ skip: ["A"], report: "bericht.json", delay: 150 });
  });

  it("rejects a delay of the wrong type", () => {
    expect(() => parseRunConfig({ delay: "250" }, "config.json")).toThrow(MigrationConfigError);
    expect(() => parseRunConfig({ delay: "250" }, "config.json")).toThrow(
      /Schlüssel "delay".*ganze Zahl in Millisekunden/,
    );
    expect(() => parseRunConfig({ delay: null }, "config.json")).toThrow(/ganze Zahl/);
  });

  it("rejects a negative or fractional delay", () => {
    expect(() => parseRunConfig({ delay: -1 }, "config.json")).toThrow(/0 oder größer/);
    expect(() => parseRunConfig({ delay: 1.5 }, "config.json")).toThrow(/ganze Zahl/);
  });

  it("keeps rejecting unknown keys next to a valid delay", () => {
    expect(() => parseRunConfig({ delay: 100, pause: 100 }, "config.json")).toThrow(
      /Unbekannter Schlüssel "pause"/,
    );
  });

  it("accepts createMissing as a boolean", () => {
    expect(parseRunConfig({ createMissing: true }, "config.json")).toEqual({ createMissing: true });
    expect(parseRunConfig({ createMissing: false }, "config.json")).toEqual({
      createMissing: false,
    });
  });

  it("accepts createMissing next to the other keys", () => {
    const config = parseRunConfig(
      {
        skip: ["A"],
        map: [{ source: "Personal (katja)", target: "Personal" }],
        report: "bericht.json",
        delay: 50,
        createMissing: true,
      },
      "config.json",
    );
    expect(config).toEqual({
      skip: ["A"],
      mapping: [{ source: "Personal (katja)", target: "Personal" }],
      report: "bericht.json",
      delay: 50,
      createMissing: true,
    });
  });

  it("rejects createMissing of the wrong type", () => {
    expect(() => parseRunConfig({ createMissing: "true" }, "config.json")).toThrow(
      MigrationConfigError,
    );
    expect(() => parseRunConfig({ createMissing: "true" }, "config.json")).toThrow(
      /Schlüssel "createMissing".*muss true oder false sein/,
    );
    expect(() => parseRunConfig({ createMissing: 1 }, "config.json")).toThrow(/true oder false/);
    expect(() => parseRunConfig({ createMissing: null }, "config.json")).toThrow(/true oder false/);
  });

  it("keeps rejecting unknown keys next to a valid createMissing", () => {
    expect(() => parseRunConfig({ createMissing: true, create: true }, "config.json")).toThrow(
      /Unbekannter Schlüssel "create"/,
    );
  });
});

describe("resolveRunOptions", () => {
  it("takes file values when the CLI is silent", () => {
    const options = resolveRunOptions(
      {},
      { skip: ["A"], mapping: [{ source: "Contacts", target: "Kontakte" }], report: "file.json" },
    );
    expect(options).toEqual({
      skip: ["A"],
      mapping: [{ source: "Contacts", target: "Kontakte" }],
      report: "file.json",
    });
  });

  it("lets the CLI replace each file value separately", () => {
    const options = resolveRunOptions(
      { skip: ["B"] },
      { skip: ["A"], mapping: [{ source: "Contacts", target: "Kontakte" }], report: "file.json" },
    );
    expect(options.skip).toEqual(["B"]);
    expect(options.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
    expect(options.report).toBe("file.json");
  });

  it("replaces instead of merging lists", () => {
    const options = resolveRunOptions(
      { mapping: [{ source: "Personal", target: "Personal" }] },
      { mapping: [{ source: "Contacts", target: "Kontakte" }] },
    );
    expect(options.mapping).toEqual([{ source: "Personal", target: "Personal" }]);
  });

  it("returns an empty object when both sides are empty", () => {
    expect(resolveRunOptions({}, {})).toEqual({});
  });

  it("takes the delay from the file when the CLI is silent", () => {
    expect(resolveRunOptions({}, { delay: 250 })).toEqual({ delay: 250 });
  });

  it("lets the CLI delay win, even a zero", () => {
    expect(resolveRunOptions({ delay: 0 }, { delay: 250 })).toEqual({ delay: 0 });
  });

  it("takes createMissing from the file when the CLI is silent", () => {
    expect(resolveRunOptions({}, { createMissing: true })).toEqual({ createMissing: true });
    expect(resolveRunOptions({}, { createMissing: false })).toEqual({ createMissing: false });
  });

  it("lets the CLI createMissing win over the file", () => {
    expect(resolveRunOptions({ createMissing: true }, { createMissing: false })).toEqual({
      createMissing: true,
    });
  });
});

describe("loadRunConfig", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "run-config-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads and validates a JSON file", async () => {
    const path = join(dir, "run.json");
    await writeFile(
      path,
      JSON.stringify({ skip: ["A"], map: [{ source: "Contacts", target: "Kontakte" }] }),
      "utf8",
    );
    await expect(loadRunConfig(path)).resolves.toEqual({
      skip: ["A"],
      mapping: [{ source: "Contacts", target: "Kontakte" }],
    });
  });

  it("reports a missing file with its path", async () => {
    const path = join(dir, "fehlt.json");
    await expect(loadRunConfig(path)).rejects.toBeInstanceOf(MigrationConfigError);
    await expect(loadRunConfig(path)).rejects.toThrow(/wurde nicht gefunden/);
    await expect(loadRunConfig(path)).rejects.toThrow(/fehlt\.json/);
  });

  it("reports invalid JSON with its path", async () => {
    const path = join(dir, "kaputt.json");
    await writeFile(path, "{ skip: [", "utf8");
    await expect(loadRunConfig(path)).rejects.toBeInstanceOf(MigrationConfigError);
    await expect(loadRunConfig(path)).rejects.toThrow(/kein gültiges JSON/);
    await expect(loadRunConfig(path)).rejects.toThrow(/kaputt\.json/);
  });

  it("reports a directory instead of a file", async () => {
    await expect(loadRunConfig(dir)).rejects.toThrow(/ist ein Verzeichnis/);
  });

  it("rejects an unknown key from a real file", async () => {
    const path = join(dir, "tippfehler.json");
    await writeFile(path, JSON.stringify({ skips: ["A"] }), "utf8");
    await expect(loadRunConfig(path)).rejects.toThrow(/Unbekannter Schlüssel "skips"/);
  });
});
