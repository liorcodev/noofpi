import { describe, expect, it } from "vitest";
import { createApp } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { enumCodec } from "../src/cookies";
import { PAYLOAD_KEY } from "../src/runtime/async-data";
import { useRouteQuery } from "../src/runtime/route-query";

const Page = { render: () => null };

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function setup(url = "/users", server = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/users", component: Page },
      { path: "/other", component: Page },
    ],
  });
  const app = createApp(Page)
    .use(router)
    .provide(PAYLOAD_KEY, { server, data: {}, errors: {} });
  await router.push(url);
  const run = <T>(fn: () => T) => app.runWithContext(fn);
  const location = () => router.currentRoute.value.fullPath;
  return { router, run, location };
}

describe("useRouteQuery", () => {
  it("reads the URL with the type of the default, and falls back to it", async () => {
    const { run } = await setup(
      "/users?page=3&open=true&tag=a&tag=b&size=big&sort=up&q=x&q=y",
    );
    expect(run(() => useRouteQuery("page", { default: 1 })).value).toBe(3);
    expect(run(() => useRouteQuery("open", { default: false })).value).toBe(
      true,
    );
    expect(
      run(() => useRouteQuery("tag", { default: [] as string[] })).value,
    ).toEqual(["a", "b"]);
    expect(run(() => useRouteQuery("size", { default: 10 })).value).toBe(10);
    expect(
      run(() =>
        useRouteQuery("sort", {
          codec: enumCodec(["new", "old"]),
          default: "new",
        }),
      ).value,
    ).toBe("new");
    expect(run(() => useRouteQuery("q")).value).toBe("x");
    expect(run(() => useRouteQuery("none")).value).toBeUndefined();
  });

  it("writes the URL, leaving out the default and keeping the rest and the hash", async () => {
    const { run, location } = await setup("/users?keep=1#top");
    const page = run(() => useRouteQuery("page", { default: 1 }));
    page.value = 2;
    expect(page.value).toBe(2);
    await settle();
    expect(location()).toBe("/users?keep=1&page=2#top");
    page.value = 1;
    await settle();
    expect(location()).toBe("/users?keep=1#top");
  });

  it("removes the parameter for undefined", async () => {
    const { run, location } = await setup("/users?q=a");
    const q = run(() => useRouteQuery("q"));
    q.value = undefined;
    await settle();
    expect(location()).toBe("/users");
  });

  it("follows navigations", async () => {
    const { run, router } = await setup();
    const page = run(() => useRouteQuery("page", { default: 1 }));
    expect(page.value).toBe(1);
    await router.push("/users?page=4");
    expect(page.value).toBe(4);
  });

  it("makes one navigation of several changes, also while one is under way", async () => {
    const { run, router, location } = await setup();
    let release = () => {};
    let block = true;
    router.beforeEach(() =>
      block ? new Promise<void>((resolve) => (release = resolve)) : undefined,
    );
    let navigations = 0;
    router.afterEach((_to, _from, failure) => {
      if (!failure) navigations++;
    });
    const page = run(() => useRouteQuery("page", { default: 1 }));
    const q = run(() => useRouteQuery("q"));
    const tag = run(() => useRouteQuery("tag", { default: [] as string[] }));

    page.value = 2;
    q.value = "a";
    await settle();
    block = false;
    tag.value = ["x", "y"];
    await settle();
    release();
    await settle();

    expect(location()).toBe("/users?page=2&q=a&tag=x&tag=y");
    expect(navigations).toBe(1);
  });

  it("replaces the history entry unless asked to push", async () => {
    const { run, router, location } = await setup("/other");
    await router.push("/users");
    const replaced = run(() => useRouteQuery("a"));
    replaced.value = "1";
    await settle();
    router.back();
    await settle();
    expect(location()).toBe("/other");

    await router.push("/users");
    const pushed = run(() => useRouteQuery("b", { history: "push" }));
    pushed.value = "1";
    await settle();
    router.back();
    await settle();
    expect(location()).toBe("/users");
  });

  it("goes back to the URL when a navigation is refused", async () => {
    const { run, router } = await setup();
    router.beforeEach(() => false);
    const page = run(() => useRouteQuery("page", { default: 1 }));
    page.value = 2;
    await settle();
    expect(page.value).toBe(1);
  });

  it("does not cancel a navigation to another page that follows a change", async () => {
    const { run, router, location } = await setup();
    const q = run(() => useRouteQuery("q"));
    q.value = "a";
    await router.push("/other");
    await settle();
    expect(location()).toBe("/other");
  });

  it("only reads on the server", async () => {
    const { run, location } = await setup("/users?page=2", true);
    const page = run(() => useRouteQuery("page", { default: 1 }));
    page.value = 5;
    await settle();
    expect(page.value).toBe(2);
    expect(location()).toBe("/users?page=2");
  });
});
