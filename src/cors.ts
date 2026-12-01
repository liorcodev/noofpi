import { appendVary, isHeaderName } from "./http";

export interface CorsOptions {
  /** Origins allowed to read responses: `"*"` (default) for any, or a list of origins (`https://app.example.com`) */
  origin?: "*" | string | string[];
  /** Methods allowed in a cross-origin request. Default: `GET, HEAD, PUT, PATCH, POST, DELETE` */
  methods?: string[];
  /** Request headers allowed in a cross-origin request. Default: the ones the preflight asks for */
  allowHeaders?: string[];
  /** Response headers scripts of another origin may read */
  exposeHeaders?: string[];
  /** Allow cookies and `Authorization` on cross-origin requests. With `origin: "*"` the request's origin is echoed instead of `*` */
  credentials?: boolean;
  /** Seconds a browser may cache the preflight answer. Default: `86400` */
  maxAge?: number;
}

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"];
const DEFAULT_MAX_AGE = 86400;
const METHOD = /^[A-Za-z]+$/;

const optionError = (option: string, expected: string) =>
  new Error(`cors.${option} must be ${expected}`);

function originList(origin: CorsOptions["origin"]): "*" | string[] {
  if (origin === undefined || origin === "*") return "*";
  const list = typeof origin === "string" ? [origin] : origin;
  if (!Array.isArray(list))
    throw optionError("origin", '"*" or a list of origins');
  return list.map((entry) => {
    if (entry === "*") return "*";
    try {
      const parsed = new URL(entry);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
        throw new Error();
      return parsed.origin;
    } catch {
      throw optionError("origin", `absolute http(s) origins (got "${entry}")`);
    }
  });
}

const stringList = (
  value: unknown,
  option: string,
  valid: (item: string) => boolean,
): string[] | undefined => {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || !valid(item))
  )
    throw optionError(option, "a list of valid names");
  return value as string[];
};

/** Throws on options a browser could not use, so a typo shows up at startup instead of as a blocked request */
export function validateCors(options: boolean | CorsOptions): void {
  if (typeof options === "boolean") return;
  if (typeof options !== "object" || options === null)
    throw new Error("cors must be a boolean or an object");
  originList(options.origin);
  stringList(options.methods, "methods", (item) => METHOD.test(item));
  stringList(options.allowHeaders, "allowHeaders", isHeaderName);
  stringList(options.exposeHeaders, "exposeHeaders", isHeaderName);
  if (
    options.credentials !== undefined &&
    typeof options.credentials !== "boolean"
  )
    throw optionError("credentials", "a boolean");
  if (
    options.maxAge !== undefined &&
    (!Number.isInteger(options.maxAge) || options.maxAge < 0)
  )
    throw optionError("maxAge", "a non-negative number of seconds");
}

/** A preflight is an `OPTIONS` request that names the method the real request will use */
export function isPreflight(request: Request): boolean {
  return (
    request.method === "OPTIONS" &&
    request.headers.has("origin") &&
    request.headers.has("access-control-request-method")
  );
}

/**
 * The CORS headers of a response to `request` (the extra preflight ones when `preflight`). An origin that is not
 * allowed gets none, so the browser blocks the response.
 */
export function corsHeaders(
  options: boolean | CorsOptions,
  request: Request,
  preflight = false,
): Headers {
  const result = new Headers();
  if (options === false) return result;
  const config = options === true ? {} : options;
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin === null) return result;

  const allowed = originList(config.origin);
  const credentials = config.credentials === true;
  const wildcard = allowed === "*" || allowed.includes("*");
  if (!wildcard && !allowed.includes(requestOrigin)) {
    appendVary(result, "Origin");
    return result;
  }
  // `*` cannot be combined with credentials, the browser would refuse it
  if (wildcard && !credentials) result.set("Access-Control-Allow-Origin", "*");
  else {
    result.set("Access-Control-Allow-Origin", requestOrigin);
    appendVary(result, "Origin");
  }
  if (credentials) result.set("Access-Control-Allow-Credentials", "true");
  if (config.exposeHeaders?.length)
    result.set(
      "Access-Control-Expose-Headers",
      config.exposeHeaders.join(", "),
    );

  if (preflight) {
    result.set(
      "Access-Control-Allow-Methods",
      (config.methods ?? DEFAULT_METHODS).join(", "),
    );
    const requested = request.headers.get("access-control-request-headers");
    const headers = config.allowHeaders?.join(", ") ?? requested;
    if (headers) result.set("Access-Control-Allow-Headers", headers);
    if (!config.allowHeaders)
      appendVary(result, "Access-Control-Request-Headers");
    result.set(
      "Access-Control-Max-Age",
      String(config.maxAge ?? DEFAULT_MAX_AGE),
    );
  }
  return result;
}
