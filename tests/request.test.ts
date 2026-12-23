import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { resolveConfig, toServerConfig } from "../src/config";
import {
  REQUEST_KEY,
  useRequest,
  useRequestHeaders,
  useRequestURL,
} from "../src/runtime/request";
import { createHandler } from "../src/server/handler";
import {
  SSR_OUTLET,
  type RenderContext,
  type ServerModule,
} from "../src/server/types";
import type { NoofpiConfig } from "../src/config";

/** What rendering `path` receives under `config` */
async function renderContext(
  config: NoofpiConfig,
  path: string,
  headers: Record<string, string>,
): Promise<RenderContext> {
  let seen: RenderContext | undefined;
  const mod: ServerModule = {
    config: toServerConfig(resolveConfig(config)),
    render: async (_url, context) => {
      seen = context;
      return { html: "", status: 200 };
    },
  };
  const handler = createHandler({
    load: async () => mod,
    getTemplate: async () => SSR_OUTLET,
  });
  await handler(new Request("http://localhost" + path, { headers }));
  return seen!;
}

const sent = {
  cookie: "a=1",
  authorization: "Bearer x",
  "user-agent": "vitest",
  "x-internal": "secret",
};

const visible = async (config: NoofpiConfig, path = "/") =>
  Object.keys((await renderContext(config, path, sent)).requestHeaders!).sort();

describe("security.requestHeaders", () => {
  it("hides cookie and authorization by default, and gives the whole request", async () => {
    const context = await renderContext({}, "/a?b=1", sent);
    expect(context.requestHeaders).toEqual({
      "user-agent": "vitest",
      "x-internal": "secret",
    });
    expect(context.request?.url).toBe("http://localhost/a?b=1");
    expect(context.request?.headers.get("cookie")).toBe("a=1");
  });

  it("adds block to the defaults, and allow wins", async () => {
    expect(
      await visible({
        security: { requestHeaders: { block: ["X-Internal"] } },
      }),
    ).toEqual(["user-agent"]);
    expect(
      await visible({
        security: {
          requestHeaders: { block: ["*"], allow: ["User-Agent"] },
        },
      }),
    ).toEqual(["user-agent"]);
    expect(
      await visible({
        security: { requestHeaders: { allow: ["authorization"] } },
      }),
    ).toEqual(["authorization", "user-agent", "x-internal"]);
  });

  it("applies route lists on top of the global ones, the more specific rule last", async () => {
    const config: NoofpiConfig = {
      security: {
        requestHeaders: { block: ["x-internal"], allow: ["authorization"] },
      },
      routeRules: {
        "/a/**": {
          security: { requestHeaders: { block: ["user-agent"] } },
        },
        "/a/internal": {
          security: { requestHeaders: { allow: ["x-internal"] } },
        },
        "/none": { security: { requestHeaders: { block: ["*"] } } },
      },
    };
    expect(await visible(config, "/a")).toEqual(["authorization"]);
    expect(await visible(config, "/a/internal")).toEqual([
      "authorization",
      "x-internal",
    ]);
    expect(await visible(config, "/none")).toEqual([]);
    expect(await visible(config)).toEqual(["authorization", "user-agent"]);
  });

  it("rejects names that would hide nothing", () => {
    expect(() =>
      resolveConfig({ security: { requestHeaders: { block: ["x-*"] } } }),
    ).toThrow("not a header name");
    expect(() =>
      resolveConfig({
        routeRules: {
          "/a": { security: { requestHeaders: { allow: ["*"] } } },
        },
      }),
    ).toThrow('routeRules["/a"]');
  });
});

describe("request composables", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("read the request on the server", () => {
    const event = new Request("https://app.test/a?b=1", {
      headers: { cookie: "a=1" },
    });
    const app = createApp({}).provide(REQUEST_KEY, {
      event,
      headers: { "user-agent": "vitest" },
    });
    app.runWithContext(() => {
      expect(useRequestURL().href).toBe("https://app.test/a?b=1");
      expect(useRequestHeaders()).toEqual({ "user-agent": "vitest" });
      expect(useRequestHeaders("User-Agent")).toBe("vitest");
      expect(useRequestHeaders("cookie")).toBeUndefined();
      expect(useRequestHeaders("constructor")).toBeUndefined();
      expect(useRequest()).toBe(event);
    });
    expect(() => useRequestURL()).toThrow("[noofpi]");
  });

  it("have no request in the browser", () => {
    vi.stubGlobal("window", { location: { href: "https://app.test/here" } });
    expect(useRequestURL().href).toBe("https://app.test/here");
    expect(useRequestHeaders()).toEqual({});
    expect(useRequestHeaders("user-agent")).toBeUndefined();
    expect(useRequest()).toBeUndefined();
  });
});
