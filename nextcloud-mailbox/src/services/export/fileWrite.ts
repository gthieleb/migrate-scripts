import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";

/** File system surface of the export, injectable so tests can fake failures. */
export interface ExportFs {
  readonly mkdir: (path: string, options: { recursive: boolean }) => Promise<unknown>;
  readonly readdir: (path: string) => Promise<string[]>;
  readonly writeFile: (path: string, data: string, encoding: "utf8") => Promise<void>;
  readonly readFile: (path: string, encoding: "utf8") => Promise<string>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string, options: { force: boolean }) => Promise<void>;
}

export const nodeExportFs: ExportFs = { mkdir, readdir, writeFile, readFile, rename, rm };

let tempCounter = 0;

/**
 * Writes `text` to a temporary file next to `path`, reads it back from disk,
 * runs `verify` on what actually landed there and only then renames it to
 * `path`. A failed check leaves no file behind: the temporary file is removed
 * and the error is re-thrown. Returns whatever `verify` returns (the count it
 * confirmed), so the report can quote the verified number.
 */
export const writeVerifiedFile = async <Verified>(args: {
  readonly path: string;
  readonly text: string;
  readonly verify: (onDiskText: string) => Verified;
  readonly fs?: ExportFs;
}): Promise<Verified> => {
  const fs = args.fs ?? nodeExportFs;
  tempCounter += 1;
  const tempPath = `${args.path}.tmp-${process.pid}-${tempCounter}`;
  try {
    await fs.writeFile(tempPath, args.text, "utf8");
    const onDisk = await fs.readFile(tempPath, "utf8");
    const verified = args.verify(onDisk);
    await fs.rename(tempPath, args.path);
    return verified;
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
};
