import { describe, expect, it, vi } from "vitest";
import { createCookieJar } from "../src/cookies";
import { endsSession, resolveClearOn } from "../src/session-clear";
import {
  openSession,
  resolveSession,
  resolveSessionSecrets,
  type ResolvedSession,
} from "../src/session";
import { getSession, sessionGuard } from "../src/server/session";
import { bindRequestSession } from "../src/server/session";
import { createHandler } from "../src/server/handler";
import { SSR_OUTLET, type ServerModule } from "../src/server/types";

const SECRET = "a".repeat(40);
const OTHER = "b".repeat(40);

const config = (input: Parameters<typeof resolveSession>[0] = true) =>
  resolveSession(input) as ResolvedSession;

/** Opens a session on a jar that holds `cookie`, saves `change` into it and returns the cookie that was written */
async function roundTrip(
  options: {
    cookie?: string;
    config?: ResolvedSession;
    secrets?: string[];
    now?: number;
  },
  change: (data: Record<string, unknown>) => void,
) {
  const resolved = options.config ?? config();
  const jar = createCookieJar({
    cookie: options.cookie
      ? `${resolved.name}=${encodeURIComponent(options.cookie)}`
      : undefined,
  });
  const handle = await openSession({
    config: resolved,
    cookies: jar,
    secrets: options.secrets ?? [SECRET],
    now: options.now,
  });
  change(handle.session.data);
  await handle.commit();
  const header = jar.toSetCookieHeaders()[0];
  const value = header
    ? decodeURIComponent(header.split(";")[0]!.split("=").slice(1).join("="))
    : undefined;
  return { handle, header, value };
}

describe("resolveSession", () => {
  it("is off unless set and validates its options", () => {
    expect(resolveSession(undefined)).toBeUndefined();
    expect(resolveSession(false)).toBeUndefined();
    expect(config()).toMatchObject({
      name: "noofpi_session",
      maxAge: 604800,
      mode: "encrypted",
      expose: [],
    });
    expect(() => resolveSession({ mode: "plain" as never })).toThrow(
      "session.mode",
    );
    expect(() => resolveSession({ maxAge: 0 })).toThrow("session.maxAge");
    expect(() => resolveSession({ name: "bad name" })).toThrow("session.name");
    expect(() => resolveSession({ expose: [1 as never] })).toThrow(
      "session.expose",
    );
  });
});

