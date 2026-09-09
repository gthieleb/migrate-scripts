import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkDavEndpoint } from "../../src/cli/connectionCheck.js";

const mailboxCreds = { email: "u@m.org", password: "p" };

describe("checkDavEndpoint", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns ok on 2xx OPTIONS response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));

    const result = await checkDavEndpoint("https://dav.mailbox.org/caldav/", {
      auth: mailboxCreds,
      fetchImpl: fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
  });

  it("sends Basic auth header built from credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    await checkDavEndpoint("https://dav.mailbox.org/carddav/", {
      auth: mailboxCreds,
      fetchImpl: fetch,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^Basic /);
  });

  it("reports failure with hint on 401", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));

    const result = await checkDavEndpoint("https://dav.mailbox.org/caldav/", {
      auth: mailboxCreds,
      fetchImpl: fetch,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(result.hint).toContain("App-Passwort");
  });

  it("reports network errors as not ok with error message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("DNS failure")));

    const result = await checkDavEndpoint("https://dav.mailbox.org/caldav/", {
      auth: mailboxCreds,
      fetchImpl: fetch,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("DNS failure");
  });
});
