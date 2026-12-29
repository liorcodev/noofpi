import { DoofpiClientError } from "doofpi";
import { describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import { useDoofpiAction } from "../src/runtime/action";
import { defineAuth } from "../src/runtime/auth";
import { useAsyncData } from "../src/runtime/async-data";
import { invalidateData } from "../src/runtime/invalidate";
import { callWithRetry } from "../src/runtime/retry";
import { safeDoofpi } from "../src/runtime/safe-doofpi";
import { useDoofpi } from "../src/runtime/doofpi-client";
import { useSession } from "../src/runtime/session";
import { mockDoofpi, mockError, withNoofpi } from "../src/test";

const network = () => new TypeError("fetch failed");

describe("retry and timeout", () => {
  it("retries a failure without an answer until it works", async () => {
    let calls = 0;
    const result = await callWithRetry(
      async () => {
        if (++calls < 3) throw network();
        return "ok";
      },
      { retry: 2, retryDelay: 0 },
    );
    expect([result, calls]).toEqual(["ok", 3]);
  });

  it("never retries an error the API answered with", async () => {
    let calls = 0;
    await expect(
      callWithRetry(
        async () => {
          calls++;
          throw mockError(500);
        },
        { retry: 3, retryDelay: 0 },
      ),
    ).rejects.toBeInstanceOf(DoofpiClientError);
    expect(calls).toBe(1);
  });

  it("gives up after the retries and throws the last error", async () => {
    let calls = 0;
    await expect(
      callWithRetry(
        async () => {
          calls++;
          throw network();
        },
        { retry: 1, retryDelay: 0 },
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(calls).toBe(2);
  });

  it("times a slow call out as status 0 and aborts its signal", async () => {
    let signal: AbortSignal | undefined;
    const result = await safeDoofpi(
      (s) => {
        signal = s;
        return new Promise<never>(() => {});
      },
      { timeout: 10 },
    );
    expect("error" in result && result.error.status).toBe(0);
    expect(signal?.aborted).toBe(true);
  });
});

describe("useDoofpiAction", () => {
  const setup = (options = {}, fn = async () => 42) =>
    withNoofpi(() => useDoofpiAction(fn, options)).result;

  it("tracks pending and keeps the data, running the callbacks in order", async () => {
    const order: string[] = [];
    const action = setup({
      onSuccess: (data: number) => order.push(`success ${data}`),
      onError: () => order.push("error"),
      finally: () => order.push("finally"),
    });
    const running = action.run();
    expect(action.pending.value).toBe(true);
    expect(await running).toEqual({ data: 42 });
    expect([action.pending.value, action.data.value]).toEqual([false, 42]);
    expect(order).toEqual(["success 42", "finally"]);
  });

  it("keeps the error until the next run clears it", async () => {
    let fail = true;
    const action = setup({}, async () => {
      if (fail) throw mockError(403, "No");
      return 1;
    });
    await action.run();
    expect(action.error.value?.status).toBe(403);
    fail = false;
    const running = action.run();
    expect(action.error.value).toBeNull();
    await running;
    action.reset();
    expect([action.data.value, action.error.value]).toEqual([undefined, null]);
  });

  it("ignores a run while another is in progress", async () => {
    const fn = vi.fn(async () => 1);
    const action = setup({}, fn);
    const first = action.run();
    expect(action.run()).toBe(first);
    await first;
    expect(fn).toHaveBeenCalledTimes(1);
    await action.run();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("fetches the invalidated data again after a success and not after a failure", async () => {
    let value = 0;
    const holder = withNoofpi(() => ({
      list: useAsyncData("users", async () => ++value),
      add: useDoofpiAction(async () => "added", { invalidate: "users" }),
      fail: useDoofpiAction(
        async () => {
          throw mockError(400);
        },
        { invalidate: "users" },
      ),
    })).result;
    await vi.waitFor(() => expect(holder.list.data.value).toBe(1));
    await holder.fail.run();
    expect(holder.list.data.value).toBe(1);
    await holder.add.run();
    expect(holder.list.data.value).toBe(2);
  });
});

describe("invalidateData", () => {
  it("matches a key and the keys that continue it after a colon", async () => {
    const counts = { user: 0, users: 0, "users:5": 0 };
    const app = withNoofpi(() => {
      for (const key of Object.keys(counts) as (keyof typeof counts)[])
        useAsyncData(key, async () => ++counts[key]);
    });
    await vi.waitFor(() => expect(counts["users:5"]).toBe(1));
    await invalidateData("users");
    expect(counts).toEqual({ user: 1, users: 2, "users:5": 2 });
    app.unmount();
    await invalidateData("users");
    expect(counts.users).toBe(2);
  });
});

describe("useAsyncData retry", () => {
  it("retries the handler on a failure without an answer", async () => {
    let calls = 0;
    const { result } = withNoofpi(() =>
      useAsyncData(
        "retried",
        async () => {
          if (++calls < 2) throw network();
          return "ok";
        },
        { retry: 1, retryDelay: 0 },
      ),
    );
    await vi.waitFor(() => expect(result.data.value).toBe("ok"));
    expect(calls).toBe(2);
  });
});

describe("defineAuth", () => {
  const credentials = { username: "ada" };
  const make = (overrides = {}) => {
    const mock = mockDoofpi({
      "auth.signIn.write": () => ({ ok: true }),
      "auth.signOut.write": () => ({ ok: true }),
      "me.read": vi.fn(() => ({ name: "Ada" })),
    });
    const useAuth = defineAuth({
      user: (client: any) => client.me.read(),
      signIn: (client: any, c: typeof credentials) =>
        client.auth.signIn.write(c),
      signOut: (client: any) => client.auth.signOut.write(),
      afterSignIn: "/dashboard",
      afterSignOut: "/signin",
      ...overrides,
    });
    return { mock, useAuth };
  };

  it("signs in, loads the user and goes to the configured page", async () => {
    const { mock, useAuth } = make();
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
    });
    expect(auth.user.value).toBeNull();
    const result = await auth.signIn(credentials, { redirect: false });
    expect(result).toEqual({ data: { ok: true } });
    expect(auth.user.value).toEqual({ name: "Ada" });
    expect(mock.calls.map((call) => call.path)).toEqual(["auth.signIn", "me"]);
  });

  it("keeps the error of a failed sign-in and does not load the user", async () => {
    const mock = mockDoofpi({
      "auth.signIn.write": () => {
        throw mockError(401, "Wrong password");
      },
    });
    const { useAuth } = make();
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
    });
    await auth.signIn(credentials);
    expect(auth.error.value?.message).toBe("Wrong password");
    expect(auth.user.value).toBeNull();
    expect(auth.pending.value).toBe(false);
  });

  it("clears the user on sign-out, also when used as an event handler", async () => {
    const { mock, useAuth } = make({ afterSignOut: "/signin" });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      state: { "noofpi:auth:user": { name: "Ada" } },
    });
    expect(auth.user.value).toEqual({ name: "Ada" });
    await auth.signOut({ redirect: false });
    expect(auth.user.value).toBeNull();
  });

  it("ignores the event an event handler gets", async () => {
    const { mock, useAuth } = make();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/:p(.*)*", component: { render: () => null } }],
    });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      router,
      state: { "noofpi:auth:user": { name: "Ada" } },
    });
    await auth.signOut(new Event("click"));
    expect(auth.user.value).toBeNull();
    expect(router.currentRoute.value.path).toBe("/signin");
  });

  it("retries a sign-in that gets no answer, with the config's default or the call's own", async () => {
    let calls = 0;
    const mock = mockDoofpi({
      "auth.signIn.write": () => {
        if (++calls < 3) throw network();
        return { ok: true };
      },
      "me.read": () => ({ name: "Ada" }),
    });
    const { useAuth } = make({ retry: 2, retryDelay: 0 });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
    });
    expect(await auth.signIn(credentials, { redirect: false })).toEqual({
      data: { ok: true },
    });
    expect(calls).toBe(3);
    calls = 0;
    const result = await auth.signIn(credentials, {
      redirect: false,
      retry: 0,
    });
    expect("error" in result && result.error.status).toBe(0);
    expect(calls).toBe(1);
  });

  it("lets a call override the config's external", async () => {
    const { mock, useAuth } = make({ external: true });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/:p(.*)*", component: { render: () => null } }],
    });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      router,
    });
    // `external: true` would need a browser to load a whole page
    await auth.signIn(credentials, { external: false });
    expect(router.currentRoute.value.path).toBe("/dashboard");
  });

  it("ignores a ?redirect= that browsers read as another site", async () => {
    const { mock, useAuth } = make();
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/:p(.*)*", component: { render: () => null } }],
    });
    await router.push({
      path: "/signin",
      query: { redirect: "/\t/evil.test" },
    });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      router,
    });
    await auth.signIn(credentials);
    expect(router.currentRoute.value.path).toBe("/dashboard");
  });

  it("keeps one user per key", async () => {
    const { mock, useAuth } = make({ key: "admin" });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      state: { "noofpi:auth:user": { name: "Other" }, admin: { name: "Ada" } },
    });
    expect(auth.user.value).toEqual({ name: "Ada" });
  });

  it("refresh() leaves no user when the call fails and runs the callbacks", async () => {
    const { useAuth } = make();
    const mock = mockDoofpi({
      "me.read": () => {
        throw mockError(401);
      },
    });
    const { result: auth } = withNoofpi(() => useAuth(), {
      client: mock.client,
      state: { "noofpi:auth:user": { name: "Ada" } },
    });
    const order: string[] = [];
    const result = await auth.refresh({
      onSuccess: () => order.push("success"),
      onError: (error) => order.push(`error ${error.status}`),
      finally: () => order.push("finally"),
    });
    expect("error" in result).toBe(true);
    expect(auth.user.value).toBeNull();
    expect(order).toEqual(["error 401", "finally"]);
  });
});

describe("noofpi/test", () => {
  it("answers from the handlers and records the calls", async () => {
    const { client, calls } = mockDoofpi({
      "users.get.read": (input: { id: number }) => ({ id: input.id }),
    });
    const { result } = withNoofpi(() => useDoofpi() as any, { client });
    expect(await result.users.get.read({ id: 7 })).toEqual({ id: 7 });
    expect(calls).toEqual([
      { path: "users.get", method: "read", args: [{ id: 7 }] },
    ]);
    await expect(result.users.list.read()).rejects.toThrow("no mock for");
  });

  it("seeds the session", () => {
    const { result } = withNoofpi(() => useSession(), {
      session: { role: "admin" },
    });
    expect(result.data.value).toEqual({ role: "admin" });
  });
});
