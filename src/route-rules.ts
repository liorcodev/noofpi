import { validateCors, type CorsOptions } from "./cors";
import { FETCH_MODES, type FetchMode } from "./fetch-mode";
import { isHeaderName, isHeaderValue } from "./http";
import { mergeRequestHeaders, resolveRequestHeaders } from "./request-headers";
import { applyRouteSecurity, type RouteSecurityConfig } from "./security";

/** Server cache and `Cache-Control` of the rendered pages of matching routes */
export interface CacheRule {
  /** Seconds a rendered page is fresh: served from the cache without rendering */
  maxAge: number;
  /**
   * Seconds after `maxAge` during which the stale page is still served at once while a fresh one renders in the
   * background (stale-while-revalidate). Default: `0`
   */
  swr?: number;
  /**
   * Request headers (`["accept-language"]`) that make separate cache entries, sent as `Vary`. A request with a `Cookie`
   * or `Authorization` header is rendered for that visitor and not cached, unless the header is listed here. Listing one
   * of those two sends `Cache-Control: private`, so a CDN does not keep the page
   */
  vary?: string[];
  /** Keep rendered pages in the server's memory (default `true`). `false` only sends `Cache-Control`, for a CDN or the browser */
  server?: boolean;
}

export const REDIRECT_STATUSES = [301, 302, 303, 307, 308] as const;

export interface RedirectRule {
  /** Path (`/new`) or absolute URL. With a pattern ending in `/**`, a target ending in `/**` keeps the rest of the path */
  to: string;
  /** Default: `307` (the method is kept) */
  status?: (typeof REDIRECT_STATUSES)[number];
}

/** Options that apply to every page whose URL matches a `routeRules` pattern */
export interface RouteRule {
  /** `false` serves the client-only shell for matching pages, even when `ssr` is on globally */
  ssr?: boolean;
  /**
   * How the doofpi client reaches the API on matching pages, instead of `doofpi.fetch`, e.g. `"sfetch"` to keep the
   * API out of the browser for `/admin/**`. Needs `doofpi.url` unless it is `lfetch`; `sfetch` needs SSR.
   * `useDoofpi()` picks it from the page it is called on, so call it in that page's `setup()`.
   */
  fetch?: FetchMode;
  /**
   * Overrides the global `security` options for matching URL paths (pages, and the API / proxy for `csrf`).
   * Server-only: never sent to the browser.
   */
  security?: RouteSecurityConfig;
  /**
   * Writes the matching pages to HTML files with `noofpi generate` (or a static preset's `noofpi build`), so a static
   * host serves real, SEO-friendly markup. `false` leaves a page out when everything is prerendered by default.
   * Needs ssr. Server-only: never sent to the browser.
   */
  prerender?: boolean;
  /**
   * Streams matching pages: the HTML shell is sent as soon as the route is resolved and the page markup follows while
   * `useAsyncData` is still fetching. Overrides the global `streaming`; ignored when `cache` applies. Needs ssr.
   */
  stream?: boolean;
  /** Caches the rendered pages (stale-while-revalidate) and sends `Cache-Control`. `false` turns off a broader rule's cache */
  cache?: CacheRule | false;
  /** Response headers set on everything the noofpi server answers for matching paths (pages, API, proxy, redirects) */
  headers?: Record<string, string>;
  /** Redirects matching requests before anything else runs. A path or `{ to, status }` */
  redirect?: string | RedirectRule;
  /** CORS headers (and the preflight answer) for matching paths, typically the API. `true` allows any origin */
  cors?: boolean | CorsOptions;
  /**
   * The layout (a name from `app/layouts/`, or `false` for none) of matching pages that do not call `useLayout()`.
   * It is matched against the page's route path (`/users/:id`), so a pattern like `/users/*` covers dynamic pages and
   * a route group folder is not part of it. Applied at build time and never sent to the browser.
   */
  layout?: string | false;
}

/**
 * Keyed by URL path pattern: `/about` (exact), `/users/*` (one segment) or `/admin/**` (the path itself and
 * everything below it). When several patterns match, the most specific one (the longest) wins per option.
 */
export type RouteRules = Record<string, RouteRule>;

function patternToRegExp(pattern: string): RegExp {
  const source = pattern
    .split("/")
    .map((segment) =>
      segment === "**"
        ? ".*"
        : segment
            .split("*")
            .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join("[^/]*"),
    )
    .join("/")
    // `/admin/**` also matches `/admin`
    .replace(/\/\.\*$/, "(?:/.*)?");
  // vue-router matches paths case-insensitively, so the rules must too or `/ADMIN` would skip the `/admin/**` ones
  return new RegExp(`^${source}/?$`, "i");
}

