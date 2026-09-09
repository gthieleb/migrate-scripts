import { env, stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";

export class MigrationConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationConfigError";
  }
}

export interface NextcloudCredentials {
  readonly url: string;
  readonly user: string;
  readonly appPassword: string;
}

export interface MailboxCredentials {
  readonly email: string;
  readonly password: string;
}

export type PromptFn = (question: string, options: { readonly secret: boolean }) => Promise<string>;

/** Env lookup that accepts a map (tests) or falls back to process.env. */
type EnvSource = Record<string, string | undefined>;

const normalizeServerUrl = (input: string): string => {
  const trimmed = input.trim();
  const withoutDav = trimmed.replace(/\/remote\.php\/dav\/?$/i, "");
  const withoutSlash = withoutDav.replace(/\/+$/, "");
  return withoutSlash;
};

const assertHttpsUrl = (input: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new MigrationConfigError(
      `Ungültige URL: "${input}" — erwartet wird z.B. https://cloud.example.com`,
    );
  }
  if (parsed.protocol !== "https:") {
    throw new MigrationConfigError(
      `Nur HTTPS ist erlaubt: "${input}" — DAV-Credentials sollten nicht unverschlüsselt übertragen werden`,
    );
  }
  return parsed.toString().replace(/\/+$/, "");
};

const requireValue = (
  value: string | undefined,
  fallback: () => Promise<string>,
): Promise<string> => {
  const fromEnv = value?.trim();
  if (fromEnv) {
    return Promise.resolve(fromEnv);
  }
  return fallback();
};

export const resolveNextcloudCredentials = async (options: {
  readonly env: EnvSource;
  readonly prompt: PromptFn;
}): Promise<NextcloudCredentials> => {
  const { env: source, prompt } = options;
  const urlRaw = await requireValue(source.NC_URL, () =>
    prompt("NC_URL (Nextcloud server URL, z.B. https://cloud.example.com)", {
      secret: false,
    }),
  );
  const user = await requireValue(source.NC_USER, () =>
    prompt("NC_USER (Nextcloud Benutzername)", { secret: false }),
  );
  const appPassword = await requireValue(source.NC_APP_PASSWORD, () =>
    prompt("NC_APP_PASSWORD (Nextcloud App-Passwort)", { secret: true }),
  );

  return {
    url: assertHttpsUrl(normalizeServerUrl(urlRaw)),
    user,
    appPassword,
  };
};

export const resolveMailboxCredentials = (source: EnvSource): MailboxCredentials => {
  const email = source.MAILBOX_EMAIL?.trim();
  const password = source.MAILBOX_PASSWORD?.trim();

  if (!email || !password) {
    throw new MigrationConfigError(
      "MAILBOX_EMAIL und MAILBOX_PASSWORD müssen in .env bzw. Umgebungsvariablen gesetzt sein (App-Passwort vom Typ 'Kalender- und Adressbuch-Client (CalDAV/CardDAV)')",
    );
  }
  return { email, password };
};

/**
 * Interactive prompt over node:readline. Password input is muted
 * by muting stdout while the user types (simplest robust approach
 * without adding a dependency like @clack/prompts).
 * If stdin closes while a question is pending, the pending question
 * is rejected with MigrationConfigError instead of hanging forever.
 */
export const createNodePrompt = (options?: {
  readonly input?: typeof stdin;
}): PromptFn & { close: () => void } => {
  const rl = createInterface({
    input: options?.input ?? stdin,
    output: stdout,
    terminal: true,
  });

  let pendingReject: ((error: Error) => void) | null = null;

  rl.on("close", () => {
    const reject = pendingReject;
    pendingReject = null;
    reject?.(
      new MigrationConfigError(
        "Eingabe abgebrochen: stdin geschlossen, bevor alle Credentials bereitstanden",
      ),
    );
  });

  const prompt = async (
    question: string,
    { secret }: { readonly secret: boolean },
  ): Promise<string> => {
    if (secret) {
      stdout.write(`${question}: `);
      const originalWrite = stdout.write.bind(stdout);
      stdout.write = ((): boolean => {
        // swallow all output while typing a secret
        return true;
      }) as typeof stdout.write;
      try {
        const answer = await rl.question("");
        return answer;
      } finally {
        stdout.write = originalWrite;
      }
    }
    const answer = await rl.question(`${question}: `);
    return answer;
  };

  const trackClose = (run: () => Promise<string>): Promise<string> => {
    return new Promise<string>((resolve, reject) => {
      pendingReject = reject;
      run().then(resolve, reject);
    });
  };

  const tracked: PromptFn & { close: () => void } = async (question, options) => {
    if (options.secret) {
      return prompt(question, options);
    }
    return trackClose(() => prompt(question, options));
  };

  tracked.close = () => {
    rl.close();
  };
  return tracked;
};

// Convenience accessor for callers that use real process.env.
export const readEnv = (): EnvSource => env;
