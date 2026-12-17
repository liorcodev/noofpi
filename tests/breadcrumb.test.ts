import { describe, expect, it, vi } from "vitest";
import { createApp, effectScope, nextTick, ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import {
  PAYLOAD_KEY,
  type NoofpiPayloadState,
} from "../src/runtime/async-data";
import {
  useBreadcrumb,
  type UseBreadcrumbOptions,
} from "../src/runtime/breadcrumb";

const Page = { render: () => null };

async function setup(url: string, options?: UseBreadcrumbOptions) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: Page },
      { path: "/dashboard", component: Page },
      { path: "/dashboard/users", component: Page },
      { path: "/dashboard/users/:id", component: Page },
      { path: "/docs/:slug(.*)*", component: Page },
    ],
  });
  const payload: NoofpiPayloadState = { server: true, data: {}, errors: {} };
  const app = createApp(Page).use(router).provide(PAYLOAD_KEY, payload);
  await router.push(url);
  const scope = effectScope();
  const crumbs = app.runWithContext(() =>
    scope.run(() => useBreadcrumb(options)),
  )!;
  const withScope = <T>(fn: () => T) =>
    app.runWithContext(() => scope.run(fn)!);
  return { ...crumbs, router, scope, withScope };
}

describe("useBreadcrumb", () => {
  it("makes one crumb per segment, linking the ones that have a page", async () => {
    const { items } = await setup("/dashboard/users/42");
    expect(items.value).toEqual([
      { label: "Dashboard", to: "/dashboard" },
      { label: "Users", to: "/dashboard/users" },
      { label: "42" },
    ]);
  });

  it("leaves out the link of a segment without a page", async () => {
    const { items } = await setup("/dashboard/admin/users");
    expect(items.value.map((item) => item.to)).toEqual([
      "/dashboard",
      undefined,
      undefined,
    ]);
  });

  it("adds home first and skips leading segments", async () => {
    const home = { label: "Home", icon: "i-home", to: "/dashboard" };
    const { items } = await setup("/dashboard/users", { home, skip: 1 });
    expect(items.value).toEqual([home, { label: "Users" }]);
  });

  it("writes segments in title case and uses the options' labels first", async () => {
    const { items } = await setup("/dashboard/user-roles", {
      labels: { "/dashboard": "Console" },
    });
    expect(items.value.map((item) => item.label)).toEqual([
      "Console",
      "User roles",
    ]);
  });

  it("names the current page's crumb with the shorthand and follows the route", async () => {
    const { items, setLabel, router, withScope } =
      await setup("/dashboard/users/1");
    const name = ref<string | undefined>("Ann");
    withScope(() => setLabel(() => name.value));
    expect(items.value.at(-1)?.label).toBe("Ann");
    name.value = "Bob";
    await nextTick();
    expect(items.value.at(-1)?.label).toBe("Bob");
    await router.push("/dashboard/users/2");
    await nextTick();
    expect(items.value.at(-1)?.label).toBe("Bob");
    expect(items.value.map((item) => item.label)).toEqual([
      "Dashboard",
      "Users",
      "Bob",
    ]);
  });

  it("names any crumb by its path and beats the options' labels", async () => {
    const { items, setLabel, withScope } = await setup("/dashboard/users/1", {
      labels: { "/dashboard/users": "From options" },
    });
    withScope(() => setLabel("/dashboard/users", "Team"));
    expect(items.value.map((item) => item.label)).toEqual([
      "Dashboard",
      "Team",
      "1",
    ]);
  });

  it("sets icons from the options and from setLabel, with the page's winning", async () => {
    const { items, setLabel, withScope } = await setup("/dashboard/users/1", {
      icons: {
        "/dashboard": "i-from-options",
        "/dashboard/users": "i-from-options",
      },
    });
    expect(items.value.map((item) => item.icon)).toEqual([
      "i-from-options",
      "i-from-options",
      undefined,
    ]);
    withScope(() => {
      setLabel("/dashboard/users", { icon: "i-page" });
      setLabel({ label: "Ann", icon: "i-user" });
    });
    expect(items.value).toEqual([
      { label: "Dashboard", to: "/dashboard", icon: "i-from-options" },
      { label: "Users", to: "/dashboard/users", icon: "i-page" },
      { label: "Ann", icon: "i-user" },
    ]);
  });

  it("removes the icon when the page unmounts", async () => {
    const { items, setLabel, scope, withScope } =
      await setup("/dashboard/users/1");
    withScope(() => setLabel({ icon: "i-user" }));
    expect(items.value.at(-1)).toEqual({ label: "1", icon: "i-user" });
    scope.stop();
    expect(items.value.at(-1)).toEqual({ label: "1" });
  });

  it("removes the label when the page unmounts", async () => {
    const { items, setLabel, scope, withScope } =
      await setup("/dashboard/users/1");
    withScope(() => setLabel("Ann"));
    expect(items.value.at(-1)?.label).toBe("Ann");
    scope.stop();
    expect(items.value.at(-1)?.label).toBe("1");
  });

  it("warns about a path that is not a part of the route", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { setLabel, withScope } = await setup("/dashboard/users");
    withScope(() => setLabel("/elsewhere", "Nope"));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
