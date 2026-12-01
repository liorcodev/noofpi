import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generatePreset } from "../src/build-preset";
import { parseCliArgs } from "../src/cli-args";
import { resolveConfig, type NoofpiConfig } from "../src/config";
import {
  extractLinks,
  planPrerender,
  resolvePrerender,
  routeToFile,
} from "../src/prerender";
import { SSR_OUTLET, type ServerModule } from "../src/server/types";
import { prerenderPages } from "../src/vite/prerender";
import { finishPresetBuild } from "../src/vite/presets";
import {
  headersFile,
  redirectsFile,
  unsupportedStaticRules,
} from "../src/vite/static-files";

describe("routeToFile", () => {
  it("writes pages as directory indexes", () => {
    expect(routeToFile("/")).toBe("index.html");
    expect(routeToFile("/about")).toBe("about/index.html");
    expect(routeToFile("/blog/post/")).toBe("blog/post/index.html");
  });
});

describe("extractLinks", () => {
  it("finds same-site page links only", () => {
    const html = `
      <a href="/about">a</a> <a class="x" href='/blog/post/?x=1#top'>b</a>
      <a href="/search?q=a&amp;b=1">c</a>
      <a href="https://example.com/x">d</a> <a href="//cdn.test/x">e</a>
      <a href="/files/report.pdf">f</a> <a href="#top">g</a> <a href="rel/path">h</a>
      <link href="/style.css"> <a href="/about/">dup</a>`;
    expect(extractLinks(html)).toEqual(["/about", "/blog/post", "/search"]);
  });
});

describe("resolvePrerender", () => {
  it("defaults and validates", () => {
    expect(resolvePrerender()).toEqual({ routes: [], crawlLinks: true });
    expect(resolvePrerender({ routes: ["/users/1/"] }).routes).toEqual([
      "/users/1",
    ]);
    for (const route of ["users", "//x", "/a?b=1", "/a#b"])
      expect(() => resolvePrerender({ routes: [route] })).toThrow(
        "prerender.routes",
      );
  });
});

describe("planPrerender", () => {
  const pages = ["/", "/about", "/blog/:slug", "/admin", "/crash"];

  it("prerenders every static page when nothing is marked", () => {
    const plan = planPrerender({
      pages,
      rules: { "/crash": { prerender: false }, "/admin": { ssr: false } },
      routes: [],
      ssr: true,
    });
    expect(plan.marked).toBe(false);
    expect(plan.seeds).toEqual(["/", "/about"]);
    // Pages found by links are prerendered too, dynamic ones included
    expect(plan.accepts("/blog/hello")).toBe(true);
    expect(plan.accepts("/crash")).toBe(false);
    expect(plan.accepts("/admin")).toBe(false);
  });

  it("only prerenders what is marked, with rules and explicit routes", () => {
    const plan = planPrerender({
      pages,
      rules: { "/about": { prerender: true }, "/blog/*": { prerender: true } },
      routes: ["/users/42"],
      ssr: true,
    });
    expect(plan.marked).toBe(true);
    expect(plan.seeds).toEqual(["/about", "/users/42"]);
    expect(plan.accepts("/blog/hello")).toBe(true);
    expect(plan.accepts("/")).toBe(false);
  });
});

describe("generatePreset and the generate command", () => {
  it("uses a static preset, github-pages when the configured one is not", () => {
    expect(generatePreset(undefined, "node")).toBe("github-pages");
    expect(generatePreset(undefined, "cloudflare-pages")).toBe(
      "cloudflare-pages",
    );
    expect(generatePreset("cloudflare-pages", "github-pages")).toBe(
      "cloudflare-pages",
    );
    expect(() => generatePreset("node", "node")).toThrow("static files");
  });

  it("is a command", () => {
    expect(
      parseCliArgs(["generate", "--preset", "github-pages"]),
    ).toMatchObject({
      command: "generate",
      preset: "github-pages",
    });
  });
});

