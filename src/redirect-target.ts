/**
 * Where a guard sends a visitor: a path (`/signin`), an absolute `http(s)` URL, or `{ to, external: true }` for a path
 * that is not a page of the app (`/billing`) and has to be loaded as a whole page, like an `<a href>`
 */
export type RedirectTarget = string | { to: string; external?: boolean };

const ABSOLUTE_URL = /^https?:\/\//i;

/**
 * A path inside this app, for values a visitor controls (`?redirect=`). Browsers read `//host` and `/\host` as another
 * site, and drop tabs and newlines first, so `\` and control characters are refused anywhere
 */
export function isLocalPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !/[\\\x00-\x1f\x7f]/.test(value)
  );
}

/** An app path (`/signin`, never `//host`) or an absolute `http(s)` URL */
export function isRedirectTarget(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ((value.startsWith("/") && !value.startsWith("//")) ||
      ABSOLUTE_URL.test(value))
  );
}

/** `external` is `true` for an absolute URL and for `{ to, external: true }` */
export function parseRedirectTarget(
  name: string,
  target: RedirectTarget,
): { to: string; external: boolean } {
  const to = typeof target === "string" ? target : target?.to;
  if (!isRedirectTarget(to))
    throw new Error(
      `[noofpi] ${name} must be a path starting with "/" or an absolute http(s) URL (got "${String(to)}")`,
    );
  return {
    to,
    external:
      ABSOLUTE_URL.test(to) ||
      (typeof target === "object" && target.external === true),
  };
}

/** The target with the page the visitor wanted in a query parameter: `/signin?redirect=/dashboard` */
export function withRedirectParam(
  to: string,
  param: string,
  wanted: string,
): string {
  if (ABSOLUTE_URL.test(to)) {
    const url = new URL(to);
    url.searchParams.set(param, wanted);
    return url.href;
  }
  const hash = to.indexOf("#");
  const base = hash === -1 ? to : to.slice(0, hash);
  const suffix = hash === -1 ? "" : to.slice(hash);
  const query = `${param}=${encodeURIComponent(wanted)}`;
  return `${base}${base.includes("?") ? "&" : "?"}${query}${suffix}`;
}
