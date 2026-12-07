import type { CookieJar, CookieOptions } from "./cookies";
import { importOptional } from "./optional";
import type { Register } from "./register";
import {
  resolveClearOn,
  type ClearOnConfig,
  type ResolvedClearOn,
} from "./session-clear";

export type SessionData = Record<string, unknown>;

/** The `session` registered through {@link Register}: the server-side session data (`SessionData` when none is) */
export type RegisteredSession = Register extends {
  session: infer S extends SessionData;
}
  ? S
  : SessionData;

/** The `exposedSession` registered through {@link Register}: what `session.expose` lets the browser see (default: `session`) */
export type RegisteredExposedSession = Register extends {
  exposedSession: infer S extends SessionData;
}
  ? S
  : RegisteredSession;

export interface SessionConfig {
  /** Name of the session cookie. Default: `noofpi_session` */
  name?: string;
  /** Lifetime in seconds, renewed each time the session is saved. Default: 7 days. `session.setMaxAge()` overrides it for one session */
  maxAge?: number;
  /**
   * End the session when a doofpi call answers with one of these statuses (default `[401]`), whatever the fetch mode,
   * so a rejected token does not leave a session behind that still looks signed in. `true` is the default; leave it
   * out to keep the session. `exclude` lists endpoints that never end it, e.g. `["auth.signIn"]`
   */
  clearOn?: boolean | ClearOnConfig;
  /**
   * `"encrypted"` (default): the browser cannot read the session. `"signed"`: it can read it but not change it, which
   * keeps the cookie smaller to inspect while debugging
   */
  mode?: "encrypted" | "signed";
  /**
   * Keys of the session data the browser may see through `useSession()` (also in the HTML of server-rendered pages).
   * Use a dot path (`"user.id"`) to expose only a nested value. Everything else stays on the server
   */
  expose?: string[];
  /** `sameSite` (default `lax`), `secure` (default: on over https), `domain` and `path` (default `/`) of the cookie */
  cookie?: Pick<CookieOptions, "sameSite" | "secure" | "domain" | "path">;
}

export interface ResolvedSession {
  name: string;
  maxAge: number;
  clearOn: ResolvedClearOn | undefined;
  mode: "encrypted" | "signed";
  expose: string[];
  cookie: Pick<CookieOptions, "sameSite" | "secure" | "domain" | "path">;
}

/** The session of a request. The cookie is written with the response when the data changed */
export interface Session<T extends SessionData = SessionData> {
  /** The data. Assign to it or call `update()`: a change is saved when the response is sent */
  data: T;
  /** Merges `patch` into the data */
  update(patch: Partial<T>): void;
  /**
   * Makes this session expire `seconds` from now (e.g. with the token's lifetime), instead of `session.maxAge`.
   * Later saves keep that expiry instead of renewing it, until `clear()`
   */
  setMaxAge(seconds: number): void;
  /** Ends the session: its data is dropped and the cookie removed */
  clear(): void;
  /** `true` while the session has no data */
  readonly isEmpty: boolean;
}

export const SESSION_SECRET_ENV = "NOOFPI_SESSION_SECRET";
/** Previous secret(s), space or comma separated: still accepted for reading, never used for writing (secret rotation) */
export const SESSION_PREVIOUS_SECRETS_ENV = "NOOFPI_SESSION_SECRET_PREVIOUS";

const DEFAULT_MAX_AGE = 7 * 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const UNSAFE_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Copies the value at `path` (a key, or dot path into nested objects) from `source` into `target`, keeping its nesting */
function copyPath(
  source: SessionData,
  target: SessionData,
  path: string,
): void {
  if (Object.hasOwn(source, path)) {
    if (!UNSAFE_SEGMENTS.has(path)) target[path] = source[path];
    return;
  }
  const segments = path.split(".");
  if (segments.length < 2 || segments.some((s) => UNSAFE_SEGMENTS.has(s)))
    return;
  let from: unknown = source;
  for (const segment of segments) {
    if (!isPlainObject(from) || !Object.hasOwn(from, segment)) return;
    from = from[segment];
  }
  let to = target;
  for (const segment of segments.slice(0, -1)) {
    const next = Object.hasOwn(to, segment) ? to[segment] : undefined;
    if (isPlainObject(next)) to = next;
    else {
      const created: SessionData = {};
      to[segment] = created;
      to = created;
    }
  }
  to[segments[segments.length - 1]!] = from;
}

