import { describe, expect, it, vi } from "vitest";
import { createCookieJar } from "../src/cookies";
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
        const tampered = await roundTrip(
          { config: resolved, cookie: value!.slice(0, -2) + "xx" },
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

  it("asks a custom check", async () => {
    const guard = sessionGuard({
      allow: (session) => session.data.role === "admin",
    });
    expect((await run(guard, "/", { role: "user" })).status).toBe(401);
    expect((await run(guard, "/", { role: "admin" })).status).toBe(200);
  });

  it("refuses an open redirect target", () => {
    expect(() => sessionGuard({ redirect: "//evil.test" })).toThrow("path");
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

describe("getSession", () => {
  it("needs a request the server is handling", () => {
    expect(() => getSession(new Request("http://localhost"))).toThrow(
      "getSession()",
    );
  });
});
