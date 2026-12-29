import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createApp,
  defineComponent,
  h,
  hasInjectionContext,
  inject,
  ref,
  type App,
  type InjectionKey,
} from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { PAYLOAD_KEY } from "../src/runtime/async-data";
import {
  APP_KEY,
  createMiddlewareGuard,
  createMiddlewareRegistry,
} from "../src/runtime/middleware";
import { routeGuard, type RouteGuardOptions } from "../src/runtime/route-guard";
import { createRoutes } from "../src/runtime/routes";

const store = vi.hoisted(() => ({
  data: undefined as any,
  refresh: undefined as any,
}));

vi.mock("../src/runtime/session", () => ({
  useSession: () => ({ data: store.data, refresh: store.refresh }),
}));

const Page = defineComponent({ render: () => h("main") });

/** `current` is what the session holds now; `fetched` is what `refresh()` loads */
const setup = (
  options: Partial<RouteGuardOptions>,
  current: Record<string, unknown>,
  fetched: Record<string, unknown> = current,
  app?: App,
) => {
  store.data = ref(current);
  store.refresh = vi.fn(async () => {
    store.data.value = fetched;
  });
  const guard = routeGuard({
    match: ["/dashboard/**"],
    guestOnly: ["/signin"],
    redirect: "/signin",
    authenticated: "/dashboard",
    ...options,
  });
  const routes = createRoutes(
    {
      "/app/pages/index.vue": (async () => Page) as any,
      "/app/pages/signin.vue": (async () => Page) as any,
      "/app/pages/dashboard/index.vue": (async () => Page) as any,
      "/app/pages/dashboard/settings.vue": (async () => Page) as any,
    },
    {},
    {},
  );
  const router = createRouter({ history: createMemoryHistory(), routes });
  router.beforeEach(
    createMiddlewareGuard(
      createMiddlewareRegistry({ "/app/middleware/auth.global.ts": guard }),
      app,
    ),
  );
  return router;
};

const user = { user: { id: "u1" } };

