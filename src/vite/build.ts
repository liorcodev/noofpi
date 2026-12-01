import { existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import type { BuildPreset, StaticPreset } from "../build-preset";
import { generatePreset } from "../build-preset";
import type { ResolvedNoofpiConfig } from "../config";
import { usesFetchMode } from "../route-rules";
import { filePathToRoute } from "../runtime/routes";
import { resolveFonts } from "../fonts";
import type { ServerModule } from "../server/types";
import { createViteConfig } from "./config";
import { scanPages } from "./layouts";
import { prerenderPages } from "./prerender";
import { finishPresetBuild, OUTPUT_DIR } from "./presets";
import { unsupportedStaticRules } from "./static-files";

/** Whether the config names pages to prerender (`prerender: true` rules or `prerender.routes`) */
export function hasPrerenderRules(config: ResolvedNoofpiConfig): boolean {
  return (
    config.prerender.routes.length > 0 ||
    Object.values(config.routeRules).some((rule) => rule.prerender === true)
  );
}

/** Static hosting only serves files: no local or proxied doofpi API, and server fetching has nothing to talk to */
function assertNoServerFetch(
  root: string,
  config: ResolvedNoofpiConfig,
  what: string,
): void {
  const { fetch } = config.doofpi;
  for (const mode of ["lfetch", "pfetch", "sfetch"] as const) {
    if (!usesFetchMode(fetch, config.routeRules, mode)) continue;
    // `lfetch` is the default: it only matters when the project has a local API to call
    if (mode === "lfetch" && !existsSync(path.join(root, "server/doofpi.ts")))
      continue;
    throw new Error(
      `[noofpi] ${what} has no server, so doofpi fetch "${mode}" cannot be used (use "dfetch")`,
    );
  }
}

export async function buildApp(
  root: string,
  resolved: ResolvedNoofpiConfig,
  preset: BuildPreset = resolved.build.preset,
  options: { generate?: boolean } = {},
): Promise<void> {
  const config = { ...resolved, build: { ...resolved.build, preset } };
  // A GitHub Pages build of a project that names pages to prerender is a generated one
  const generate =
    options.generate ||
    (preset === "github-pages" && hasPrerenderRules(resolved));
  if (generate) {
    const target = generatePreset(preset, preset);
    if (!config.ssr)
      throw new Error(
        "[noofpi] Prerendering needs server rendering: remove ssr: false from the config",
      );
    assertNoServerFetch(root, config, `The ${target} static build`);
    await generateApp(root, config, target);
    return;
  }

  const isStatic = preset === "github-pages";
  if (isStatic) {
    assertNoServerFetch(root, config, "The github-pages preset");
    config.ssr = false;
  } else if (hasPrerenderRules(resolved)) {
    console.log(
      `\nnoofpi: prerender rules are only used by \`noofpi generate\` (the ${preset} preset renders pages when they are requested)`,
    );
  }
  const fonts = await resolveFonts(root, config);
  // Files of another preset's earlier build (wrangler.json, Dockerfile, server/) must not linger
  await rm(path.join(root, OUTPUT_DIR), { recursive: true, force: true });
  console.log(`\nnoofpi: building client (preset: ${preset})...`);
  await build(createViteConfig(root, config, "client", fonts));
  if (!isStatic) {
    console.log("\nnoofpi: building server...");
    await build(createViteConfig(root, config, "server", fonts));
  }
  const next = await finishPresetBuild(root, config, preset);
  console.log(`\nnoofpi: build complete -> .output/ (${next})\n`);
}

/**
 * `noofpi generate`: builds the client, builds the server only to render with it, writes the prerendered pages as
 * HTML files next to the client build and drops the server again. What is left is static files.
 */
async function generateApp(
  root: string,
  config: ResolvedNoofpiConfig,
  preset: StaticPreset,
): Promise<void> {
  const outDir = path.join(root, OUTPUT_DIR);
  const fonts = await resolveFonts(root, config);
  await rm(outDir, { recursive: true, force: true });
  console.log(`\nnoofpi: building client (preset: ${preset}, generate)...`);
  await build(createViteConfig(root, config, "client", fonts));
  console.log("\nnoofpi: building the server to prerender with...");
  await build(
    createViteConfig(
      root,
      { ...config, build: { ...config.build, preset: "node" } },
      "server",
      fonts,
    ),
  );

  const publicDir = path.join(outDir, "public");
  // Read before the shell is finished: prerendering needs it with its outlet
  const template = readFileSync(path.join(publicDir, "index.html"), "utf-8");
  const next = await finishPresetBuild(root, config, preset, {
    generated: true,
  });

  const mod = (await import(
    pathToFileURL(path.join(outDir, "server/index.mjs")).href
  )) as ServerModule;
  console.log("\nnoofpi: prerendering pages...");
  const { written, skipped } = await prerenderPages({
    mod,
    template,
    config,
    pages: Object.keys(scanPages(root, () => true)).map(filePathToRoute),
    publicDir,
    log: console.log,
  });
  await rm(path.join(outDir, "server"), { recursive: true, force: true });

  for (const { route, reason } of skipped)
    console.warn(`noofpi: skipped ${route}: it ${reason}`);
  for (const rule of unsupportedStaticRules(config, preset))
    console.warn(`noofpi: ${preset} cannot apply routeRules ${rule}`);
  console.log(
    `\nnoofpi: generated ${written.length} page${written.length === 1 ? "" : "s"} -> .output/public (${next})\n`,
  );
}
