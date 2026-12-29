import { describe, expect, it } from "vitest";
import { corsHeaders, isPreflight } from "../src/cors";
import {
  matchRedirect,
  matchRouteRules,
  toPublicRouteRules,
  validateRouteRules,
  type RouteRules,
} from "../src/route-rules";

const invalid = (rules: RouteRules, message: string, ssr = true) =>
  expect(() => validateRouteRules(rules, ssr)).toThrow(message);

describe("validateRouteRules (server options)", () => {
  it("accepts well-formed rules", () => {
    expect(() =>
      validateRouteRules(
        {
          "/blog/**": {
            prerender: true,
            stream: false,
            cache: { maxAge: 60, swr: 600, vary: ["accept-language"] },
            headers: { "X-A": "1" },
            redirect: "/x",
            cors: { origin: ["https://a.test"], credentials: true },
          },
          "/old/**": { redirect: { to: "/new/**", status: 301 } },
          "/off": { cache: false },
        },
        true,
      ),
    ).not.toThrow();
  });

  it("rejects prerender, stream and cache on pages that are not server-rendered", () => {
    invalid({ "/a": { prerender: true } }, "prerender: true needs", false);
    invalid({ "/a": { prerender: true, ssr: false } }, "prerender: true needs");
    invalid({ "/a": { stream: true, ssr: false } }, "stream: true needs");
    invalid(
      { "/a": { cache: { maxAge: 1 }, ssr: false } },
      "cache only applies",
    );
    invalid(
      { "/a": { prerender: "yes" as never } },
      "prerender must be a boolean",
    );
  });

  it("rejects bad cache options", () => {
    invalid({ "/a": { cache: { maxAge: -1 } } }, "cache.maxAge");
    invalid({ "/a": { cache: {} as never } }, "cache.maxAge");
    invalid({ "/a": { cache: { maxAge: 1, swr: 1.5 } } }, "cache.swr");
    invalid(
      { "/a": { cache: { maxAge: 1, vary: ["bad header"] } } },
      "cache.vary",
    );
  });

  it("rejects bad headers", () => {
    invalid(
      { "/a": { headers: { "Bad Name": "x" } } },
      "not a valid header name",
    );
    invalid({ "/a": { headers: { "X-A": "a\r\nb" } } }, "control characters");
  });

  it("rejects redirects that could leave the site by accident", () => {
    invalid({ "/a": { redirect: "new" } }, "redirect must be a path");
    invalid({ "/a": { redirect: "//evil.test" } }, "redirect must be a path");
    invalid(
      { "/a": { redirect: "javascript:alert(1)" } },
      "redirect must be a path",
    );
    invalid(
      { "/a": { redirect: { to: "/b", status: 200 as never } } },
      "redirect.status",
    );
    invalid({ "/a/*/**": { redirect: "/b/**" } }, "keeps the rest of the path");
    invalid({ "/a": { redirect: "/b/**" } }, "keeps the rest of the path");
  });

  it("rejects bad cors options", () => {
    invalid({ "/a": { cors: { origin: "not a url" } } }, "cors.origin");
    invalid({ "/a": { cors: { methods: ["GE T"] } } }, "cors.methods");
    invalid({ "/a": { cors: { maxAge: -5 } } }, "cors.maxAge");
  });

  it("accepts a layout name or false and rejects anything else", () => {
    expect(() =>
      validateRouteRules(
        { "/a": { layout: "admin" }, "/b": { layout: false } },
        true,
      ),
    ).not.toThrow();
    invalid({ "/a": { layout: "" } }, "layout must be a layout name or false");
    invalid(
      { "/a": { layout: true as never } },
      "layout must be a layout name or false",
    );
  });
});

