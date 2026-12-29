import { afterEach, describe, expect, it, vi } from "vitest";
import { createHandler } from "../src/server/handler";
import {
  SSR_OUTLET,
  type RenderResult,
  type ServerConfig,
  type ServerModule,
  type StreamRenderResult,
} from "../src/server/types";

const template = `<html lang="en"><head><title>noofpi</title></head><body><div id="app">${SSR_OUTLET}</div></body></html>`;

const setup = (
  config: Partial<ServerConfig> = {},
  overrides: Partial<ServerModule> = {},
) => {
  let count = 0;
  const render = vi.fn(async (): Promise<RenderResult> => ({
    html: `<p>render ${++count}</p>`,
    status: 200,
  }));
  const mod: ServerModule = {
    config: {
      ssr: true,
      doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
      ...config,
    },
    render,
    ...overrides,
  };
  const handler = createHandler({
    load: async () => mod,
    getTemplate: async () => template,
    onError: () => {},
  });
  return { handler, render, mod };
};

const get = (path: string, init?: RequestInit) =>
  new Request("http://localhost" + path, init);

afterEach(() => vi.useRealTimers());

describe("routeRules redirect", () => {
  const { handler, render } = setup({
    routeRules: {
      "/old": { redirect: "/new" },
      "/blog/**": { redirect: { to: "/articles/**", status: 301 } },
      "/external": { redirect: "https://example.com/x" },
    },
  });

  it("redirects before anything renders, keeping the query", async () => {
    const response = await handler(get("/old?a=1"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/new?a=1");
    expect(render).not.toHaveBeenCalled();
  });

  it("keeps the rest of the path for ** targets", async () => {
    const response = await handler(get("/blog/2026/hello"));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/articles/2026/hello");
    expect((await handler(get("/blog"))).headers.get("location")).toBe(
      "/articles",
    );
  });

  it("redirects to another site", async () => {
    expect((await handler(get("/external"))).headers.get("location")).toBe(
      "https://example.com/x",
    );
  });
});

describe("routeRules headers", () => {
  it("sets headers on pages, overriding the security defaults, and merges rules", async () => {
    const { handler } = setup({
      security: { headers: { "X-Frame-Options": "SAMEORIGIN" } },
      routeRules: {
        "/**": { headers: { "X-Site": "all", "X-Frame-Options": "DENY" } },
        "/docs/**": { headers: { "X-Docs": "yes" } },
      },
    });
    const page = await handler(get("/docs/intro"));
    expect(page.headers.get("x-site")).toBe("all");
    expect(page.headers.get("x-docs")).toBe("yes");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect((await handler(get("/other"))).headers.get("x-docs")).toBeNull();
  });
});

describe("routeRules cors", () => {
  const { handler, render } = setup(
    {
      routeRules: {
        "/api/**": {
          cors: { origin: ["https://app.test"], credentials: true, maxAge: 60 },
        },
      },
    },
    {
      middleware: [
        async ({ url }, next) =>
          url.pathname.startsWith("/api/") ? new Response("{}") : next(),
      ],
    },
  );

  it("answers a preflight without running middleware or rendering", async () => {
    const response = await handler(
      get("/api/x", {
        method: "OPTIONS",
        headers: {
          origin: "https://app.test",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "https://app.test",
    );
    expect(response.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
    expect(response.headers.get("access-control-allow-methods")).toContain(
      "POST",
    );
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type",
    );
    expect(response.headers.get("access-control-max-age")).toBe("60");
  });

  it("adds the headers to the response for an allowed origin only", async () => {
    const allowed = await handler(
      get("/api/x", { headers: { origin: "https://app.test" } }),
    );
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "https://app.test",
    );
    expect(allowed.headers.get("vary")).toContain("Origin");
    const denied = await handler(
      get("/api/x", { headers: { origin: "https://evil.test" } }),
    );
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
    expect(render).not.toHaveBeenCalled();
  });
});

describe("routeRules cache", () => {
  const rules = { "/cached": { cache: { maxAge: 10, swr: 30 } } } as const;
  const text = async (response: Response) => response.text();

  it("serves a fresh page from the cache without rendering again", async () => {
    const { handler, render } = setup({ routeRules: rules });
    const first = await handler(get("/cached"));
    expect(first.headers.get("x-noofpi-cache")).toBe("MISS");
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=10, stale-while-revalidate=30",
    );
    expect(await text(first)).toContain("render 1");
    const second = await handler(get("/cached"));
    expect(second.headers.get("x-noofpi-cache")).toBe("HIT");
    expect(await text(second)).toContain("render 1");
    expect(render).toHaveBeenCalledOnce();
  });

  it("keeps a separate page per origin", async () => {
    const { handler } = setup({ routeRules: rules });
    await handler(get("/cached"));
    const other = await handler(new Request("http://other.test/cached"));
    expect(other.headers.get("x-noofpi-cache")).toBe("MISS");
    expect(await text(other)).toContain("render 2");
  });

  it("serves a stale page at once and refreshes it in the background", async () => {
    vi.useFakeTimers();
    const { handler, render } = setup({ routeRules: rules });
    await handler(get("/cached"));
    vi.advanceTimersByTime(15_000);
    const waiting: Promise<unknown>[] = [];
    const stale = await handler(get("/cached"), undefined, {
      waitUntil: (promise) => void waiting.push(promise),
    });
    expect(stale.headers.get("x-noofpi-cache")).toBe("STALE");
    expect(await text(stale)).toContain("render 1");
    await Promise.all(waiting);
    expect(render).toHaveBeenCalledTimes(2);
    const refreshed = await handler(get("/cached"));
    expect(refreshed.headers.get("x-noofpi-cache")).toBe("HIT");
    expect(await text(refreshed)).toContain("render 2");
  });

  it("renders again once the stale window has passed", async () => {
    vi.useFakeTimers();
    const { handler } = setup({ routeRules: rules });
    await handler(get("/cached"));
    vi.advanceTimersByTime(41_000);
    const response = await handler(get("/cached"));
    expect(response.headers.get("x-noofpi-cache")).toBe("MISS");
    expect(await text(response)).toContain("render 2");
  });

  it("renders once for concurrent requests", async () => {
    const { handler, render } = setup({ routeRules: rules });
    await Promise.all([handler(get("/cached")), handler(get("/cached"))]);
    expect(render).toHaveBeenCalledOnce();
  });

  it("keeps entries apart by the vary headers", async () => {
    const { handler, render } = setup({
      routeRules: {
        "/cached": { cache: { maxAge: 10, vary: ["accept-language"] } },
      },
    });
    await handler(get("/cached", { headers: { "accept-language": "en" } }));
    await handler(get("/cached", { headers: { "accept-language": "he" } }));
    const again = await handler(
      get("/cached", { headers: { "accept-language": "en" } }),
    );
    expect(again.headers.get("x-noofpi-cache")).toBe("HIT");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("does not share a page rendered with a visitor's cookie or authorization", async () => {
    const { handler, render } = setup({ routeRules: rules });
    for (const headers of [
      { cookie: "auth=alice" },
      { authorization: "Bearer alice" },
    ] as Record<string, string>[]) {
      const response = await handler(get("/cached", { headers }));
      expect(response.headers.get("x-noofpi-cache")).toBe("BYPASS");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    const stranger = await handler(get("/cached"));
    expect(stranger.headers.get("x-noofpi-cache")).toBe("MISS");
    expect(render).toHaveBeenCalledTimes(3);
  });

  it("caches per value of a cookie that vary lists", async () => {
    const { handler } = setup({
      routeRules: { "/cached": { cache: { maxAge: 10, vary: ["Cookie"] } } },
    });
    const ask = async (cookie: string) =>
      (await handler(get("/cached", { headers: { cookie } }))).headers.get(
        "x-noofpi-cache",
      );
    expect(await ask("theme=dark")).toBe("MISS");
    expect(await ask("theme=dark")).toBe("HIT");
    expect(await ask("theme=light")).toBe("MISS");
  });

  it("keeps CDNs away from a page that varies by cookie", async () => {
    for (const server of [true, false]) {
      const { handler } = setup({
        routeRules: {
          "/cached": { cache: { maxAge: 10, vary: ["Cookie"], server } },
        },
      });
      const response = await handler(
        get("/cached", { headers: { cookie: "auth=alice" } }),
      );
      expect(response.headers.get("cache-control")).toBe("private, max-age=10");
      expect(response.headers.get("vary")).toBe("Cookie");
    }
  });

  it("never stores a page that sets a cookie or is not a success", async () => {
    const { handler, render } = setup(
      { routeRules: rules },
      {
        render: vi.fn(async (_url, ctx) => {
          ctx.cookies.set("seen", "1");
          return { html: "x", status: 200 };
        }),
      },
    );
    const response = await handler(get("/cached"));
    expect(response.headers.get("x-noofpi-cache")).toBe("BYPASS");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await handler(get("/cached"));
    expect(render).not.toHaveBeenCalled();
    const missing = setup({ routeRules: rules });
    missing.mod.render = vi.fn(async () => ({ html: "nf", status: 404 }));
    await missing.handler(get("/cached"));
    await missing.handler(get("/cached"));
    expect(missing.mod.render).toHaveBeenCalledTimes(2);
  });

  it("only sends Cache-Control with server: false", async () => {
    const { handler, render } = setup({
      routeRules: { "/cached": { cache: { maxAge: 5, server: false } } },
    });
    const response = await handler(get("/cached"));
    expect(response.headers.get("cache-control")).toBe("public, max-age=5");
    await handler(get("/cached"));
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("is ignored for pages with a CSP nonce", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { handler, render } = setup({
      routeRules: rules,
      security: {
        csp: { directives: { "script-src": ["'self'", "'nonce'"] } },
      } as never,
    });
    await handler(get("/cached"));
    await handler(get("/cached"));
    expect(render).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("streaming", () => {
  const encoder = new TextEncoder();
  const stream = (
    chunks: string[],
    finish: StreamRenderResult["finish"],
    failAfter?: Error,
  ): StreamRenderResult => {
    let index = 0;
    return {
      status: 200,
      head: {
        title: "early",
        meta: [],
        link: [],
        htmlAttrs: { lang: "en" },
        bodyAttrs: {},
      },
      body: new ReadableStream({
        async pull(controller) {
          await Promise.resolve();
          if (index < chunks.length)
            controller.enqueue(encoder.encode(chunks[index++]));
          else if (failAfter) controller.error(failAfter);
          else controller.close();
        },
      }),
      finish,
    };
  };
  const finishWith =
    (state: Record<string, unknown> = { k: 1 }) =>
    () => ({
      payload: { data: {}, errors: {}, state },
      head: {
        title: "late",
        meta: [],
        link: [],
        htmlAttrs: { lang: "en" },
        bodyAttrs: {},
      },
    });

  it("sends the shell first, then the markup, then the payload", async () => {
    const renderStream = vi.fn(async () =>
      stream(["<p>a</p>", "<p>b</p>"], finishWith()),
    );
    const { handler, render } = setup({ streaming: true }, { renderStream });
    const response = await handler(get("/"));
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain("<title>early</title>");
    expect(first.endsWith('<div id="app">')).toBe(true);
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value);
    }
    expect(rest.startsWith("<p>a</p><p>b</p></div>")).toBe(true);
    expect(rest).toContain('"state":{"k":1}');
    expect(rest.endsWith("</body></html>")).toBe(true);
    expect(render).not.toHaveBeenCalled();
  });

  it("is chosen per route and by default", async () => {
    const renderStream = vi.fn(async () => stream(["x"], finishWith()));
    const { handler, render } = setup(
      { routeRules: { "/slow": { stream: true } } },
      { renderStream },
    );
    await (await handler(get("/slow"))).text();
    expect(renderStream).toHaveBeenCalledOnce();
    await handler(get("/fast"));
    expect(render).toHaveBeenCalledOnce();
    const off = setup(
      { streaming: true, routeRules: { "/whole": { stream: false } } },
      { renderStream },
    );
    await off.handler(get("/whole"));
    expect(off.render).toHaveBeenCalledOnce();
  });

  it("renders the whole page for crawlers", async () => {
    const renderStream = vi.fn(async () => stream(["x"], finishWith()));
    const { handler, render } = setup({ streaming: true }, { renderStream });
    await handler(get("/", { headers: { "user-agent": "Googlebot/2.1" } }));
    expect(renderStream).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledOnce();
  });

  it("answers a redirect or error page of renderStream like render", async () => {
    const { handler } = setup(
      { streaming: true },
      {
        renderStream: async () => ({ html: "", status: 302, redirect: "/to" }),
      },
    );
    const response = await handler(get("/"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/to");
  });

  it("reports a failure while streaming and hands the error to the browser", async () => {
    const onError = vi.fn();
    const renderStream = async () =>
      stream(["<p>a</p>"], finishWith(), new Error("boom"));
    const mod: ServerModule = {
      config: {
        ssr: true,
        streaming: true,
        doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
      },
      renderStream,
    };
    const handler = createHandler({
      load: async () => mod,
      getTemplate: async () => template,
      onError,
    });
    const html = await (await handler(get("/"))).text();
    expect(html).toContain("<p>a</p>");
    expect(html).toContain('"statusCode":500');
    expect(html).not.toContain("boom");
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("prerender mode", () => {
  it("renders without streaming, caching or a CSP", async () => {
    const renderStream = vi.fn();
    const { mod, render } = setup(
      {
        streaming: true,
        routeRules: { "/": { cache: { maxAge: 10 } } },
        security: {
          csp: { directives: { "script-src": ["'self'", "'nonce'"] } },
        } as never,
      },
      { renderStream },
    );
    const handler = createHandler({
      load: async () => mod,
      getTemplate: async () => template,
      prerender: true,
    });
    const response = await handler(get("/"));
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-noofpi-cache")).toBeNull();
    expect(await response.text()).not.toContain("nonce");
    expect(render).toHaveBeenCalledOnce();
    expect(renderStream).not.toHaveBeenCalled();
  });
});
