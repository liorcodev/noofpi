import { serverRouteRules, type ResolvedNoofpiConfig } from "../config";
import { cacheControl } from "../server/cache";
import { REDIRECT_STATUSES } from "../route-rules";

/** A `**` pattern also matches its own path, which Cloudflare's `/x/*` does not: both get a line */
function cloudflarePaths(pattern: string): string[] | undefined {
  if (pattern.endsWith("/**")) {
    const base = pattern.slice(0, -3);
    if (base.includes("*")) return undefined;
    return base ? [base, `${base}/*`] : ["/*"];
  }
  return pattern.includes("*") ? undefined : [pattern];
}

/** The rules a static host cannot apply, for a warning at build time */
export function unsupportedStaticRules(
  config: ResolvedNoofpiConfig,
  preset: "github-pages" | "cloudflare-pages",
): string[] {
  const unsupported: string[] = [];
  for (const [pattern, rule] of Object.entries(serverRouteRules(config))) {
    const names: string[] = (["headers", "redirect", "cache"] as const).filter(
      (name) => rule[name] !== undefined && rule[name] !== false,
    );
    const cors = rule.cors !== undefined && rule.cors !== false;
    if (preset === "cloudflare-pages") {
      // `_headers` and `_redirects` have no way to say "one segment" or to keep a rest in the middle of a path
      if (!cloudflarePaths(pattern)) {
        for (const name of cors ? [...names, "cors"] : names)
          unsupported.push(`${pattern}: ${name} (pattern not supported)`);
        continue;
      }
      if (cors) unsupported.push(`${pattern}: cors`);
    } else
      for (const name of cors ? [...names, "cors"] : names)
        unsupported.push(`${pattern}: ${name}`);
  }
  return unsupported;
}

type HeaderBlocks = { path: string; headers: Record<string, string> }[];

function headerBlocks(config: ResolvedNoofpiConfig): HeaderBlocks {
  const blocks: HeaderBlocks = [];
  // What the server would add to every response (no CSP: its nonce is made per request)
  if (Object.keys(config.security.headers).length)
    blocks.push({ path: "/*", headers: config.security.headers });
  for (const [pattern, rule] of Object.entries(serverRouteRules(config))) {
    const paths = cloudflarePaths(pattern);
    const headers: Record<string, string> = {
      ...(rule.cache ? { "Cache-Control": cacheControl(rule.cache) } : {}),
      ...rule.headers,
    };
    if (!paths || !Object.keys(headers).length) continue;
    for (const path of paths) blocks.push({ path, headers });
  }
  return blocks;
}

/** Cloudflare Pages `_headers`: the security headers, and the `headers` and `cache` of `routeRules` */
export function headersFile(config: ResolvedNoofpiConfig): string {
  return headerBlocks(config)
    .map(
      ({ path, headers }) =>
        `${path}\n${Object.entries(headers)
          .map(([name, value]) => `  ${name}: ${value}`)
          .join("\n")}\n`,
    )
    .join("\n");
}

/** Cloudflare Pages `_redirects`, from the `redirect` of `routeRules` */
export function redirectsFile(config: ResolvedNoofpiConfig): string {
  const lines: string[] = [];
  for (const [pattern, rule] of Object.entries(serverRouteRules(config))) {
    const redirect = rule.redirect;
    const paths = redirect === undefined ? undefined : cloudflarePaths(pattern);
    if (redirect === undefined || !paths) continue;
    const { to, status } =
      typeof redirect === "string"
        ? { to: redirect, status: 307 as number }
        : { to: redirect.to, status: redirect.status ?? 307 };
    if (!(REDIRECT_STATUSES as readonly number[]).includes(status)) continue;
    const splat = to.endsWith("/**");
    for (const path of paths) {
      const target = splat
        ? path.endsWith("/*")
          ? `${to.slice(0, -3)}/:splat`
          : to.slice(0, -3) || "/"
        : to;
      lines.push(`${path} ${target} ${status}`);
    }
  }
  return lines.length ? lines.join("\n") + "\n" : "";
}
