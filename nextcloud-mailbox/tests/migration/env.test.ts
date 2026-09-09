import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createNodePrompt,
  MigrationConfigError,
  resolveMailboxCredentials,
  resolveNextcloudCredentials,
} from "../../src/services/migration/env.js";

const originalEnv = { ...process.env };

describe("resolveNextcloudCredentials", () => {
  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.NC_URL;
    delete process.env.NC_USER;
    delete process.env.NC_APP_PASSWORD;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("resolves all credentials from env when present", async () => {
    const prompt = vi.fn();

    const result = await resolveNextcloudCredentials({
      env: {
        NC_URL: "https://cloud.example.com/",
        NC_USER: "alice",
        NC_APP_PASSWORD: "secret-token",
      },
      prompt,
    });

    expect(result).toEqual({
      url: "https://cloud.example.com",
      user: "alice",
      appPassword: "secret-token",
    });
    expect(prompt).not.toHaveBeenCalled();
  });

  it("prompts only for missing values and keeps env values", async () => {
    const prompt = vi
      .fn()
      .mockResolvedValueOnce("https://cloud.example.com")
      .mockResolvedValueOnce("typed-password");

    const result = await resolveNextcloudCredentials({
      env: { NC_USER: "bob", NC_APP_PASSWORD: "env-token" },
      prompt,
    });

    expect(result.url).toBe("https://cloud.example.com");
    expect(result.user).toBe("bob");
    expect(result.appPassword).toBe("env-token");
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith(
      "NC_URL (Nextcloud server URL, z.B. https://cloud.example.com)",
      { secret: false },
    );
  });

  it("normalizes trailing slash and /remote.php/dav suffix from url", async () => {
    const result = await resolveNextcloudCredentials({
      env: {
        NC_URL: "https://cloud.example.com/remote.php/dav/",
        NC_USER: "alice",
        NC_APP_PASSWORD: "t",
      },
      prompt: vi.fn(),
    });

    expect(result.url).toBe("https://cloud.example.com");
  });

  it("throws MigrationConfigError when prompt returns empty", async () => {
    const prompt = vi.fn().mockResolvedValue("");

    await expect(resolveNextcloudCredentials({ env: {}, prompt })).rejects.toBeInstanceOf(
      MigrationConfigError,
    );
  });

  it("rejects a non-https url", async () => {
    const prompt = vi.fn().mockResolvedValue("http://insecure.example.com");

    await expect(resolveNextcloudCredentials({ env: {}, prompt })).rejects.toBeInstanceOf(
      MigrationConfigError,
    );
  });
});

describe("resolveMailboxCredentials", () => {
  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("reads mailbox credentials from env", () => {
    const result = resolveMailboxCredentials({
      MAILBOX_EMAIL: "user@mailbox.org",
      MAILBOX_PASSWORD: "app-password",
    });

    expect(result).toEqual({
      email: "user@mailbox.org",
      password: "app-password",
    });
  });

  it("throws MigrationConfigError when MAILBOX_EMAIL is missing", () => {
    expect(() => resolveMailboxCredentials({ MAILBOX_PASSWORD: "x" })).toThrow(
      MigrationConfigError,
    );
  });

  it("throws MigrationConfigError when MAILBOX_PASSWORD is empty", () => {
    expect(() =>
      resolveMailboxCredentials({
        MAILBOX_EMAIL: "user@mailbox.org",
        MAILBOX_PASSWORD: "",
      }),
    ).toThrow(MigrationConfigError);
  });
});

describe("createNodePrompt", () => {
  it("creates a prompt function that answers questions", async () => {
    const prompt = createNodePrompt();
    expect(typeof prompt).toBe("function");
    await prompt.close();
  });

  it("rejects pending question with MigrationConfigError when input closes (EOF)", async () => {
    const { PassThrough } = await import("node:stream");
    const eofStream = new PassThrough();
    eofStream.end();

    const prompt = createNodePrompt({ input: eofStream as never });
    await expect(prompt("NC_URL", { secret: false })).rejects.toBeInstanceOf(MigrationConfigError);
  });
});