describe("session cookie", () => {
  for (const mode of ["encrypted", "signed"] as const) {
    describe(mode, () => {
      const resolved = config({ mode });

      it("round-trips the data through the cookie", async () => {
        const first = await roundTrip({ config: resolved }, (data) => {
          data.userId = 7;
        });
        expect(first.header).toContain("HttpOnly");
        expect(first.header).toContain("Max-Age=604800");
        const second = await roundTrip(
          { config: resolved, cookie: first.value },
          () => {},
        );
        expect(second.handle.session.data).toEqual({ userId: 7 });
        // Nothing changed, so nothing is written again
        expect(second.header).toBeUndefined();
      });

      it("keeps the data private when encrypted and readable when signed", async () => {
        const { value } = await roundTrip({ config: resolved }, (data) => {
          data.secret = "hunter2-hunter2";
        });
        if (mode === "signed")
          expect(
            atob(value!.split(".")[0]!.replace(/-/g, "+").replace(/_/g, "/")),
          ).toContain("hunter2");
        else expect(value).not.toContain("hunter2");
      });

      it("rejects a cookie made with another secret or changed by the browser", async () => {
        const { value } = await roundTrip({ config: resolved }, (data) => {
          data.admin = false;
        });
        const foreign = await roundTrip(
          { config: resolved, cookie: value, secrets: [OTHER] },
          () => {},
        );
        expect(foreign.handle.session.isEmpty).toBe(true);
        // Not the last character: some of its bits can be ignored by base64
        const at = value!.length - 5;
        const tampered = await roundTrip(
          {
            config: resolved,
            cookie:
              value!.slice(0, at) +
              (value![at] === "A" ? "B" : "A") +
              value!.slice(at + 1),
          },
          () => {},
        );
        expect(tampered.handle.session.isEmpty).toBe(true);
      });

      it("reads a cookie made with a previous secret and writes with the current one", async () => {
        const { value } = await roundTrip(
          { config: resolved, secrets: [OTHER] },
          (data) => {
            data.a = 1;
          },
        );
        const rotated = await roundTrip(
          { config: resolved, cookie: value, secrets: [SECRET, OTHER] },
          (data) => {
            data.b = 2;
          },
        );
        expect(rotated.handle.session.data).toEqual({ a: 1, b: 2 });
        const current = await roundTrip(
          { config: resolved, cookie: rotated.value, secrets: [SECRET] },
          () => {},
        );
        expect(current.handle.session.data).toEqual({ a: 1, b: 2 });
      });
    });
  }

  it("ignores an expired session", async () => {
    const { value } = await roundTrip({ now: 1_000 }, (data) => {
      data.a = 1;
    });
    const later = await roundTrip(
      { cookie: value, now: 1_000 + 604800 * 1000 + 1 },
      () => {},
    );
    expect(later.handle.session.isEmpty).toBe(true);
  });

  it("removes the cookie when the session is cleared", async () => {
    const { value } = await roundTrip({}, (data) => {
      data.a = 1;
    });
    const jar = createCookieJar({ cookie: `noofpi_session=${value}` });
    const handle = await openSession({
      config: config(),
      cookies: jar,
      secrets: [SECRET],
    });
    handle.session.clear();
    await handle.commit();
    expect(jar.toSetCookieHeaders()[0]).toContain("Max-Age=0");
  });

  it("expires at setMaxAge() and keeps that expiry when it is saved again", async () => {
    const first = await roundTrip({ now: 1_000_000 }, (data) => {
      data.a = 1;
    });
    const jar = createCookieJar({ cookie: `noofpi_session=${first.value}` });
    const handle = await openSession({
      config: config(),
      cookies: jar,
      secrets: [SECRET],
      now: 1_000_000,
    });
    handle.session.setMaxAge(60);
    await handle.commit();
    const withExpiry = jar.toSetCookieHeaders()[0]!;
    expect(withExpiry).toContain("Max-Age=60");

    // 20s later a change is saved: the session still ends 60s after it was set, it is not renewed to 7 days
    const value = decodeURIComponent(
      withExpiry.split(";")[0]!.split("=").slice(1).join("="),
    );
    const later = await roundTrip({ cookie: value, now: 1_020_000 }, (data) => {
      data.b = 2;
    });
    expect(later.header).toContain("Max-Age=40");
    const expired = await roundTrip(
      { cookie: later.value, now: 1_060_001 },
      () => {},
    );
    expect(expired.handle.session.isEmpty).toBe(true);
    expect(() => handle.session.setMaxAge(0)).toThrow("setMaxAge");
  });

  it("only exposes the configured keys", async () => {
    const { handle } = await roundTrip(
      { config: config({ expose: ["user"] }) },
      (data) => {
        data.user = { name: "Ada" };
        data.token = "private";
      },
    );
    expect(handle.exposed()).toEqual({ user: { name: "Ada" } });
  });

  it("exposes only the nested values named by a dot path", async () => {
    const { handle } = await roundTrip(
      {
        config: config({
          expose: ["session.id", "user.id", "user.missing", "token.x", "a.b.c"],
        }),
      },
      (data) => {
        data.session = { id: "s1", secret: "x" };
        data.user = { id: "u1", email: "a@b.c" };
        data.token = "private";
      },
    );
    expect(handle.exposed()).toEqual({
      session: { id: "s1" },
      user: { id: "u1" },
    });
  });

  it("ignores prototype-polluting paths", async () => {
    const { handle } = await roundTrip(
      {
        config: config({
          expose: [
            "__proto__.polluted",
            "user.constructor.name",
            "constructor",
          ],
        }),
      },
      (data) => {
        data.user = { id: "u1" };
      },
    );
    expect(handle.exposed()).toEqual({});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("resolveSessionSecrets", () => {
  it("reads the current and previous secrets from the environment", async () => {
    expect(
      await resolveSessionSecrets({
        NOOFPI_SESSION_SECRET: SECRET,
        NOOFPI_SESSION_SECRET_PREVIOUS: `${OTHER}, ${"c".repeat(32)}`,
      }),
    ).toEqual([SECRET, OTHER, "c".repeat(32)]);
  });

  it("rejects a short secret", async () => {
    await expect(
      resolveSessionSecrets({ NOOFPI_SESSION_SECRET: "short" }),
    ).rejects.toThrow("at least 32");
  });

  it("is an error in production without a secret, a warning elsewhere", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(resolveSessionSecrets({})).rejects.toThrow(
        "NOOFPI_SESSION_SECRET",
      );
    } finally {
      vi.unstubAllEnvs();
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await resolveSessionSecrets({})).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("without securegeer", () => {
  it("says to install it instead of treating the cookie as invalid", async () => {
    vi.resetModules();
    vi.doMock("../src/optional", async (importOriginal) => {
      const { importOptional } =
        await importOriginal<typeof import("../src/optional")>();
      const notFound = Object.assign(
        new Error("Cannot find package 'securegeer' imported from session.ts"),
        { code: "ERR_MODULE_NOT_FOUND" },
      );
      return {
        importOptional: (_load: unknown, packages: string[], feature: string) =>
          importOptional(() => Promise.reject(notFound), packages, feature),
      };
    });
    try {
      const mod = await import("../src/session");
      const jar = createCookieJar({ cookie: "noofpi_session=anything" });
      await expect(
        mod.openSession({
          config: mod.resolveSession(true) as ResolvedSession,
          cookies: jar,
          secrets: [SECRET],
        }),
      ).rejects.toThrow(/session needs securegeer.*bun add securegeer/);
    } finally {
      vi.doUnmock("../src/optional");
      vi.resetModules();
    }
  });
});

describe("sessionGuard", () => {
  const run = async (
    guard: ReturnType<typeof sessionGuard>,
    path: string,
    data: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    const request = new Request("http://localhost" + path, { headers });
    bindRequestSession(request, {
      data,
      isEmpty: Object.keys(data).length === 0,
      update() {},
      setMaxAge() {},
      clear() {},
    });
    return guard(
      {
        request,
        url: new URL(request.url),
        cookies: createCookieJar(),
      },
      async () => new Response("through"),
    );
  };

  it("lets matching requests through only with an allowed session", async () => {
    const guard = sessionGuard({ match: "/admin/**", exclude: "/admin/login" });
    expect(await (await run(guard, "/public", {})).text()).toBe("through");
    expect(await (await run(guard, "/admin/login", {})).text()).toBe("through");
    expect(await (await run(guard, "/admin/users", { id: 1 })).text()).toBe(
      "through",
    );
    const denied = await run(guard, "/admin/users", {});
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ message: "Unauthorized" });
  });

  it("redirects pages to the login page and keeps the one asked for", async () => {
    const guard = sessionGuard({ redirect: "/login" });
    const response = await run(
      guard,
      "/account?tab=1",
      {},
      { accept: "text/html" },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "/login?redirect=%2Faccount%3Ftab%3D1",
    );
    // API calls still get the 401
    expect(
      (await run(guard, "/account", {}, { accept: "application/json" })).status,
    ).toBe(401);
  });

  it("redirects pages to an absolute login URL", async () => {
    const guard = sessionGuard({ redirect: "https://auth.example.com/login" });
    const response = await run(
      guard,
      "/account?tab=1",
      {},
      { accept: "text/html" },
    );
    expect(response.headers.get("location")).toBe(
      "https://auth.example.com/login?redirect=%2Faccount%3Ftab%3D1",
    );
  });

  it("asks a custom check", async () => {
    const guard = sessionGuard({
      allow: (session) => session.data.role === "admin",
    });
    expect((await run(guard, "/", { role: "user" })).status).toBe(401);
    expect((await run(guard, "/", { role: "admin" })).status).toBe(200);
  });

  it("refuses an open redirect target", () => {
    expect(() => sessionGuard({ redirect: "//evil.test" })).toThrow("path");
    expect(() => sessionGuard({ forbidden: "//evil.test" })).toThrow("path");
    expect(() => sessionGuard({ authenticated: "//evil.test" })).toThrow(
      "path",
    );
  });

  it("keeps a session out of the paths its role does not open", async () => {
    const guard = sessionGuard<{ role: string }>({
      match: "/app/**",
      redirect: "/login",
      role: (session) => session.role,
      roles: {
        "/app/admin/**": "admin",
        "/app/reports": ["admin", "editor"],
      },
      forbidden: "/app",
    });
    const html = { accept: "text/html" };
    const page = await run(guard, "/app/admin/1", { role: "member" }, html);
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/app");
    const api = await run(guard, "/app/admin/1", { role: "member" });
    expect(api.status).toBe(403);
    expect(await api.json()).toEqual({ message: "Forbidden" });

    expect((await run(guard, "/app/admin/1", { role: "admin" })).status).toBe(
      200,
    );
    expect((await run(guard, "/app/reports", { role: "editor" })).status).toBe(
      200,
    );
    expect((await run(guard, "/app", { role: "member" })).status).toBe(200);
    // Not signed in: the sign-in redirect, not forbidden
    expect(
      (await run(guard, "/app/admin/1", {}, html)).headers.get("location"),
    ).toBe("/login?redirect=%2Fapp%2Fadmin%2F1");
    // Without `forbidden` or `authenticated` it is a 403 for pages too
    const plain = sessionGuard({
      role: (s) => s.role as string,
      roles: { "/a": "admin" },
    });
    expect((await run(plain, "/a", { role: "member" }, html)).status).toBe(403);
    // `authenticated` is where pages go when `forbidden` is not set
    const home = sessionGuard({
      role: (s) => s.role as string,
      roles: { "/a": "admin" },
      authenticated: "/app",
    });
    const sent = await run(home, "/a", { role: "member" }, html);
    expect(sent.status).toBe(302);
    expect(sent.headers.get("location")).toBe("/app");
    expect((await run(home, "/a", { role: "member" })).status).toBe(403);
  });

  it("needs role when roles is set", () => {
    expect(() => sessionGuard({ roles: { "/a": "admin" } })).toThrow(
      "`roles` needs a `role` function",
    );
  });
});

describe("sessions in the handler", () => {
  const template = `<html><head></head><body><div id="app">${SSR_OUTLET}</div></body></html>`;
  const setup = () => {
    const mod: ServerModule = {
      config: {
        ssr: true,
        doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
        session: config({ expose: ["user"] }),
      },
      middleware: [
        async ({ request, url }, next) => {
          if (url.pathname === "/login") {
            getSession(request).update({ user: "ada", token: "private" });
            return new Response("ok");
          }
          return next();
        },
      ],
      render: vi.fn(async (_url, ctx) => ({
        html: JSON.stringify(ctx.session),
        status: 200,
      })),
    };
    const handler = createHandler({
      load: async () => mod,
      getTemplate: async () => template,
    });
    return { handler, mod };
  };
  const env = { NOOFPI_SESSION_SECRET: SECRET };
  const get = (path: string, cookie?: string) =>
    new Request("http://localhost" + path, {
      headers: cookie ? { cookie } : {},
    });
  const cookieOf = (response: Response) =>
    response.headers.getSetCookie()[0]!.split(";")[0]!;

  it("saves what a middleware puts in the session and hands the exposed part to the render", async () => {
    const { handler, mod } = setup();
    const login = await handler(get("/login"), env);
    const cookie = cookieOf(login);
    expect(login.headers.getSetCookie()[0]).toContain("HttpOnly");
    const page = await handler(get("/", cookie), env);
    expect(await page.text()).toContain('{"user":"ada"}');
    expect(mod.render).toHaveBeenCalledOnce();
  });

  it("serves the exposed data for useSession().refresh() without caching it", async () => {
    const { handler } = setup();
    const cookie = cookieOf(await handler(get("/login"), env));
    const response = await handler(get("/_noofpi/session", cookie), env);
    expect(await response.json()).toEqual({ data: { user: "ada" } });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await (await handler(get("/_noofpi/session"), env)).json()).toEqual({
      data: {},
    });
  });

  it("tells the browser not to keep a page rendered with a session", async () => {
    const { handler } = setup();
    const cookie = cookieOf(await handler(get("/login"), env));
    for (const c of [cookie, undefined]) {
      const page = await handler(get("/", c), env);
      expect(page.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("fails every request in production when no secret is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const onError = vi.fn();
    try {
      const mod = setup();
      const handler = createHandler({
        load: async () => mod.mod,
        getTemplate: async () => template,
        onError,
      });
      expect((await handler(get("/"), {})).status).toBe(500);
      expect(onError.mock.calls[0]![0].message).toContain(
        "NOOFPI_SESSION_SECRET",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("session.clearOn", () => {
  const clearOn = resolveClearOn({ exclude: ["auth.signIn", "public"] });

  it("is off unless set, defaults to 401 and validates its options", () => {
    expect(resolveClearOn(undefined)).toBeUndefined();
    expect(resolveClearOn(true)).toEqual({ status: [401], exclude: [] });
    expect(() => resolveClearOn({ status: [200] })).toThrow("clearOn.status");
    expect(() => resolveClearOn({ exclude: [1 as never] })).toThrow(
      "clearOn.exclude",
    );
    expect(() => resolveClearOn({ redirect: "//evil.com" })).toThrow(
      "clearOn.redirect",
    );
  });

  it("matches the status and the endpoint, also behind the proxy prefix", () => {
    const ends = (status: number, path: string) =>
      endsSession(clearOn, status, path, "/doofpi");
    expect(ends(401, "/doofpi.me.getMe")).toBe(true);
    expect(ends(401, "/_noofpi/proxy/doofpi.me.getMe")).toBe(true);
    expect(ends(401, "/doofpi/me/getMe")).toBe(true);
    expect(ends(403, "/doofpi.me.getMe")).toBe(false);
    expect(ends(401, "/doofpi.auth.signIn")).toBe(false);
    expect(ends(401, "/doofpi.public.a.b")).toBe(false);
    expect(ends(401, "/doofpi.publicity.x")).toBe(true);
    expect(ends(401, "/other.me.getMe")).toBe(false);
    expect(ends(401, "/doofpix.me")).toBe(false);
  });

  describe("in the handler", () => {
    const template = `<html><head></head><body><div id="app">${SSR_OUTLET}</div></body></html>`;
    const env = { NOOFPI_SESSION_SECRET: SECRET };
    const setup = (clear: boolean | undefined = true) => {
      const mod: ServerModule = {
        config: {
          ssr: true,
          doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
          session: config(
            clear
              ? { clearOn: { exclude: ["auth.signIn"] } }
              : { expose: ["user"] },
          ),
        },
        middleware: [
          async ({ request, url }, next) => {
            if (url.pathname === "/login") {
              getSession(request).update({ user: "ada" });
              return new Response("ok");
            }
            return next();
          },
        ],
        doofpi: {
          fetch: async () => new Response("no", { status: 401 }),
        },
      };
      return createHandler({
        load: async () => mod,
        getTemplate: async () => template,
      });
    };
    const request = (path: string, cookie: string, method = "GET") =>
      new Request("http://localhost" + path, { method, headers: { cookie } });
    const login = async (handler: ReturnType<typeof setup>) =>
      (await handler(new Request("http://localhost/login"), env)).headers
        .getSetCookie()[0]!
        .split(";")[0]!;

    it("removes the session cookie when the API answers 401", async () => {
      const handler = setup();
      const cookie = await login(handler);
      const response = await handler(request("/doofpi.me.getMe", cookie), env);
      expect(response.status).toBe(401);
      expect(response.headers.getSetCookie()[0]).toContain("Max-Age=0");
    });

    it("keeps the session for an excluded endpoint, and when clearOn is off", async () => {
      const handler = setup();
      const cookie = await login(handler);
      const signIn = await handler(request("/doofpi.auth.signIn", cookie), env);
      expect(signIn.headers.getSetCookie()).toEqual([]);

      const off = setup(false);
      const offCookie = await login(off);
      const response = await off(request("/doofpi.me.getMe", offCookie), env);
      expect(response.headers.getSetCookie()).toEqual([]);
    });

    it("sends the visitor to clearOn.redirect when a call made while rendering ends the session", async () => {
      const mod: ServerModule = {
        config: {
          ssr: true,
          doofpi: { fetch: "lfetch", url: undefined, root: "/doofpi" },
          session: config({ clearOn: { redirect: "/signin" } }),
        },
        middleware: [
          async ({ request, url }, next) => {
            if (url.pathname === "/login") {
              getSession(request).update({ user: "ada" });
              return new Response("ok");
            }
            return next();
          },
        ],
        doofpi: { fetch: async () => new Response("no", { status: 401 }) },
        render: async (url, ctx) => {
          if (url !== "/signin")
            await ctx.fetch("http://localhost/doofpi.me.getMe");
          // The failed call made the page render as the error page
          return { html: "error", status: 500 };
        },
      };
      const handler = createHandler({
        load: async () => mod,
        getTemplate: async () => template,
      });
      const cookie = await login(handler);

      const page = await handler(request("/dashboard?tab=1", cookie), env);
      expect(page.status).toBe(302);
      expect(page.headers.get("location")).toBe(
        "/signin?redirect=%2Fdashboard%3Ftab%3D1",
      );
      expect(page.headers.getSetCookie()[0]).toContain("Max-Age=0");
      // The redirect page itself is never redirected away from
      expect((await handler(request("/signin", cookie), env)).status).toBe(500);
    });

    it("clears the session on a POST to /_noofpi/session only when clearOn is on", async () => {
      const handler = setup();
      const cookie = await login(handler);
      const cleared = await handler(
        request("/_noofpi/session", cookie, "POST"),
        env,
      );
      expect(cleared.status).toBe(204);
      expect(cleared.headers.getSetCookie()[0]).toContain("Max-Age=0");

      const off = setup(false);
      const offCookie = await login(off);
      expect(
        (await off(request("/_noofpi/session", offCookie, "POST"), env)).status,
      ).toBe(405);
    });
  });
});

describe("getSession", () => {
  it("needs a request the server is handling", () => {
    expect(() => getSession(new Request("http://localhost"))).toThrow(
      "getSession()",
    );
  });
});
