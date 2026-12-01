export const BUILD_PRESETS = [
  "node",
  "bun",
  "docker-node",
  "docker-bun",
  "cloudflare-worker",
  "cloudflare-pages",
  "github-pages",
] as const;

/**
 * - `node`: `.output/` runs with `noofpi start` or `node .output/server/start.mjs`
 * - `bun`: like `node`, served with `Bun.serve` (`bun .output/server/start.mjs`)
 * - `docker-node`: like `node`, plus `.output/Dockerfile` for a Node image
 * - `docker-bun`: like `bun`, plus `.output/Dockerfile` for a Bun image
 * - `cloudflare-worker`: one bundled Worker (`server/index.mjs`) with static assets, plus `wrangler.json`
 * - `cloudflare-pages`: `public/` with a bundled `_worker.js`, deployable with `wrangler pages deploy`
 * - `github-pages`: static files in `public/` (no server): `index.html`, a `404.html` client-router fallback and `.nojekyll`. A client-only SPA, or with `routeRules` `prerender` (`noofpi generate`) real HTML for the marked pages
 * - `cloudflare-pages` also takes `noofpi generate`: static files with `_headers` and `_redirects` instead of a Worker
 */
export type BuildPreset = (typeof BUILD_PRESETS)[number];

export function isCloudflarePreset(preset: BuildPreset): boolean {
  return preset === "cloudflare-worker" || preset === "cloudflare-pages";
}

/** Presets that are only files, so `noofpi generate` can target them */
export const STATIC_PRESETS = ["github-pages", "cloudflare-pages"] as const;
export type StaticPreset = (typeof STATIC_PRESETS)[number];

export const isStaticPreset = (preset: BuildPreset): preset is StaticPreset =>
  (STATIC_PRESETS as readonly string[]).includes(preset);

/** The preset of `noofpi generate`: the requested one, else the configured one when it is static, else GitHub Pages */
export function generatePreset(
  requested: BuildPreset | undefined,
  configured: BuildPreset,
): StaticPreset {
  const preset =
    requested ?? (isStaticPreset(configured) ? configured : "github-pages");
  if (!isStaticPreset(preset))
    throw new Error(
      `[noofpi] noofpi generate writes static files, so its preset must be ${STATIC_PRESETS.join(" or ")} (got "${preset}")`,
    );
  return preset;
}

export function assertBuildPreset(value: unknown, source: string): BuildPreset {
  if (!BUILD_PRESETS.includes(value as BuildPreset)) {
    throw new Error(
      `[noofpi] ${source} must be one of ${BUILD_PRESETS.join(", ")} (got "${String(value)}")`,
    );
  }
  return value as BuildPreset;
}
