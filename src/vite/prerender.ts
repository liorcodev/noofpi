import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ResolvedNoofpiConfig } from "../config";
import { extractLinks, planPrerender, routeToFile } from "../prerender";
import { createHandler } from "../server/handler";
import { PROXY_PREFIX, type ServerModule } from "../server/types";

export interface PrerenderResult {
  /** The routes written to files */
  written: string[];
  /** Pages that could not be prerendered but did not have to be (found by following links, or everything was prerendered by default) */
  skipped: { route: string; reason: string }[];
}

/** The origin the pages are rendered for: the site's own when it is configured, so absolute URLs made while rendering fit */
export function prerenderOrigin(config: ResolvedNoofpiConfig): string {
  if (config.seo.siteUrl) return new URL(config.seo.siteUrl).origin;
  const host = config.security.allowedHosts?.find(
    (entry) => !entry.startsWith("*."),
  );
  return `http://${host ?? "localhost"}`;
}

/** Why a response is not a page to write, or `undefined` when it is */
function problemOf(
  response: Response,
  reported: unknown[],
): string | undefined {
  const isHtml = response.headers.get("content-type")?.includes("text/html");
  if (response.status >= 300 && response.status < 400)
    return `redirects to ${response.headers.get("location")}`;
  if (!isHtml || response.status !== 200) return `answered ${response.status}`;
  if (reported.length) {
    const [first] = reported;
    return `failed to render: ${first instanceof Error ? first.message : String(first)}`;
  }
  return undefined;
}

/**
 * Renders the pages the config marks (and the ones they link to) with the server handler and writes
 * `<route>/index.html` files into `publicDir`. A page that was named (`prerender: true`, `prerender.routes`) and fails
 * stops the build; one found by following links, or prerendered by default, is skipped and reported.
 */
export async function prerenderPages(options: {
  mod: ServerModule;
  /** The HTML shell with its outlet, as the client build wrote it */
  template: string;
  config: ResolvedNoofpiConfig;
  /** Route patterns of the pages (`/`, `/users/:id`) */
  pages: string[];
  publicDir: string;
  log?: (message: string) => void;
}): Promise<PrerenderResult> {
  const { mod, template, config, pages, publicDir, log } = options;
  const plan = planPrerender({
    pages,
    rules: config.routeRules,
    routes: config.prerender.routes,
    ssr: config.ssr,
  });
  const origin = prerenderOrigin(config);
  let reported: unknown[] = [];
  const handler = createHandler({
    load: async () => mod,
    getTemplate: async () => template,
    prerender: true,
    onError: (error) => reported.push(error),
  });

  const result: PrerenderResult = { written: [], skipped: [] };
  const queue = plan.seeds.map((route) => ({ route, named: plan.marked }));
  const seen = new Set(queue.map((entry) => entry.route));
  const root = config.doofpi.root;
  const isApi = (route: string) =>
    route.startsWith(PROXY_PREFIX + "/") ||
    route === root ||
    route.startsWith(root + "/") ||
    route.startsWith(root + ".");

  for (let next = queue.shift(); next; next = queue.shift()) {
    const { route, named } = next;
    reported = [];
    const response = await handler(
      new Request(origin + route, { headers: { accept: "text/html" } }),
    );
    const problem = problemOf(response, reported);
    if (problem) {
      if (named)
        throw new Error(
          `[noofpi] Could not prerender ${route}: it ${problem}. Fix it or set routeRules["${route}"].prerender to false`,
        );
      result.skipped.push({ route, reason: problem });
      continue;
    }
    const html = await response.text();
    const file = path.join(publicDir, routeToFile(route));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, html);
    result.written.push(route);
    log?.(
      `  ${route} -> ${path.relative(publicDir, file).replace(/\\/g, "/")}`,
    );

    if (!config.prerender.crawlLinks) continue;
    for (const link of extractLinks(html)) {
      if (seen.has(link) || isApi(link) || !plan.accepts(link)) continue;
      seen.add(link);
      queue.push({ route: link, named: false });
    }
  }
  return result;
}