export function resolveSession(
  input: boolean | SessionConfig | undefined,
): ResolvedSession | undefined {
  if (input === undefined || input === false) return undefined;
  const config = input === true ? {} : input;
  if (typeof config !== "object" || config === null)
    throw new Error("[noofpi] session must be a boolean or an object");
  const name = config.name ?? "noofpi_session";
  if (!COOKIE_NAME.test(name))
    throw new Error(
      `[noofpi] session.name is not a valid cookie name ("${name}")`,
    );
  const maxAge = config.maxAge ?? DEFAULT_MAX_AGE;
  if (!Number.isInteger(maxAge) || maxAge <= 0)
    throw new Error(
      `[noofpi] session.maxAge must be a positive number of seconds (got ${String(maxAge)})`,
    );
  const mode = config.mode ?? "encrypted";
  if (mode !== "encrypted" && mode !== "signed")
    throw new Error(
      `[noofpi] session.mode must be "encrypted" or "signed" (got "${String(mode)}")`,
    );
  const expose = config.expose ?? [];
  if (!Array.isArray(expose) || expose.some((key) => typeof key !== "string"))
    throw new Error(
      "[noofpi] session.expose must be a list of data keys or dot paths",
    );
  const cookie = config.cookie ?? {};
  if (
    cookie.sameSite !== undefined &&
    !["lax", "strict", "none"].includes(cookie.sameSite)
  )
    throw new Error(
      `[noofpi] session.cookie.sameSite must be lax, strict or none (got "${String(cookie.sameSite)}")`,
    );
  return {
    name,
    maxAge,
    clearOn: resolveClearOn(config.clearOn),
    mode,
    expose,
    cookie: {
      sameSite: cookie.sameSite,
      secure: cookie.secure,
      domain: cookie.domain,
      path: cookie.path,
    },
  };
}

let securegeer:
  | Promise<{
      encryption: typeof import("securegeer/encryption");
      hmac: typeof import("securegeer/hmac");
    }>
  | undefined;

/** securegeer is an optional peer dependency: it is loaded on first use, only when `session` is configured */
export function loadSecuregeer() {
  securegeer ??= (async () => {
    const [encryption, hmac] = await importOptional(
      () =>
        Promise.all([
          import("securegeer/encryption"),
          import("securegeer/hmac"),
        ]),
      ["securegeer"],
      "session",
    );
    return { encryption, hmac };
  })();
  // A failed load (package missing) is not cached, so installing it does not need a restart
  securegeer.catch(() => (securegeer = undefined));
  return securegeer;
}

type EnvLike = Record<string, unknown> | undefined | null;

const readEnv = (env: EnvLike, name: string): string | undefined => {
  const fromBinding = (env as Record<string, unknown> | undefined)?.[name];
  if (typeof fromBinding === "string" && fromBinding) return fromBinding;
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[name] : undefined;
  return fromProcess || undefined;
};

let devSecret: string | undefined;

/**
 * The secrets sessions are sealed with: the current one first (it writes), then the previous ones (they only read).
 * Read from the environment (a Workers binding or `process.env`), never from the config, so they stay out of the build.
 */