describe("matchRouteRules (server options)", () => {
  const rules: RouteRules = {
    "/api/**": { headers: { "X-Api": "1", "X-Shared": "broad" }, cors: true },
    "/api/private/**": {
      headers: { "X-Shared": "specific" },
      cors: { origin: ["https://a.test"] },
      cache: false,
    },
  };

  it("merges headers and cors options of matching rules, the specific one winning", () => {
    expect(matchRouteRules(rules, "/api/private/x")).toEqual({
      headers: { "X-Api": "1", "X-Shared": "specific" },
      cors: { origin: ["https://a.test"] },
      cache: false,
    });
    expect(matchRouteRules(rules, "/api/x").cors).toBe(true);
  });

  it("keeps the options only the server uses out of the public rules", () => {
    expect(
      toPublicRouteRules({
        "/a": {
          ssr: false,
          prerender: false,
          cache: { maxAge: 1 },
          headers: { A: "1" },
          redirect: "/b",
          cors: true,
          stream: true,
          security: { csrf: false },
        },
      }),
    ).toEqual({ "/a": { ssr: false } });
  });
});

describe("matchRedirect", () => {
  const rules: RouteRules = {
    "/old": { redirect: "/new" },
    "/blog/**": { redirect: { to: "/articles/**", status: 308 } },
    "/blog/keep/**": { redirect: "/kept" },
  };

  it("finds the most specific rule with a redirect and rewrites the rest", () => {
    expect(matchRedirect(rules, "/old")).toEqual({ to: "/new", status: 307 });
    expect(matchRedirect(rules, "/blog/a/b")).toEqual({
      to: "/articles/a/b",
      status: 308,
    });
    expect(matchRedirect(rules, "/blog")).toEqual({
      to: "/articles",
      status: 308,
    });
    expect(matchRedirect(rules, "/blog/keep/x")).toEqual({
      to: "/kept",
      status: 307,
    });
    expect(matchRedirect(rules, "/other")).toBeUndefined();
  });

  it("stays on this site when the kept rest starts with extra slashes", () => {
    const stripped: RouteRules = { "/old/**": { redirect: "/**" } };
    expect(matchRedirect(stripped, "/old//a//evil.test")?.to).toBe(
      "/a//evil.test",
    );
    expect(matchRedirect(stripped, "/old")?.to).toBe("/");
  });
});

describe("corsHeaders", () => {
  const request = (origin: string | null, extra: Record<string, string> = {}) =>
    new Request("http://localhost/api", {
      method: extra["access-control-request-method"] ? "OPTIONS" : "GET",
      headers: { ...(origin ? { origin } : {}), ...extra },
    });

  it("allows any origin with * and nothing without an Origin header", () => {
    expect(
      corsHeaders(true, request("https://a.test")).get(
        "access-control-allow-origin",
      ),
    ).toBe("*");
    expect([...corsHeaders(true, request(null))]).toEqual([]);
  });

  it("echoes the origin with credentials, as * is refused then", () => {
    const headers = corsHeaders(
      { credentials: true },
      request("https://a.test"),
    );
    expect(headers.get("access-control-allow-origin")).toBe("https://a.test");
    expect(headers.get("access-control-allow-credentials")).toBe("true");
    expect(headers.get("vary")).toBe("Origin");
  });

  it("answers only the listed origins", () => {
    const options = { origin: ["https://a.test"], exposeHeaders: ["X-Total"] };
    const ok = corsHeaders(options, request("https://a.test"));
    expect(ok.get("access-control-allow-origin")).toBe("https://a.test");
    expect(ok.get("access-control-expose-headers")).toBe("X-Total");
    const other = corsHeaders(options, request("https://b.test"));
    expect(other.get("access-control-allow-origin")).toBeNull();
    expect(other.get("vary")).toBe("Origin");
  });

  it("adds the preflight headers, reflecting the requested headers by default", () => {
    const preflight = request("https://a.test", {
      "access-control-request-method": "PUT",
      "access-control-request-headers": "x-token",
    });
    expect(isPreflight(preflight)).toBe(true);
    const headers = corsHeaders(
      { methods: ["PUT"], maxAge: 5 },
      preflight,
      true,
    );
    expect(headers.get("access-control-allow-methods")).toBe("PUT");
    expect(headers.get("access-control-allow-headers")).toBe("x-token");
    expect(headers.get("access-control-max-age")).toBe("5");
    expect(isPreflight(request("https://a.test"))).toBe(false);
  });
});
