import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import {
  PAYLOAD_KEY,
  useAsyncData,
  type NoofpiPayloadState,
} from "../src/runtime/async-data";
import {
  createLoadingState,
  installLoadingHooks,
  LOADING_KEY,
  useLoadingIndicator,
  type UseLoadingIndicatorOptions,
} from "../src/runtime/loading";

const Page = { render: () => null };

// The indicator reacts to the app's state after two microtask rounds
const settle = async () => {
  for (let i = 0; i < 10; i++) await nextTick();
};

function setup(options?: UseLoadingIndicatorOptions, server = false) {
  const state = createLoadingState(server);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: Page },
      { path: "/a", component: Page },
      { path: "/b", component: Page },
    ],
  });
  installLoadingHooks(router, state);
  const payload: NoofpiPayloadState = { server, data: {}, errors: {} };
  const app = createApp(Page)
    .use(router)
    .provide(LOADING_KEY, state)
    .provide(PAYLOAD_KEY, payload);
  const indicator = app.runWithContext(() => useLoadingIndicator(options));
  const run = <T>(fn: () => T) => app.runWithContext(fn);
  return { indicator, router, state, run };
}

describe("useLoadingIndicator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is loading from start() to finish(), with a progress that creeps toward 90 and ends at 100", () => {
    const { indicator } = setup({ duration: 1000 });
    expect(indicator.isLoading.value).toBe(false);
    indicator.start();
    expect(indicator.isLoading.value).toBe(true);
    expect(indicator.progress.value).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(indicator.progress.value).toBeGreaterThan(50);
    expect(indicator.progress.value).toBeLessThan(90);
    indicator.finish();
    expect(indicator.isLoading.value).toBe(false);
    expect(indicator.progress.value).toBe(100);
    vi.advanceTimersByTime(1000);
    expect(indicator.progress.value).toBe(100);
  });

  it("starts the progress over when it starts again", () => {
    const { indicator } = setup();
    indicator.start();
    vi.advanceTimersByTime(500);
    indicator.finish();
    indicator.start();
    expect(indicator.progress.value).toBe(0);
    expect(indicator.isLoading.value).toBe(true);
  });

  it("is shared by the whole app", () => {
    const { indicator, run } = setup();
    expect(run(() => useLoadingIndicator({ duration: 1 }))).toBe(indicator);
  });

  it("does nothing on the server", () => {
    const { indicator } = setup(undefined, true);
    indicator.start();
    vi.advanceTimersByTime(1000);
    expect(indicator.isLoading.value).toBe(false);
    expect(indicator.progress.value).toBe(0);
  });

  it("follows a client navigation, but not the first one", async () => {
    const { indicator, router } = setup();
    let release = () => {};
    router.beforeEach((to) =>
      to.path === "/b"
        ? new Promise<void>((resolve) => (release = resolve))
        : undefined,
    );
    await router.push("/a");
    expect(indicator.isLoading.value).toBe(false);
    const navigation = router.push("/b");
    await settle();
    expect(indicator.isLoading.value).toBe(true);
    release();
    await navigation;
    await settle();
    vi.advanceTimersByTime(300);
    expect(indicator.isLoading.value).toBe(false);
  });

  it("ends when a navigation is aborted", async () => {
    const { indicator, router } = setup();
    await router.push("/a");
    router.beforeEach((to) => (to.path === "/b" ? false : undefined));
    await router.push("/b");
    await settle();
    vi.advanceTimersByTime(300);
    expect(indicator.isLoading.value).toBe(false);
  });

  it("counts the fetches a navigation's page starts, and only those", async () => {
    const { indicator, router, state, run } = setup();
    await router.push("/a");
    let finish = () => {};
    const fetch = () =>
      new Promise<null>((resolve) => (finish = () => resolve(null)));
    let keys = 0;
    const mount = () => run(() => useAsyncData(`k${keys++}`, fetch));

    // The page of `/b` mounts in the render that follows the navigation
    router.afterEach((to) => {
      if (to.path === "/b") mount();
    });
    await router.push("/b");
    expect(state.fetches.value).toBe(1);
    await nextTick();
    await nextTick();
    expect(indicator.isLoading.value).toBe(true);
    finish();
    await nextTick();
    await settle();
    vi.advanceTimersByTime(300);
    expect(indicator.isLoading.value).toBe(false);

    mount();
    expect(state.fetches.value).toBe(0);
    expect(indicator.isLoading.value).toBe(false);
    finish();
  });

  it("throws outside an app", () => {
    expect(() => useLoadingIndicator()).toThrow("[noofpi]");
  });
});