export async function resolveSessionSecrets(env?: EnvLike): Promise<string[]> {
  const current = readEnv(env, SESSION_SECRET_ENV);
  const previous = (readEnv(env, SESSION_PREVIOUS_SECRETS_ENV) ?? "")
    .split(/[\s,]+/)
    .filter(Boolean);
  const secrets = [...(current ? [current] : []), ...previous];
  for (const secret of secrets)
    if (secret.length < MIN_SECRET_LENGTH)
      throw new Error(
        `[noofpi] Session secrets must be at least ${MIN_SECRET_LENGTH} characters (generate one with \`openssl rand -base64 32\`)`,
      );
  if (current) return secrets;
  if (typeof process !== "undefined" && process.env?.NODE_ENV === "production")
    throw new Error(
      `[noofpi] Sessions need the ${SESSION_SECRET_ENV} environment variable (at least ${MIN_SECRET_LENGTH} characters, e.g. from \`openssl rand -base64 32\`)`,
    );
  if (!devSecret) {
    const { encryption } = await loadSecuregeer();
    if (!devSecret) {
      devSecret = encryption.generateSecret();
      console.warn(
        `[noofpi] ${SESSION_SECRET_ENV} is not set: sessions use a random secret that changes on every restart. Set it in .env.`,
      );
    }
  }
  return [devSecret, ...secrets];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64Url = (text: string) => {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const fromBase64Url = (value: string) => {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return decoder.decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
};

interface Envelope {
  /** The session data */
  d: SessionData;
  /** Expiry, in ms since the epoch */
  e: number;
  /** `true` when `e` was set with `setMaxAge()` and later saves must keep it */
  x?: boolean;
}

const isEnvelope = (value: unknown): value is Envelope =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Envelope).e === "number" &&
  typeof (value as Envelope).d === "object" &&
  (value as Envelope).d !== null &&
  !Array.isArray((value as Envelope).d);

async function seal(
  envelope: Envelope,
  mode: ResolvedSession["mode"],
  secret: string,
): Promise<string> {
  const { encryption, hmac } = await loadSecuregeer();
  if (mode === "encrypted") return encryption.encrypt(envelope, secret);
  const payload = toBase64Url(JSON.stringify(envelope));
  return `${payload}.${await hmac.hmacSign(payload, secret)}`;
}

/** The envelope a cookie value holds, or `undefined` when it is not valid for any of the secrets */
async function unseal(
  value: string,
  mode: ResolvedSession["mode"],
  secrets: string[],
): Promise<Envelope | undefined> {
  // Outside the try below: a missing securegeer must not read as an invalid cookie
  const { encryption, hmac } = await loadSecuregeer();
  for (const secret of secrets) {
    try {
      let parsed: unknown;
      if (mode === "encrypted")
        parsed = await encryption.decryptJSON(value, secret);
      else {
        const dot = value.lastIndexOf(".");
        const payload = value.slice(0, dot);
        if (
          dot < 1 ||
          !(await hmac.hmacVerify(payload, value.slice(dot + 1), secret))
        )
          continue;
        parsed = JSON.parse(fromBase64Url(payload));
      }
      if (isEnvelope(parsed)) return parsed;
    } catch {
      // Wrong secret, tampered or malformed: try the next secret, then treat it as no session
    }
  }
  return undefined;
}

export interface SessionHandle<T extends SessionData = SessionData> {
  session: Session<T>;
  /** Writes (or removes) the session cookie when the data changed. Call it before the response's cookies are applied */
  commit(): Promise<void>;
  /** The part of the data the browser may see (`session.expose`) */
  exposed(): SessionData;
}

/** Reads the session of a request from its cookie. A missing, expired, tampered or unreadable cookie is an empty session */
export async function openSession<
  T extends SessionData = SessionData,
>(options: {
  config: ResolvedSession;
  cookies: CookieJar;
  secrets: string[] | Promise<string[]>;
  now?: number;
}): Promise<SessionHandle<T>> {
  const { config, cookies } = options;
  const secrets = await options.secrets;
  // Fails the request with the install hint right away instead of at the first cookie that needs sealing
  await loadSecuregeer();
  const now = options.now ?? Date.now();
  const raw = cookies.get(config.name);
  let data: SessionData = {};
  // Set with `setMaxAge()`, now or by an earlier request: the session then expires at that time and saving does not renew it
  let fixedExpiry: number | undefined;
  let expiryChanged = false;
  if (raw) {
    const envelope = await unseal(raw, config.mode, secrets);
    if (envelope && envelope.e > now) {
      data = envelope.d;
      if (envelope.x) fixedExpiry = envelope.e;
    }
  }
  const initial = JSON.stringify(data);
  let cleared = false;

  const session: Session<T> = {
    data: data as T,
    update(patch) {
      Object.assign(session.data, patch);
    },
    setMaxAge(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0)
        throw new Error(
          `[noofpi] session.setMaxAge() needs a positive number of seconds (got ${String(seconds)})`,
        );
      fixedExpiry = now + Math.ceil(seconds) * 1000;
      expiryChanged = true;
    },
    clear() {
      cleared = true;
      fixedExpiry = undefined;
      expiryChanged = false;
      session.data = {} as T;
    },
    get isEmpty() {
      return Object.keys(session.data).length === 0;
    },
  };

  const cookieOptions = {
    ...config.cookie,
    httpOnly: true,
  } satisfies CookieOptions;

  return {
    session,
    async commit() {
      const changed = JSON.stringify(session.data) !== initial;
      if (!changed && !cleared && !expiryChanged) return;
      if (session.isEmpty) {
        if (raw !== undefined)
          cookies.remove(config.name, {
            path: config.cookie.path,
            domain: config.cookie.domain,
          });
        return;
      }
      const expires =
        fixedExpiry === undefined ? now + config.maxAge * 1000 : fixedExpiry;
      const maxAge = Math.max(1, Math.ceil((expires - now) / 1000));
      const value = await seal(
        {
          d: session.data,
          e: expires,
          ...(fixedExpiry === undefined ? {} : { x: true }),
        },
        config.mode,
        secrets[0]!,
      );
      cookies.set(config.name, value, { ...cookieOptions, maxAge });
    },
    exposed() {
      const visible: SessionData = {};
      for (const path of config.expose) copyPath(session.data, visible, path);
      return visible;
    },
  };
}