describe("static host files", () => {
  const config = (input: NoofpiConfig) => resolveConfig(input);

  it("writes _headers with the security headers, headers and cache rules", () => {
    const file = headersFile(
      config({
        security: {
          headers: {
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": false,
          },
        },
        routeRules: {
          "/docs/**": {
            headers: { "X-Docs": "1" },
            cache: { maxAge: 60, swr: 5 },
          },
        },
      }),
    );
    expect(file).toContain("/*\n  X-Content-Type-Options: nosniff");
    expect(file).toContain("  Referrer-Policy: no-referrer");
    expect(file).not.toContain("X-Frame-Options");
    expect(file).toContain(
      "/docs\n  Cache-Control: public, max-age=60, stale-while-revalidate=5\n  X-Docs: 1",
    );
    expect(file).toContain("/docs/*\n  Cache-Control");
  });

  it("writes _redirects, with the rest of the path for ** rules", () => {
    expect(
      redirectsFile(
        config({
          routeRules: {
            "/old": { redirect: "/new" },
            "/blog/**": { redirect: { to: "/articles/**", status: 301 } },
            "/x/*/y": { redirect: "/z" },
          },
        }),
      ),
    ).toBe(
      "/old /new 307\n/blog /articles 301\n/blog/* /articles/:splat 301\n",
    );
  });

  it("lists what a host cannot apply", () => {
    const rules = config({
      routeRules: {
        "/api/**": { cors: true, headers: { A: "1" } },
        "/x/*/y": { redirect: "/z" },
      },
    });
    expect(unsupportedStaticRules(rules, "github-pages")).toEqual([
      "/api/**: headers",
      "/api/**: cors",
      "/x/*/y: redirect",
    ]);
    expect(unsupportedStaticRules(rules, "cloudflare-pages")).toEqual([
      "/api/**: cors",
      "/x/*/y: redirect (pattern not supported)",
    ]);
  });
});

describe("finishPresetBuild generated cloudflare-pages", () => {
  it("writes the shell, _headers and _redirects instead of a worker", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "noofpi-generated-"));
    try {
      await mkdir(path.join(root, ".output/public"), { recursive: true });
      await writeFile(
        path.join(root, ".output/public/index.html"),
        `<html><head></head><body><div id="app">${SSR_OUTLET}</div></body></html>`,
      );
      await finishPresetBuild(
        root,
        resolveConfig({
          routeRules: { "/old": { redirect: "/new" } },
        }),
        "cloudflare-pages",
        { generated: true },
      );
      const read = (file: string) =>
        readFile(path.join(root, ".output/public", file), "utf-8");
      expect(await read("index.html")).toContain('<div id="app"></div>');
      expect(await read("404.html")).toContain('<div id="app"></div>');
      expect(await read("_redirects")).toBe("/old /new 307\n");
      expect(await read("_headers")).toContain("X-Content-Type-Options");
      expect(existsSync(path.join(root, ".output/public/_routes.json"))).toBe(
        false,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("prerenderPages", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "noofpi-prerender-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const template = `<html><head><title>t</title></head><body><div id="app">${SSR_OUTLET}</div></body></html>`;
  const site: Record<string, { html: string; status?: number }> = {
    "/": {
      html: '<a href="/about">about</a> <a href="/blog/one">one</a> <a href="/broken">x</a>',
    },
    "/about": { html: "<h1>about</h1>" },
    "/blog/one": { html: '<a href="/">home</a>' },
    "/broken": { html: "oops", status: 500 },
  };
  const moduleOf = (overrides: Partial<ServerModule> = {}): ServerModule => ({
    config: {
      ssr: true,
      doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
    },
    render: vi.fn(async (url: string) => {
      const page = site[url] ?? { html: "nf", status: 404 };
      return { html: page.html, status: page.status ?? 200 };
    }),
    ...overrides,
  });
  const run = (
    input: NoofpiConfig,
    pages = ["/", "/about", "/blog/:slug", "/broken"],
  ) =>
    prerenderPages({
      mod: moduleOf(),
      template,
      config: resolveConfig(input),
      pages,
      publicDir: dir,
    });

  it("writes the marked pages and the marked pages they link to", async () => {
    const result = await run({
      routeRules: {
        "/": { prerender: true },
        "/blog/*": { prerender: true },
      },
    });
    expect(result.written.sort()).toEqual(["/", "/blog/one"]);
    expect(
      await readFile(path.join(dir, "blog/one/index.html"), "utf-8"),
    ).toContain('<div id="app"><a href="/">home</a></div>');
    expect(existsSync(path.join(dir, "about/index.html"))).toBe(false);
  });

  it("prerenders everything by default and skips what fails instead of stopping", async () => {
    const result = await run({});
    expect(result.written.sort()).toEqual(["/", "/about", "/blog/one"]);
    expect(result.skipped).toEqual([
      { route: "/broken", reason: "answered 500" },
    ]);
  });

  it("stops the build when a page that was named fails", async () => {
    await expect(
      run({ routeRules: { "/broken": { prerender: true } } }),
    ).rejects.toThrow("Could not prerender /broken");
  });

  it("does not follow links when crawlLinks is off", async () => {
    const result = await run({
      prerender: { crawlLinks: false },
      routeRules: {
        "/": { prerender: true },
        "/blog/*": { prerender: true },
      },
    });
    expect(result.written).toEqual(["/"]);
  });
});
