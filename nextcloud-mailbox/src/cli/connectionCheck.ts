import type { MailboxCredentials, NextcloudCredentials } from "../services/migration/env.js";

export interface DavCheckResult {
  readonly ok: boolean;
  readonly status?: number;
  readonly hint?: string;
  readonly error?: string;
}

export interface DavEndpointCheckArgs {
  readonly auth: MailboxCredentials | NextcloudCredentials;
  readonly fetchImpl?: typeof fetch;
}

const basicAuthHeader = (auth: MailboxCredentials | NextcloudCredentials): string => {
  const username = "email" in auth ? auth.email : auth.user;
  const password = "appPassword" in auth ? auth.appPassword : auth.password;
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
};

const credentialHint = (auth: MailboxCredentials | NextcloudCredentials): string => {
  if ("email" in auth) {
    return "401: mailbox.org lehnt die Credentials ab. Es wird ein App-Passwort vom Typ 'Kalender- und Adressbuch-Client (CalDAV/CardDAV)' benötigt (mailbox.org Webmail -> Sicherheit -> Applikationspasswörter).";
  }
  return "401: Nextcloud lehnt die Credentials ab. Es wird ein App-Passwort benötigt (Nextcloud -> Persönliche Einstellungen -> Sicherheit -> 'Geräte & Sessions' -> App-Passwort erstellen), nicht das Login-Passwort bei 2FA.";
};

const networkHint = (auth: MailboxCredentials | NextcloudCredentials): string =>
  "email" in auth
    ? "Netzwerkfehler beim Erreichen von dav.mailbox.org — Verbindung/Proxy prüfen."
    : "Netzwerkfehler beim Erreichen des Nextcloud-Servers — NC_URL und Erreichbarkeit prüfen.";

export const checkDavEndpoint = async (
  url: string,
  args: DavEndpointCheckArgs,
): Promise<DavCheckResult> => {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = { Authorization: basicAuthHeader(args.auth) };

  try {
    const response = await fetchImpl(url, {
      method: "OPTIONS",
      headers,
    });

    if (response.ok) {
      return { ok: true, status: response.status };
    }
    if (response.status === 401) {
      return { ok: false, status: 401, hint: credentialHint(args.auth) };
    }
    return {
      ok: false,
      status: response.status,
      hint: `Unerwarteter HTTP-Status ${response.status} von ${url}`,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      hint: networkHint(args.auth),
    };
  }
};
