import { readEnv, type EnvLike } from "./env";
import { SESSION_PREVIOUS_SECRETS_ENV, SESSION_SECRET_ENV } from "./session";

export const DOOFPI_URL_ENV = "NOOFPI_DOOFPI_URL";

const PREFIX = "NOOFPI_";
const PUBLIC_PREFIX = "NOOFPI_PUBLIC_";
const RESERVED = [
  DOOFPI_URL_ENV,
  SESSION_SECRET_ENV,
  SESSION_PREVIOUS_SECRETS_ENV,
];

/**
 * `envConfig` of `noofpi.config.ts`: the defaults of the values `useEnvConfig()` returns. An environment
 * variable replaces a default at request time: `apiKey` is `NOOFPI_API_KEY`, `public.gaId` is `NOOFPI_PUBLIC_GA_ID`
 */
export interface EnvConfig {
  /** Also sent to the browser */
  public?: Record<string, string>;
  /** Server-only: `undefined` in the browser */
  [key: string]: string | Record<string, string> | undefined;
}

export interface ResolvedEnvConfig {
  public: Record<string, string>;
  private: Record<string, string>;
}

/** What `useEnvConfig()` returns */
export interface EnvConfigValues {
  public: Record<string, string>;
  [key: string]: any;
}

/** `gaId` -> `GA_ID`, `apiURL` -> `API_URL` */
const envSuffix = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toUpperCase();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function resolveEnvConfig(input: EnvConfig = {}): ResolvedEnvConfig {
  if (!isRecord(input)) throw new Error("[noofpi] envConfig must be an object");
  const { public: publicInput = {}, ...privateInput } = input;
  if (!isRecord(publicInput))
    throw new Error("[noofpi] envConfig.public must be an object");

  const used = new Map<string, string>();
  const check = (
    values: Record<string, unknown>,
    path: string,
    prefix: string,
  ) => {
    for (const [key, value] of Object.entries(values)) {
      const name = `${path}.${key}`;
      if (!/^[a-zA-Z]\w*$/.test(key))
        throw new Error(
          `[noofpi] ${name} must start with a letter and hold only letters, digits and "_"`,
        );
      if (typeof value !== "string")
        throw new Error(`[noofpi] ${name} must be a string`);
      const variable = prefix + envSuffix(key);
      if (
        RESERVED.includes(variable) ||
        (prefix === PREFIX && variable.startsWith(PUBLIC_PREFIX))
      )
        throw new Error(
          `[noofpi] ${name} would be read from ${variable}, which noofpi reserves: rename it`,
        );
      const other = used.get(variable);
      if (other)
        throw new Error(
          `[noofpi] ${other} and ${name} would both be read from ${variable}: rename one`,
        );
      used.set(variable, name);
    }
    return { ...values } as Record<string, string>;
  };

  return {
    public: check(publicInput, "envConfig.public", PUBLIC_PREFIX),
    private: check(privateInput, "envConfig", PREFIX),
  };
}

/** The values of one request: the defaults of the config, replaced by the environment variables that are set */
export function readEnvConfig(
  config: ResolvedEnvConfig | undefined,
  env: EnvLike,
): EnvConfigValues {
  const read = (values: Record<string, string>, prefix: string) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        readEnv(env, prefix + envSuffix(key)) ?? value,
      ]),
    );
  return {
    ...read(config?.private ?? {}, PREFIX),
    public: read(config?.public ?? {}, PUBLIC_PREFIX),
  };
}

/** The origin of an absolute http(s) URL, `undefined` for anything else */
export function httpOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : undefined;
  } catch {
    return undefined;
  }
}

/** `doofpi.url` of one request: `NOOFPI_DOOFPI_URL`, else the one the app was built with */
export function readDoofpiUrl(
  built: string | undefined,
  env: EnvLike,
): string | undefined {
  const value = readEnv(env, DOOFPI_URL_ENV);
  if (!value) return built;
  const origin = httpOrigin(value);
  if (!origin)
    throw new Error(
      `[noofpi] ${DOOFPI_URL_ENV} must be an absolute http(s) URL (got "${value}")`,
    );
  return origin;
}
