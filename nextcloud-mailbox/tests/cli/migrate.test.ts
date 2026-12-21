import { describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/migrate.js";
import { MigrationConfigError } from "../../src/services/migration/env.js";

describe("parseArgs", () => {
  it("uses dry run by default", () => {
    const args = parseArgs([]);
    expect(args.write).toBe(false);
    expect(args.calendars).toBeUndefined();
    expect(args.addressbooks).toBeUndefined();
    expect(args.skip).toBeUndefined();
    expect(args.mapping).toBeUndefined();
    expect(args.report).toBeUndefined();
    expect(args.delay).toBeUndefined();
    expect(args.createMissing).toBeUndefined();
  });

  it("parses --create-missing as a boolean without a value", () => {
    expect(parseArgs(["--create-missing"]).createMissing).toBe(true);
    expect(parseArgs(["--write", "--create-missing"]).createMissing).toBe(true);
  });

  it("keeps --create-missing next to the other options", () => {
    const args = parseArgs([
      "--write",
      "--create-missing",
      "--map",
      "Personal (katja)=Personal",
      "--delay",
      "50",
    ]);
    expect(args.createMissing).toBe(true);
    expect(args.mapping).toEqual([{ source: "Personal (katja)", target: "Personal" }]);
    expect(args.delay).toBe(50);
  });

  it("parses a single --skip value", () => {
    const args = parseArgs(["--skip", "Contact birthdays"]);
    expect(args.skip).toEqual(["Contact birthdays"]);
  });

  it("collects repeated --skip values", () => {
    const args = parseArgs(["--skip", "Contact birthdays", "--skip", "Aufgaben"]);
    expect(args.skip).toEqual(["Contact birthdays", "Aufgaben"]);
  });

  it("splits a comma separated --skip list", () => {
    const args = parseArgs(["--skip", "Contact birthdays, Aufgaben ,Journal"]);
    expect(args.skip).toEqual(["Contact birthdays", "Aufgaben", "Journal"]);
  });

  it("combines repeated and comma separated --skip values", () => {
    const args = parseArgs(["--skip", "A,B", "--skip", "C"]);
    expect(args.skip).toEqual(["A", "B", "C"]);
  });

  it("parses a single --map value", () => {
    const args = parseArgs(["--map", "Contacts=Kontakte"]);
    expect(args.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
  });

  it("collects repeated --map values", () => {
    const args = parseArgs([
      "--map",
      "Contacts=Kontakte",
      "--map",
      "Contacts (katja)=Kontakte (katja)",
    ]);
    expect(args.mapping).toEqual([
      { source: "Contacts", target: "Kontakte" },
      { source: "Contacts (katja)", target: "Kontakte (katja)" },
    ]);
  });

  it("splits a comma separated --map list", () => {
    const args = parseArgs(["--map", "Contacts=Kontakte, Personal=Personal"]);
    expect(args.mapping).toEqual([
      { source: "Contacts", target: "Kontakte" },
      { source: "Personal", target: "Personal" },
    ]);
  });

  it("trims surrounding whitespace of --map names", () => {
    const args = parseArgs(["--map", "  Contacts = Kontakte  "]);
    expect(args.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
  });

  it("rejects --map without equals sign", () => {
    expect(() => parseArgs(["--map", "Contacts"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--map", "Contacts"])).toThrow(/<quelle>=<ziel>/);
  });

  it("rejects --map with an empty source or target", () => {
    expect(() => parseArgs(["--map", "=Kontakte"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--map", "Contacts="])).toThrow(MigrationConfigError);
  });

  it("rejects --skip without a value", () => {
    expect(() => parseArgs(["--skip"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--skip"])).toThrow(/Fehlender Wert für --skip/);
  });

  it("rejects --map without a value", () => {
    expect(() => parseArgs(["--map"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--map"])).toThrow(/Fehlender Wert für --map/);
  });

  it("keeps the existing options next to skip and map", () => {
    const args = parseArgs([
      "--write",
      "--calendars",
      "Personal, Arbeit",
      "--addressbooks",
      "Kontakte",
      "--skip",
      "Contact birthdays",
      "--map",
      "Contacts=Kontakte",
      "--report",
      "bericht.json",
    ]);
    expect(args.write).toBe(true);
    expect(args.calendars).toEqual(["Personal", "Arbeit"]);
    expect(args.addressbooks).toEqual(["Kontakte"]);
    expect(args.skip).toEqual(["Contact birthdays"]);
    expect(args.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
    expect(args.report).toBe("bericht.json");
  });

  it("still rejects unknown arguments", () => {
    expect(() => parseArgs(["--nope"])).toThrow(MigrationConfigError);
  });

  it("parses --config", () => {
    const args = parseArgs(["--config", "run.json"]);
    expect(args.config).toBe("run.json");
    expect(args.write).toBe(false);
  });

  it("rejects --config without a value", () => {
    expect(() => parseArgs(["--config"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--config"])).toThrow(/Fehlender Wert für --config/);
  });

  it("parses --delay in milliseconds", () => {
    const args = parseArgs(["--delay", "250"]);
    expect(args.delay).toBe(250);
  });

  it("accepts --delay 0 to switch the pause off", () => {
    expect(parseArgs(["--delay", "0"]).delay).toBe(0);
    expect(parseArgs(["--delay", " 25 "]).delay).toBe(25);
  });

  it("rejects --delay without a value", () => {
    expect(() => parseArgs(["--delay"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--delay"])).toThrow(/Fehlender Wert für --delay/);
  });

  it("rejects a --delay value that is not a whole number", () => {
    expect(() => parseArgs(["--delay", "abc"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--delay", "abc"])).toThrow(/Ungültiger Wert für --delay: "abc"/);
    expect(() => parseArgs(["--delay", "-5"])).toThrow(/Ungültiger Wert/);
    expect(() => parseArgs(["--delay", "1.5"])).toThrow(/Ungültiger Wert/);
    expect(() => parseArgs(["--delay", "1e3"])).toThrow(/Ungültiger Wert/);
  });

  it("parses --export as a directory", () => {
    const args = parseArgs(["--export", "export-2025"]);
    expect(args.exportDir).toBe("export-2025");
    expect(args.write).toBe(false);
    expect(args.since).toBeUndefined();
  });

  it("rejects --export without a value", () => {
    expect(() => parseArgs(["--export"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--export"])).toThrow(/Fehlender Wert für --export/);
  });

  it("rejects --export together with --write", () => {
    expect(() => parseArgs(["--write", "--export", "out"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--export", "out", "--write"])).toThrow(/schließen sich aus/);
  });

  it("parses --since as a date", () => {
    const args = parseArgs(["--export", "out", "--since", "2025-10-01"]);
    expect(args.since).toEqual({ year: 2025, month: 10, day: 1 });
  });

  it("rejects --since without a value", () => {
    expect(() => parseArgs(["--export", "out", "--since"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--export", "out", "--since"])).toThrow(/Fehlender Wert für --since/);
  });

  it("rejects an unusable --since date", () => {
    expect(() => parseArgs(["--export", "out", "--since", "01.10.2025"])).toThrow(
      /Ungültiger Wert für --since/,
    );
    expect(() => parseArgs(["--export", "out", "--since", "2025-02-30"])).toThrow(
      MigrationConfigError,
    );
  });

  it("accepts --since without --export and applies it to the transfer", () => {
    const dryRunArgs = parseArgs(["--since", "2025-10-01"]);
    expect(dryRunArgs.since).toEqual({ year: 2025, month: 10, day: 1 });
    expect(dryRunArgs.exportDir).toBeUndefined();
    expect(dryRunArgs.write).toBe(false);

    const writeArgs = parseArgs(["--write", "--since", "2025-10-01"]);
    expect(writeArgs.since).toEqual({ year: 2025, month: 10, day: 1 });
    expect(writeArgs.write).toBe(true);
  });

  it("rejects an unusable --since date without --export as well", () => {
    expect(() => parseArgs(["--since", "2025-02-30"])).toThrow(MigrationConfigError);
    expect(() => parseArgs(["--since", "Oktober"])).toThrow(/Ungültiger Wert für --since/);
  });

  it("keeps the collection filters next to --export and --since", () => {
    const args = parseArgs([
      "--export",
      "out",
      "--since",
      "2025-10-01",
      "--calendars",
      "Personal, Arbeit",
      "--addressbooks",
      "Kontakte",
      "--skip",
      "Contact birthdays",
      "--map",
      "Contacts=Kontakte",
      "--config",
      "run.json",
    ]);
    expect(args.exportDir).toBe("out");
    expect(args.since).toEqual({ year: 2025, month: 10, day: 1 });
    expect(args.calendars).toEqual(["Personal", "Arbeit"]);
    expect(args.addressbooks).toEqual(["Kontakte"]);
    expect(args.skip).toEqual(["Contact birthdays"]);
    expect(args.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
    expect(args.config).toBe("run.json");
  });

  it("keeps --config next to the CLI overrides", () => {
    const args = parseArgs([
      "--config",
      "run.json",
      "--skip",
      "Aufgaben",
      "--map",
      "Contacts=Kontakte",
      "--report",
      "cli.json",
      "--delay",
      "50",
    ]);
    expect(args.config).toBe("run.json");
    expect(args.skip).toEqual(["Aufgaben"]);
    expect(args.mapping).toEqual([{ source: "Contacts", target: "Kontakte" }]);
    expect(args.report).toBe("cli.json");
    expect(args.delay).toBe(50);
  });
});