describe("routeGuard", () => {
  it("redirects a visitor without a session to the login page with the wanted page", async () => {
    const router = setup({}, {});
    await router.push("/dashboard/settings?tab=a");
    expect(router.currentRoute.value.path).toBe("/signin");
    expect(router.currentRoute.value.query.redirect).toBe(
      "/dashboard/settings?tab=a",
    );
  });

  it("sends a signed-in visitor away from a guest page, to ?redirect= when it is a local path", async () => {
    const router = setup({}, user);
    await router.push("/signin");
    expect(router.currentRoute.value.path).toBe("/dashboard");

    await router.push("/");
    await router.push("/signin?redirect=/dashboard/settings");
    expect(router.currentRoute.value.path).toBe("/dashboard/settings");

    for (const redirect of [
      "//evil.test",
      "/\\evil.test",
      "/\t/evil.test",
      "/\n/evil.test",
    ]) {
      await router.push("/");
      await router.push({ path: "/signin", query: { redirect } });
      expect(router.currentRoute.value.path).toBe("/dashboard");
    }
  });

  it("reads the session as it is on the first load and fetches it on later navigations", async () => {
    const router = setup({}, {}, user);
    await router.push("/");
    expect(store.refresh).not.toHaveBeenCalled();

    await router.push("/dashboard");
    expect(store.refresh).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.path).toBe("/dashboard");
  });

  it("calls onSession on the first load for any page, and later only for pages it checks", async () => {
    const onSession = vi.fn();
    const router = setup({ onSession }, user);
    await router.push("/");
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenLastCalledWith({
      session: user,
      redirect: expect.any(Function),
      to: expect.objectContaining({ path: "/" }),
      from: expect.anything(),
      first: true,
    });

    await router.push("/dashboard");
    expect(onSession).toHaveBeenCalledTimes(2);
    expect(onSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: expect.objectContaining({ path: "/dashboard" }),
        from: expect.objectContaining({ path: "/" }),
        first: false,
      }),
    );

    await router.push({ path: "/", query: { a: "1" } });
    expect(onSession).toHaveBeenCalledTimes(2);
  });

  it("uses allow, and leaves exclude and the login page open", async () => {
    const router = setup(
      {
        allow: (s: any) => s.user?.role === "admin",
        exclude: ["/dashboard/settings"],
      },
      user,
    );
    await router.push("/dashboard/settings");
    expect(router.currentRoute.value.path).toBe("/dashboard/settings");

    await router.push("/");
    await router.push("/dashboard");
    expect(router.currentRoute.value.path).toBe("/signin");
  });

  it("lets the navigation through when the session cannot be fetched", async () => {
    const router = setup({}, {});
    await router.push("/");
    store.refresh = vi.fn(async () => {
      throw new Error("offline");
    });
    await router.push("/dashboard");
    expect(router.currentRoute.value.path).toBe("/dashboard");
  });

  it("keeps the app context in onSession after the session was fetched", async () => {
    const TEST_KEY = Symbol("test") as InjectionKey<string>;
    const app = createApp(Page);
    app.provide(TEST_KEY, "client");
    app.provide(APP_KEY, app);
    let seen: string | null | undefined;
    const onSession = vi.fn(() => {
      seen = hasInjectionContext() ? inject(TEST_KEY, null) : null;
    });
    const router = setup({ onSession }, {}, user, app);
    await router.push("/");
    await router.push("/dashboard");
    expect(onSession).toHaveBeenCalledTimes(2);
    expect(seen).toBe("client");
  });

  it("fetches the session on the first load in the browser when the page was not rendered with it", async () => {
    vi.stubGlobal("window", {});
    try {
      const router = setup({}, {}, user);
      await router.push("/dashboard");
      expect(store.refresh).toHaveBeenCalledTimes(1);
      expect(router.currentRoute.value.path).toBe("/dashboard");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hands onSession and allow the session that was just fetched", async () => {
    const onSession = vi.fn();
    const allow = vi.fn(async () => true);
    const router = setup({ onSession, allow }, {}, user);
    await router.push("/");
    await router.push("/dashboard");
    expect(onSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ session: user }),
    );
    expect(allow).toHaveBeenCalledWith(user);
  });

  it("redirects to the path given to redirect() in onSession, before allow and the guest rules", async () => {
    const allow = vi.fn(() => true);
    const router = setup(
      {
        allow,
        onSession: ({ to, redirect }) => {
          if (to.path !== "/dashboard/settings")
            redirect("/dashboard/settings");
        },
      },
      user,
    );
    await router.push("/dashboard");
    expect(router.currentRoute.value.path).toBe("/dashboard/settings");
    expect(allow).toHaveBeenCalledTimes(1);

    await router.push("/signin");
    expect(router.currentRoute.value.path).toBe("/dashboard/settings");
  });

  it("rejects an onSession redirect that is not a local path", async () => {
    const router = setup(
      { onSession: ({ redirect }) => redirect("//evil.test") },
      user,
    );
    await expect(router.push("/dashboard")).rejects.toThrow(
      "onSession redirect must be a path",
    );
  });

  it("keeps the app context in allow and in a middleware that follows an async one", async () => {
    const TEST_KEY = Symbol("test") as InjectionKey<string>;
    const app = createApp(Page);
    app.provide(TEST_KEY, "client");
    app.provide(APP_KEY, app);
    const seen: Array<string | null> = [];
    const read = () => (hasInjectionContext() ? inject(TEST_KEY, null) : null);
    store.data = ref({});
    store.refresh = vi.fn(async () => {
      store.data.value = user;
    });
    const guard = routeGuard({
      redirect: "/signin",
      allow: async () => {
        seen.push(read());
        return true;
      },
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: createRoutes(
        { "/app/pages/index.vue": (async () => Page) as any },
        {},
        {},
      ),
    });
    router.beforeEach(
      createMiddlewareGuard(
        createMiddlewareRegistry({
          "/app/middleware/a.global.ts": async () => {
            await Promise.resolve();
          },
          "/app/middleware/b.global.ts": () => {
            seen.push(read());
          },
          "/app/middleware/c.global.ts": guard,
        }),
        app,
      ),
    );
    await router.push("/");
    expect(seen).toEqual(["client", "client"]);
  });

  it("rejects a redirect that is not a local path or an http(s) URL", () => {
    expect(() => routeGuard({ redirect: "//evil.test" })).toThrow(
      "redirect must be a path",
    );
    expect(() => routeGuard({ redirect: "javascript:alert(1)" })).toThrow(
      "redirect must be a path",
    );
    expect(() =>
      routeGuard({ redirect: "/signin", authenticated: "//evil.test" }),
    ).toThrow("authenticated must be a path");
  });

  describe("external redirects", () => {
    const assign = vi.fn();
    const stubWindow = () => vi.stubGlobal("window", { location: { assign } });
    afterEach(() => {
      assign.mockClear();
      vi.unstubAllGlobals();
    });

    it("loads an absolute login URL as a whole page and stays on the current page", async () => {
      stubWindow();
      const router = setup({ redirect: "https://auth.example.com/login" }, {});
      await router.push("/");
      await router.push("/dashboard/settings?tab=a");
      expect(assign).toHaveBeenCalledWith(
        "https://auth.example.com/login?redirect=%2Fdashboard%2Fsettings%3Ftab%3Da",
      );
      expect(router.currentRoute.value.path).toBe("/");
    });

    it("loads a path of the site as a whole page with { to, external }", async () => {
      stubWindow();
      const router = setup(
        { redirect: { to: "/login-page", external: true } },
        {},
      );
      await router.push("/dashboard");
      expect(assign).toHaveBeenCalledWith("/login-page?redirect=%2Fdashboard");
    });

    it("uses it for forbidden, authenticated and onSession too", async () => {
      stubWindow();
      const asMember = setup(
        {
          role: (s: any) => s.role,
          roles: { "/dashboard/settings": ["admin"] },
          forbidden: { to: "/upgrade", external: true },
          authenticated: { to: "/app", external: true },
        },
        { role: "member" },
      );
      await asMember.push("/dashboard/settings");
      expect(assign).toHaveBeenLastCalledWith("/upgrade");
      await asMember.push("/signin");
      expect(assign).toHaveBeenLastCalledWith("/app");

      const banned = setup(
        {
          onSession: ({ redirect }) => redirect("/banned", { external: true }),
        },
        user,
      );
      await banned.push("/dashboard");
      expect(assign).toHaveBeenLastCalledWith("/banned");
    });

    it("keeps a plain path redirect inside the app", async () => {
      stubWindow();
      const router = setup({}, {});
      await router.push("/dashboard");
      expect(router.currentRoute.value.path).toBe("/signin");
      expect(assign).not.toHaveBeenCalled();
    });

    it("hands the URL to the server render, which answers with a redirect", async () => {
      const app = createApp(Page);
      const payload = { server: true, data: {}, errors: {} } as any;
      app.provide(APP_KEY, app);
      app.provide(PAYLOAD_KEY, payload);
      const router = setup(
        { redirect: { to: "/login-page", external: true } },
        {},
        {},
        app,
      );
      await router.push("/dashboard");
      expect(payload.externalRedirect).toBe(
        "/login-page?redirect=%2Fdashboard",
      );
    });
  });

  it("keeps a role out of the pages its roles rule lists, sending it to forbidden", async () => {
    const options = {
      role: (s: any) => s.role,
      roles: { "/dashboard/settings": ["admin"] },
      forbidden: "/",
    };
    const asMember = setup(options, { role: "member" });
    await asMember.push("/dashboard");
    expect(asMember.currentRoute.value.path).toBe("/dashboard");
    await asMember.push("/dashboard/settings");
    expect(asMember.currentRoute.value.path).toBe("/");

    const asAdmin = setup(options, { role: "admin" });
    await asAdmin.push("/");
    await asAdmin.push("/dashboard/settings");
    expect(asAdmin.currentRoute.value.path).toBe("/dashboard/settings");

    // Without a role in the session (e.g. not in `session.expose`) nothing opens
    const noRole = setup(options, user);
    await noRole.push("/dashboard/settings");
    expect(noRole.currentRoute.value.path).toBe("/");
  });

  it("needs role when roles is set", () => {
    expect(() =>
      routeGuard({ redirect: "/signin", roles: { "/a": "admin" } }),
    ).toThrow("`roles` needs a `role` function");
  });
});
