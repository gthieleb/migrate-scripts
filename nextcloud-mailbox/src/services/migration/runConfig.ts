import { readFile } from "node:fs/promises";
import { MigrationConfigError } from "./env.js";
import type { CollectionMappingEntry } from "./runner.js";

// Options that `--config` may provide. The CLI flags of the same name win.
export interface RunConfig {
  readonly skip?: readonly string[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
  readonly report?: string;
  readonly delay?: number;
  readonly createMissing?: boolean;
}

// The subset of CLI arguments that can override a config file entry.
export interface RunOptions {
  readonly skip?: readonly string[];
  readonly mapping?: ReadonlyArray<CollectionMappingEntry>;
  readonly report?: string;
  readonly delay?: number;
  readonly createMissing?: boolean;
}

const allowedKeys = ["skip", "map", "report", "delay", "createMissing"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseSkip = (value: unknown, path: string): readonly string[] => {
  if (!Array.isArray(value)) {
    throw new MigrationConfigError(
      `Schlüssel "skip" in Konfigurationsdatei "${path}" muss eine Liste von Zeichenketten sein`,
    );
  }
  return value.map((entry, index) => {
    if (typeof entry !== "string") {
      throw new MigrationConfigError(
        `Schlüssel "skip" in Konfigurationsdatei "${path}": Eintrag ${index + 1} ist keine Zeichenkette`,
      );
    }
    const name = entry.trim();
    if (name.length === 0) {
      throw new MigrationConfigError(
        `Schlüssel "skip" in Konfigurationsdatei "${path}": Eintrag ${index + 1} ist leer`,
      );
    }
    return name;
  });
};

const parseMapping = (value: unknown, path: string): ReadonlyArray<CollectionMappingEntry> => {
  if (!Array.isArray(value)) {
    throw new MigrationConfigError(
      `Schlüssel "map" in Konfigurationsdatei "${path}" muss eine Liste von Objekten sein`,
    );
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new MigrationConfigError(
        `Schlüssel "map" in Konfigurationsdatei "${path}": Eintrag ${index + 1} ist kein Objekt`,
      );
    }
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    const target = typeof entry.target === "string" ? entry.target.trim() : "";
    if (source.length === 0) {
      throw new MigrationConfigError(
        `Schlüssel "map" in Konfigurationsdatei "${path}": Eintrag ${index + 1} hat kein "source"`,
      );
    }
    if (target.length === 0) {
      throw new MigrationConfigError(
        `Schlüssel "map" in Konfigurationsdatei "${path}": Eintrag ${index + 1} hat kein "target"`,
      );
    }
    return { source, target };
  });
};

const parseReport = (value: unknown, path: string): string => {
  if (typeof value !== "string") {
    throw new MigrationConfigError(
      `Schlüssel "report" in Konfigurationsdatei "${path}" muss eine Zeichenkette sein`,
    );
  }
  const report = value.trim();
  if (report.length === 0) {
    throw new MigrationConfigError(
      `Schlüssel "report" in Konfigurationsdatei "${path}" darf nicht leer sein`,
    );
  }
  return report;
};

const parseDelay = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new MigrationConfigError(
      `Schlüssel "delay" in Konfigurationsdatei "${path}" muss eine ganze Zahl in Millisekunden sein (0 oder größer)`,
    );
  }
  return value;
};

const parseCreateMissing = (value: unknown, path: string): boolean => {
  if (typeof value !== "boolean") {
    throw new MigrationConfigError(
      `Schlüssel "createMissing" in Konfigurationsdatei "${path}" muss true oder false sein`,
    );
  }
  return value;
};

/**
 * Validates an already parsed JSON value against the `--config` schema.
 * Pure function: no filesystem access, so it is testable without temp files.
 * Every error names the config path so the user knows which file is at fault.
 */
export const parseRunConfig = (value: unknown, path: string): RunConfig => {
  if (!isRecord(value)) {
    throw new MigrationConfigError(
      `Konfigurationsdatei "${path}" muss ein JSON-Objekt mit den Schlüsseln ${allowedKeys.join(", ")} enthalten`,
    );
  }

  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key as (typeof allowedKeys)[number])) {
      throw new MigrationConfigError(
        `Unbekannter Schlüssel "${key}" in Konfigurationsdatei "${path}". Erlaubt sind: ${allowedKeys.join(", ")}`,
      );
    }
  }

  const skip = value.skip === undefined ? undefined : parseSkip(value.skip, path);
  const mapping = value.map === undefined ? undefined : parseMapping(value.map, path);
  const report = value.report === undefined ? undefined : parseReport(value.report, path);
  const delay = value.delay === undefined ? undefined : parseDelay(value.delay, path);
  const createMissing =
    value.createMissing === undefined ? undefined : parseCreateMissing(value.createMissing, path);

  return {
    ...(skip ? { skip } : {}),
    ...(mapping ? { mapping } : {}),
    ...(report ? { report } : {}),
    ...(delay !== undefined ? { delay } : {}),
    ...(createMissing !== undefined ? { createMissing } : {}),
  };
};

/** Reads and validates a `--config` file. Runs before any network access. */
export const loadRunConfig = async (path: string): Promise<RunConfig> => {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new MigrationConfigError(`Konfigurationsdatei "${path}" wurde nicht gefunden`);
    }
    if (code === "EISDIR") {
      throw new MigrationConfigError(`Konfigurationsdatei "${path}" ist ein Verzeichnis`);
    }
    throw new MigrationConfigError(
      `Konfigurationsdatei "${path}" konnte nicht gelesen werden: ${(error as Error).message}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new MigrationConfigError(
      `Konfigurationsdatei "${path}" ist kein gültiges JSON: ${(error as Error).message}`,
    );
  }

  return parseRunConfig(parsed, path);
};

/**
 * Combines config file values with CLI flags. Per key the CLI wins and
 * replaces the file value (no merging of lists).
 */
export const resolveRunOptions = (cli: RunOptions, config: RunConfig): RunOptions => {
  const skip = cli.skip ?? config.skip;
  const mapping = cli.mapping ?? config.mapping;
  const report = cli.report ?? config.report;
  const delay = cli.delay ?? config.delay;
  const createMissing = cli.createMissing ?? config.createMissing;
  return {
    ...(skip ? { skip } : {}),
    ...(mapping ? { mapping } : {}),
    ...(report ? { report } : {}),
    ...(delay !== undefined ? { delay } : {}),
    ...(createMissing !== undefined ? { createMissing } : {}),
  };
};
