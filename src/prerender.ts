import {
  isServerRendered,
  matchRouteRules,
  type RouteRules,
} from "./route-rules";

export interface PrerenderConfig {
  /** Pages to prerender besides the ones `routeRules` marks: URLs of dynamic pages that nothing links to (`/users/42`) */
  routes?: string[];
  /** Also prerender the pages that prerendered pages link to, when they are marked for prerendering. Default: `true` */
  crawlLinks?: boolean;
}

export interface ResolvedPrerender {
  routes: string[];
  crawlLinks: boolean;
}

const PATH = /^\/(?!\/)[^\s?#\\]*$/;

/** `/about/` -> `/about`: one URL per page */
export const normalizeRoute = (route: string) =>
  route.length > 1 ? route.replace(/\/+$/, "") || "/" : route;

export function resolvePrerender(
  input: PrerenderConfig = {},
): ResolvedPrerender {
  const routes = input.routes ?? [];
  if (!Array.isArray(routes))
    throw new Error("[noofpi] prerender.routes must be a list of URL paths");
  for (const route of routes)
    if (typeof route !== "string" || !PATH.test(route))
      throw new Error(
        `[noofpi] prerender.routes must be URL paths starting with "/", without a query or hash (got "${String(route)}")`,
      );
  if (input.crawlLinks !== undefined && typeof input.crawlLinks !== "boolean")
    throw new Error("[noofpi] prerender.crawlLinks must be a boolean");
  return {
    routes: routes.map(normalizeRoute),
    crawlLinks: input.crawlLinks ?? true,
  };
}

/** The file a static host serves for a route: `/` -> `index.html`, `/about` -> `about/index.html` */
export function routeToFile(route: string): string {
  const path = normalizeRoute(route).replace(/^\/+/, "");
  return path ? `${path}/index.html` : "index.html";
}

export interface PrerenderPlan {
  /** Whether the project names the pages to prerender (`prerender: true` rules or `prerender.routes`). Otherwise every page is */
  marked: boolean;
  /** The pages to start from: static pages (no params) and `prerender.routes` */
  seeds: string[];
  /** Whether a URL path is prerendered (also for the ones found by following links) */
  accepts(route: string): boolean;
}

/**
 * What to prerender. Pages are marked with `routeRules` (`{ "/blog/**": { prerender: true } }`) and `prerender.routes`.
 * When nothing is marked, every page that is not `prerender: false` is prerendered, so `noofpi generate` works without
 * any setup. Pages with `ssr: false` are never prerendered: they are client-only.
 */
export function planPrerender(options: {
  /** Route patterns of the pages (`/`, `/about`, `/users/:id`) */
  pages: string[];
  rules: RouteRules;
  routes: string[];
  ssr: boolean;
}): PrerenderPlan {
  const { pages, rules, ssr } = options;
  const explicit = new Set(options.routes);
  const marked =
    explicit.size > 0 ||
    Object.values(rules).some((rule) => rule.prerender === true);
  const accepts = (route: string) => {
    if (!isServerRendered(ssr, rules, route)) return false;
    if (explicit.has(normalizeRoute(route))) return true;
    const { prerender } = matchRouteRules(rules, route);
    return prerender === true || (!marked && prerender !== false);
  };
  const seeds = [
    ...new Set([
      ...pages.filter((page) => !page.includes(":")).map(normalizeRoute),
      ...explicit,
    ]),
  ]
    .filter(accepts)
    .sort();
  return { marked, seeds, accepts };
}

const ANCHOR = /<a\s[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

const decodeEntities = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'");

/** The same-site pages an HTML document links to (`<a href="/about">`), without query and hash, one per page */
export function extractLinks(html: string): string[] {
  const links = new Set<string>();
  for (const match of html.matchAll(ANCHOR)) {
    const href = decodeEntities(match[1] ?? match[2] ?? "").trim();
    if (!href.startsWith("/") || href.startsWith("//")) continue;
    const path = href.replace(/[?#].*$/, "");
    // Files (`/report.pdf`, `/favicon.ico`) are not pages
    if (!PATH.test(path) || /\.[a-z0-9]+$/i.test(path)) continue;
    links.add(normalizeRoute(path));
  }
  return [...links];
}