/** Whether a URL path matches a `routeRules`-style pattern */
export function matchesRoutePattern(
  pattern: string,
  pathname: string,
): boolean {
  return patternToRegExp(pattern).test(pathname);
}

export function validateRouteRules(rules: RouteRules, ssr: boolean): void {
  for (const [pattern, rule] of Object.entries(rules)) {
    if (!pattern.startsWith("/"))
      throw new Error(
        `[noofpi] routeRules patterns must start with "/" (got "${pattern}")`,
      );
    if (rule.ssr !== undefined && typeof rule.ssr !== "boolean")
      throw new Error(
        `[noofpi] routeRules["${pattern}"].ssr must be a boolean`,
      );
    if (rule.ssr === true && !ssr)
      throw new Error(
        `[noofpi] routeRules["${pattern}"].ssr: true needs ssr: true in the config (routeRules can only turn SSR off)`,
      );
    if (
      rule.layout !== undefined &&
      rule.layout !== false &&
      (typeof rule.layout !== "string" || rule.layout === "")
    )
      throw new Error(
        `[noofpi] routeRules["${pattern}"].layout must be a layout name or false`,
      );
    if (rule.fetch !== undefined) {
      if (!FETCH_MODES.includes(rule.fetch))
        throw new Error(
          `[noofpi] routeRules["${pattern}"].fetch must be one of ${FETCH_MODES.join(", ")} (got "${String(rule.fetch)}")`,
        );
      if (rule.fetch === "sfetch" && (!ssr || rule.ssr === false))
        throw new Error(
          `[noofpi] routeRules["${pattern}"].fetch "sfetch" only fetches on the server, so the route must be server-rendered`,
        );
    }
    if (rule.security !== undefined) {
      if (typeof rule.security !== "object" || rule.security === null)
        throw new Error(
          `[noofpi] routeRules["${pattern}"].security must be an object`,
        );
      try {
        applyRouteSecurity(undefined, rule.security);
      } catch (error) {
        throw new Error(
          `[noofpi] routeRules["${pattern}"]: ${(error as Error).message.replace("[noofpi] ", "")}`,
        );
      }
    }
    validateServerRule(pattern, rule, ssr);
  }
}

