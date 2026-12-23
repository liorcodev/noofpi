import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfig, toServerConfig } from "../src/config";
import type { NoofpiConfig } from "../src/config";
import { createHandler } from "../src/server/handler";
import {
  SSR_OUTLET,
  type RenderContext,
  type ServerModule,
} from "../src/server/types";

const template = `<html><head></head><body>${SSR_OUTLET}</body></html>`;

async function page(config: NoofpiConfig, env?: Record<string, string>) {
  let context: RenderContext | undefined;
  const mod: ServerModule = {
    config: toServerConfig(resolveConfig(config)),
    render: async (_url, ctx) => {
      context = ctx;
      return { html: "", status: 200 };
    },
  };
  const handler = createHandler({
    load: async () => mod,
    getTemplate: async () => template,
    onError: () => {},
  });
  const response = await handler(new Request("http://localhost/"), env);
  const html = await response.text();
  const sent = /id="__noofpi_runtime__">(.*?)<\/script>/.exec(html)?.[1];
  return {
    status: response.status,
    html,
    context,
    sent: sent ? JSON.parse(sent) : undefined,
  };
}

const envConfig = {
  apiKey: "default-key",
  public: { gaId: "default-id", title: "t" },
};

afterEach(() => vi.unstubAllEnvs());

describe("envConfig", () => {
  it("replaces defaults at request time and sends only public to the browser", async () => {
    vi.stubEnv("NOOFPI_API_KEY", "from-process");
    vi.stubEnv("NOOFPI_PUBLIC_GA_ID", "from-process");
    const { context, sent, html } = await page(
      { envConfig },
      { NOOFPI_PUBLIC_GA_ID: "</script>" },
    );
    const publicValues = { gaId: "</script>", title: "t" };
    expect(context?.envConfig).toEqual({
      apiKey: "from-process",
      public: publicValues,
    });
    expect(sent).toEqual({ public: publicValues });
    expect(html).not.toContain("from-process");
  });

  it("adds nothing to the page without public values", async () => {
    const { html } = await page({ envConfig: { apiKey: "secret" } });
    expect(html).not.toContain("__noofpi_runtime__");
    expect(html).not.toContain("secret");
  });

  it("rejects keys that would be read from a taken environment variable", () => {
    const bad = (config: Record<string, any>) => () =>
      resolveConfig({ envConfig: config });
    expect(bad({ sessionSecret: "" })).toThrow("reserves");
    expect(bad({ sessionSecretPrevious: "" })).toThrow("reserves");
    expect(bad({ doofpiUrl: "" })).toThrow("reserves");
    expect(bad({ publicGaId: "" })).toThrow("reserves");
    expect(bad({ apiKey: "", api_key: "" })).toThrow("NOOFPI_API_KEY");
    expect(bad({ port: 1 })).toThrow("must be a string");
  });
});

describe("NOOFPI_DOOFPI_URL", () => {
  const env = { NOOFPI_DOOFPI_URL: "https://new.example.com/path" };
  const url = "https://built.example.com";

  it("is the proxy target instead of the built URL", async () => {
    const target = vi.fn(async (_target: URL) => new Response());
    vi.stubGlobal("fetch", target);
    const handler = createHandler({
      load: async () => ({
        config: toServerConfig(
          resolveConfig({ doofpi: { fetch: "pfetch", url } }),
        ),
      }),
      getTemplate: async () => template,
    });
    await handler(new Request("http://localhost/_noofpi/proxy/doofpi.me"), env);
    vi.unstubAllGlobals();
    expect(String(target.mock.calls[0]![0])).toBe(
      "https://new.example.com/doofpi.me",
    );
  });

  it("reaches the browser only for dfetch", async () => {
    const direct = await page({ doofpi: { fetch: "dfetch", url } }, env);
    expect(direct.sent).toEqual({ doofpiUrl: "https://new.example.com" });
    const proxied = await page({ doofpi: { fetch: "pfetch", url } }, env);
    expect(proxied.context?.doofpiUrl).toBe("https://new.example.com");
    expect(proxied.html).not.toContain("new.example.com");
  });

  it("fails the request when it is not a URL", async () => {
    const { status } = await page(
      { doofpi: { fetch: "sfetch", url } },
      { NOOFPI_DOOFPI_URL: "nope" },
    );
    expect(status).toBe(500);
  });
});
