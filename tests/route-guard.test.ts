import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import {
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

    await router.push("/");
    await router.push({ path: "/signin", query: { redirect: "//evil.test" } });
    expect(router.currentRoute.value.path).toBe("/dashboard");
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
    expect(onSession).toHaveBeenLastCalledWith(user);

    await router.push("/dashboard");
    expect(onSession).toHaveBeenCalledTimes(2);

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

  it("rejects a redirect that is not a local path", () => {
    expect(() => routeGuard({ redirect: "https://evil.test" })).toThrow(
      "redirect must be a path",
    );
    expect(() =>
      routeGuard({ redirect: "/signin", authenticated: "//evil.test" }),
    ).toThrow("authenticated must be a path");
  });
});
