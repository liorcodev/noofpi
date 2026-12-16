import { createApp, effectScope, type App } from "vue";
import type { Router } from "vue-router";
import { DoofpiClientError } from "doofpi";
import { PAYLOAD_KEY, type NoofpiPayloadState } from "../runtime/async-data";
import { DOOFPI_KEY } from "../runtime/doofpi-client";
import { setBrowserRouter } from "../runtime/navigate";
import { SESSION_STATE_KEY } from "../runtime/session";
import { setBrowserState } from "../runtime/state";

type Handler = (...args: any[]) => unknown;

// A test runner has no noofpi build, so `noofpi/runtime` (which needs its virtual modules) cannot be imported there;
// these are the composables a test runs, importable from here
export { defineAuth } from "../runtime/auth";
export { useDoofpiAction } from "../runtime/action";
export { useAsyncData } from "../runtime/async-data";
export { useDoofpi } from "../runtime/doofpi-client";
export { useDoofpiFetch } from "../runtime/doofpi-fetch";
export { useDoofpiForm } from "../runtime/form";
export { safeDoofpi } from "../runtime/safe-doofpi";
export { useSession } from "../runtime/session";
export { useState } from "../runtime/state";
export { classifyError } from "../classify-error";

/** A call a mock client received: `path` is the endpoint (`"v1.me.updateMe"`), `method` is `read`, `write`, ... */
export interface MockCall {
  path: string;
  method: string;
  args: unknown[];
}

export interface MockDoofpi<Client = any> {
  /** Use it as the doofpi client: `client.v1.me.getMeProfile.read()` */
  client: Client;
  /** Every call, in order */
  calls: MockCall[];
}

const METHODS = new Set(["read", "write", "upload", "download"]);

/**
 * A doofpi client that answers from `handlers` instead of a server. A key is the endpoint path and the method
 * (`"v1.me.getMeProfile.read"`); its value returns the result (or a promise), or throws, e.g. `mockError(404)`.
 * A call without a handler fails, so a test cannot depend on something it did not set up.
 *
 * ```ts
 * const { client, calls } = mockDoofpi({ "users.list.read": () => [{ id: 1 }] });
 * ```
 */
export function mockDoofpi<Client = any>(
  handlers: Record<string, Handler>,
): MockDoofpi<Client> {
  const calls: MockCall[] = [];
  const node = (path: string[]): any =>
    new Proxy(() => {}, {
      get(_, prop) {
        // `then` would make `await client.x` wait for a thenable that never resolves
        if (typeof prop !== "string" || prop === "then") return undefined;
        if (path.length && METHODS.has(prop)) {
          const endpoint = path.join(".");
          return async (...args: unknown[]) => {
            calls.push({ path: endpoint, method: prop, args });
            const handler = handlers[`${endpoint}.${prop}`];
            if (!handler)
              throw new Error(
                `[noofpi/test] no mock for "${endpoint}.${prop}": add it to mockDoofpi({ ... })`,
              );
            return handler(...args);
          };
        }
        return node([...path, prop]);
      },
    });
  return { client: node([]), calls };
}

/** An error like the one a doofpi API answers with: `throw mockError(404, "Not found")` */
export function mockError(
  status: number,
  message = "Error",
): DoofpiClientError {
  return new DoofpiClientError({ message, status });
}

export interface WithNoofpiOptions {
  /** The client `useDoofpi()` returns, usually `mockDoofpi(...).client` */
  client?: unknown;
  /** The browser-visible session `useSession()` reads */
  session?: Record<string, unknown>;
  /** Values of `useState` by key, as if the server had rendered them */
  state?: Record<string, unknown>;
  /** For `useRoute()` and `navigateTo()`: a router with `createMemoryHistory()` */
  router?: Router;
}

export interface NoofpiTestApp<T> {
  /** What `setup` returned */
  result: T;
  app: App;
  /** Stops the effects `setup` created and resets what the app set globally */
  unmount(): void;
}

/**
 * Runs `setup` the way a component's `setup()` runs inside a noofpi app, so `useDoofpi()`, `useState()`,
 * `useSession()`, `useAsyncData()`, `useDoofpiAction()` and `useAuth()` work without a server or a browser:
 *
 * ```ts
 * const { client } = mockDoofpi({ "users.remove.write": () => ({ ok: true }) });
 * const { result } = withNoofpi(() => useDoofpiAction(() => useDoofpi().users.remove.write()), { client });
 * await result.run();
 * ```
 */
export function withNoofpi<T>(
  setup: () => T,
  options: WithNoofpiOptions = {},
): NoofpiTestApp<T> {
  const payload: NoofpiPayloadState = {
    server: false,
    data: {},
    errors: {},
    state: {
      ...options.state,
      ...(options.session ? { [SESSION_STATE_KEY]: options.session } : {}),
    },
  };
  const client = options.client;
  const app = createApp({ render: () => null });
  app.provide(PAYLOAD_KEY, payload);
  app.provide(DOOFPI_KEY, {
    root: "/",
    forPath: () => client,
    forMode: () => client,
  } as any);
  if (options.router) app.use(options.router);
  setBrowserState(payload);
  setBrowserRouter(options.router);
  const scope = effectScope();
  const result = scope.run(() => app.runWithContext(setup)) as T;
  return {
    result,
    app,
    unmount() {
      scope.stop();
      setBrowserState(undefined);
      setBrowserRouter(undefined);
    },
  };
}