const fail = (pattern: string, message: string): never => {
  throw new Error(`[noofpi] routeRules["${pattern}"].${message}`);
};

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/** A redirect target: a path, or an absolute http(s) URL. Never `//host`, which browsers treat as another site */
const isRedirectTarget = (to: unknown): to is string => {
  if (typeof to !== "string") return false;
  if (to.startsWith("/")) return !to.startsWith("//") && !/[\s\\]/.test(to);
  try {
    const { protocol } = new URL(to);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

/** Validates the options only the server uses (`prerender`, `stream`, `cache`, `headers`, `redirect`, `cors`) */
function validateServerRule(pattern: string, rule: RouteRule, ssr: boolean) {
  const rendered = ssr && rule.ssr !== false;
  for (const option of ["prerender", "stream"] as const) {
    const value = rule[option];
    if (value === undefined) continue;
    if (typeof value !== "boolean")
      fail(pattern, `${option} must be a boolean`);
    if (value && !rendered)
      fail(
        pattern,
        `${option}: true needs server rendering (ssr: true, and no ssr: false on the route)`,
      );
  }

  const { cache } = rule;
  if (cache !== undefined && cache !== false) {
    if (typeof cache !== "object" || cache === null)
      fail(pattern, "cache must be an object or false");
    if (!isCount(cache.maxAge))
      fail(pattern, "cache.maxAge must be a number of seconds (0 or more)");
    if (cache.swr !== undefined && !isCount(cache.swr))
      fail(pattern, "cache.swr must be a number of seconds (0 or more)");
    if (
      cache.vary !== undefined &&
      (!Array.isArray(cache.vary) || !cache.vary.every(isVaryHeader))
    )
      fail(pattern, "cache.vary must be a list of header names");
    if (cache.server !== undefined && typeof cache.server !== "boolean")
      fail(pattern, "cache.server must be a boolean");
    if (!rendered)
      fail(pattern, "cache only applies to server-rendered pages (needs ssr)");
  }

  if (rule.headers !== undefined) {
    if (typeof rule.headers !== "object" || rule.headers === null)
      fail(pattern, "headers must be an object");
    for (const [name, value] of Object.entries(rule.headers)) {
      if (!isHeaderName(name))
        fail(pattern, `headers: "${name}" is not a valid header name`);
      if (!isHeaderValue(value))
        fail(
          pattern,
          `headers: "${name}" must be a string without control characters`,
        );
    }
  }

  if (rule.redirect !== undefined) {
    const { to, status } = normalizeRedirect(rule.redirect);
    if (!isRedirectTarget(to))
      fail(
        pattern,
        `redirect must be a path starting with "/" or an absolute http(s) URL (got "${String(to)}")`,
      );
    if (!(REDIRECT_STATUSES as readonly number[]).includes(status))
      fail(
        pattern,
        `redirect.status must be one of ${REDIRECT_STATUSES.join(", ")} (got ${String(status)})`,
      );
    if (to.endsWith("/**") && !/^[^*]*\/\*\*$/.test(pattern))
      fail(
        pattern,
        `redirect to "${to}" keeps the rest of the path, so the pattern has to end with "/**" and have no other "*"`,
      );
  }

  if (rule.cors !== undefined) {
    try {
      validateCors(rule.cors);
    } catch (error) {
      fail(pattern, (error as Error).message);
    }
  }
}

const isVaryHeader = (name: unknown): name is string =>
  typeof name === "string" && isHeaderName(name);

function normalizeRedirect(redirect: string | RedirectRule): {
  to: string;
  status: number;
} {
  return typeof redirect === "string"
    ? { to: redirect, status: 307 }
    : { to: redirect?.to, status: redirect?.status ?? 307 };
}

/** The merged rule for a URL path (`/users/42`) */
export function matchRouteRules(
  rules: RouteRules,
  pathname: string,
): RouteRule {
  const merged: RouteRule = {};
  Object.keys(rules)
    .filter((pattern) => patternToRegExp(pattern).test(pathname))
    .sort((a, b) => a.length - b.length)
    .forEach((pattern) => {
      const { security, headers, cors, ...rest } = rules[pattern]!;
      Object.assign(merged, rest);
      // Security options are merged one by one, so a specific rule can change `csrf` and keep the broader rule's `csp`
      if (security) {
        const broader = merged.security?.requestHeaders;
        merged.security = { ...merged.security, ...security };
        // The header lists add up too: the specific rule decides only for the headers it lists
        if (broader)
          merged.security.requestHeaders = mergeRequestHeaders(
            resolveRequestHeaders(broader),
            resolveRequestHeaders(security.requestHeaders),
          );
      }
      // Headers too: a specific rule adds to the broader rule's headers (same name: the specific one wins)
      if (headers) merged.headers = { ...merged.headers, ...headers };
      if (cors !== undefined)
        merged.cors =
          typeof cors === "object" && typeof merged.cors === "object"
            ? { ...merged.cors, ...cors }
            : cors;
    });
  return merged;
}

/** Where a path is redirected to, from the most specific matching rule that has a `redirect` */
export function matchRedirect(
  rules: RouteRules,
  pathname: string,
): { to: string; status: number } | undefined {
  const pattern = Object.keys(rules)
    .filter(
      (candidate) =>
        rules[candidate]!.redirect !== undefined &&
        patternToRegExp(candidate).test(pathname),
    )
    .sort((a, b) => b.length - a.length)[0];
  if (pattern === undefined) return undefined;
  const { to, status } = normalizeRedirect(rules[pattern]!.redirect!);
  if (!to.endsWith("/**")) return { to, status };
  // `/blog/**` -> `/articles/**`: what followed the pattern's base is kept
  const rest = pathname.slice(pattern.length - "/**".length);
  // A visitor writes the rest, so with `to: "/**"` it must not turn the path into `//host`
  const target = (to.slice(0, -3) + rest).replace(/^\/{2,}/, "/");
  return { to: target || "/", status };
}

/** The routeRules without their server-only options, safe to send to the browser */
export function toPublicRouteRules(rules: RouteRules): RouteRules {
  return Object.fromEntries(
    Object.entries(rules).map(([pattern, { ssr, fetch }]) => [
      pattern,
      {
        ...(ssr !== undefined ? { ssr } : {}),
        ...(fetch !== undefined ? { fetch } : {}),
      },
    ]),
  );
}

/** The doofpi fetch mode of a URL path: the matching `routeRules` one, else the global default */
export function resolveFetchMode(
  defaultMode: FetchMode,
  rules: RouteRules | undefined,
  pathname: string,
): FetchMode {
  return (rules && matchRouteRules(rules, pathname).fetch) || defaultMode;
}

/** Whether `mode` is the default or set by any rule (e.g. whether the pfetch proxy is needed at all) */
export function usesFetchMode(
  defaultMode: FetchMode,
  rules: RouteRules | undefined,
  mode: FetchMode,
): boolean {
  return (
    defaultMode === mode ||
    Object.values(rules ?? {}).some((rule) => rule.fetch === mode)
  );
}

/** Whether the server renders this path (`false`: client-only shell) */
export function isServerRendered(
  ssr: boolean,
  rules: RouteRules | undefined,
  pathname: string,
): boolean {
  return ssr && (!rules || matchRouteRules(rules, pathname).ssr !== false);
}
