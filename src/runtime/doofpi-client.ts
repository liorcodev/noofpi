import { createClient, type ClientFetch } from "doofpi";
import type Doofpi from "doofpi";
import { inject, type InjectionKey } from "vue";
import { routeLocationKey } from "vue-router";
import { FETCH_MODES, type FetchMode } from "../fetch-mode";
import { endsSession, type ResolvedClearOn } from "../session-clear";
import { recordFetch, type RequestLog } from "./inspector";
import {
  resolveFetchMode,
  usesFetchMode,
  type RouteRules,
} from "../route-rules";

export const PROXY_PREFIX = "/_noofpi/proxy";

/** doofpi's `Routes` type is not exported, but it is the constraint of `routes()` */
export type Routes = Parameters<Doofpi["routes"]>[0];

/**
 * Registers the routes types of the doofpi clients, so they are typed without a generic. Augment it yourself:
 * - `remoteRoutes`: the routes of the remote API, used by `dfetch`, `pfetch` and `sfetch`
 * - `localRoutes`: the routes of `server/doofpi.ts`, used by `lfetch`. Filled in by the `.noofpi/doofpi.d.ts` that
 *   noofpi generates (its `routes` export), so you rarely set it
 * - `routes`: used by every mode that has no `localRoutes` / `remoteRoutes`
 * - `defaultFetch`: the `doofpi.fetch` mode of the config (also filled in by `.noofpi/doofpi.d.ts`). A call without
 *   `{ mode }` is typed for it, so it cannot see `routeRules[...].fetch`: pass `{ mode }` where a page differs
 */
export interface Register {}

/** The `routes` registered through {@link Register}, `any` when there are none */
export type RegisteredRoutes = Register extends {
  routes: infer R extends Routes;
}
  ? R
  : any;

type LocalOnly = Register extends { localRoutes: infer R extends Routes }
  ? R
  : never;
type RemoteOnly = Register extends { remoteRoutes: infer R extends Routes }
  ? R
  : never;
type OrRoutes<R> = [R] extends [never] ? RegisteredRoutes : R;

/** The `localRoutes` registered through {@link Register}, else {@link RegisteredRoutes} */
export type RegisteredLocalRoutes = OrRoutes<LocalOnly>;
/** The `remoteRoutes` registered through {@link Register}, else {@link RegisteredRoutes} */
export type RegisteredRemoteRoutes = OrRoutes<RemoteOnly>;

type DefaultFetch = Register extends { defaultFetch: infer F extends FetchMode }
  ? F
  : undefined;
type REMOTE_MODES = "dfetch" | "pfetch" | "sfetch";

/** Without a default mode: `routes`, else the remote routes, else the local ones, else `any` */
type UnmodedRoutes = Register extends { routes: infer R extends Routes }
  ? R
  : [RemoteOnly] extends [never]
    ? [LocalOnly] extends [never]
      ? any
      : LocalOnly
    : RemoteOnly;

/**
 * The routes of a fetch mode: `lfetch` -> local, the other modes -> remote. `undefined` (or a mode that is not a single
 * literal) is the `defaultFetch` mode of the config.
 */
export type RoutesForMode<M extends FetchMode | undefined = undefined> = [
  M,
] extends ["lfetch"]
  ? RegisteredLocalRoutes
  : [M] extends [REMOTE_MODES]
    ? RegisteredRemoteRoutes
    : [DefaultFetch] extends ["lfetch"]
      ? RegisteredLocalRoutes
      : [DefaultFetch] extends [REMOTE_MODES]
        ? RegisteredRemoteRoutes
        : UnmodedRoutes;

export type DoofpiClient<R extends Routes = RegisteredRoutes> = ReturnType<
  typeof createClient<R>
>;

/** One client per fetch mode, picked by URL path (`routeRules[...].fetch`) or explicitly */
export interface DoofpiClients {
  forPath(pathname: string): DoofpiClient;
  /** The client of an explicit mode; it must be enabled by `doofpi.fetch` or a `routeRules[...].fetch` (`lfetch` always is) */
  forMode(mode: FetchMode): DoofpiClient;
  /** The doofpi root path of the API (`doofpi.root`) */
  root: string;
  /** Path of the navigation in progress, so route middleware gets the client of the page it is going to */
  pending?: string;
}

export interface UseDoofpiOptions {
  /** Use this fetch mode instead of the one of the current page */
  mode?: FetchMode;
}

export const DOOFPI_KEY: InjectionKey<DoofpiClients> = Symbol("noofpi:doofpi");

/**
 * The doofpi client for the `doofpi.fetch` mode that applies to the current page (`routeRules[...].fetch` or the global
 * one), or for an explicit `{ mode }` (e.g. `useDoofpi({ mode: "sfetch" })`, which must be enabled in the config).
 * Call it inside `setup()` (or `app.runWithContext`); layouts and `app.vue` are set up once, so they keep the
 * client of the first page. Typed by the `Register` routes of the mode (`localRoutes` for `lfetch`, `remoteRoutes` for
 * the others, see {@link Register}); pass a routes type to override it: `useDoofpi<OtherRoutes>()`.
 */
export function useDoofpi<M extends FetchMode | undefined = undefined>(
  options?: UseDoofpiOptions & { mode?: M },
): DoofpiClient<RoutesForMode<M>>;
export function useDoofpi<R extends Routes>(
  options?: UseDoofpiOptions,
): DoofpiClient<R>;
export function useDoofpi(options?: UseDoofpiOptions): DoofpiClient<any> {
  const clients = inject(DOOFPI_KEY, null);
  if (!clients)
    throw new Error(
      "[noofpi] useDoofpi() must be called inside setup() or app.runWithContext()",
    );
  if (options?.mode) return clients.forMode(options.mode);
  // Without a router (plain Vue apps, tests) there are no route rules to apply
  const path = clients.pending ?? inject(routeLocationKey, null)?.path ?? "/";
  return clients.forPath(path);
}

export interface DoofpiClientConfig {
  fetch: FetchMode;
  url: string | undefined;
  root: string;
  /** `session.clearOn`: a `dfetch` / `sfetch` response with one of these statuses ends the session */
  clearOn?: ResolvedClearOn;
}

export interface DoofpiClientContext {
  /** `true` while rendering on the server */
  server: boolean;
  /** Origin of the noofpi server */
  origin: string;
  cookie?: string;
  /** In-process fetch into the noofpi server (server only) */
  fetch?: ClientFetch;
  /** Dev request inspector: every request of the clients is recorded here */
  log?: RequestLog;
  /** Ends the visitor's session; called when a response matches `clearOn`. `viaServer`: the server already cleared the cookie with that response */
  clearSession?: (viaServer: boolean) => void | Promise<void>;
}

const browserBlocked: ClientFetch = () =>
  Promise.reject(
    new Error(
      '[noofpi] doofpi.fetch is "sfetch": doofpi requests are only allowed on the server',
    ),
  );

export function createDoofpiClients(
  config: DoofpiClientConfig,
  rules: RouteRules | undefined,
  ctx: DoofpiClientContext,
): DoofpiClients {
  const clients = new Map<FetchMode, DoofpiClient>();
  const forMode = (mode: FetchMode) => {
    let client = clients.get(mode);
    if (!client) {
      client = createDoofpiClient({ ...config, fetch: mode }, ctx);
      clients.set(mode, client);
    }
    return client;
  };
  return {
    root: config.root,
    forPath: (pathname) =>
      forMode(resolveFetchMode(config.fetch, rules, pathname)),
    forMode(mode) {
      if (!FETCH_MODES.includes(mode))
        throw new Error(
          `[noofpi] useDoofpi({ mode }) must be one of ${FETCH_MODES.join(", ")} (got "${String(mode)}")`,
        );
      // The proxy, the browser's `doofpi.url` and the url check are decided by the config, so a mode must be enabled there
      if (mode !== "lfetch" && !usesFetchMode(config.fetch, rules, mode))
        throw new Error(
          `[noofpi] useDoofpi({ mode: "${mode}" }) needs "${mode}" in the config: set doofpi.fetch or a routeRules[...].fetch to "${mode}"`,
        );
      return forMode(mode);
    },
  };
}

export function createDoofpiClient(
  config: DoofpiClientConfig,
  ctx: DoofpiClientContext,
): DoofpiClient {
  const { server, origin } = ctx;
  const cookie =
    server && ctx.cookie ? { headers: { cookie: ctx.cookie } } : undefined;

  // Only with the dev request inspector: the client's `fetch` (the global one by default) records its requests
  const track = (fetch: ClientFetch | undefined): ClientFetch | undefined =>
    ctx.log
      ? recordFetch(
          fetch ?? ((input, init) => globalThis.fetch(input, init)),
          ctx.log,
          {
            side: server ? "server" : "browser",
            mode: config.fetch,
            transport: fetch && fetch === ctx.fetch ? "in-process" : "http",
          },
        )
      : fetch;

  // The browser reports a response that ends the session. `dfetch` / `sfetch` do not pass through this server, so it
  // has to be told (`viaServer: false`); `pfetch` / `lfetch` already cleared the cookie with that response. While
  // rendering, `pfetch` / `lfetch` are seen by the handler itself
  const watchStatus = (
    fetch: ClientFetch | undefined,
    viaServer: boolean,
  ): ClientFetch | undefined => {
    const { clearOn } = config;
    if (!clearOn || !ctx.clearSession || (viaServer && server)) return fetch;
    return async (input, init) => {
      const response = await (fetch ?? ((i, o) => globalThis.fetch(i, o)))(
        input,
        init,
      );
      const href = String(input);
      if (
        endsSession(
          clearOn,
          response.status,
          new URL(href, origin).pathname,
          config.root,
        )
      )
        await ctx.clearSession!(viaServer);
      return response;
    };
  };

  switch (config.fetch) {
    case "dfetch":
      return createClient<any>({
        url: config.url!,
        root: config.root,
        fetch: watchStatus(track(undefined), false),
      });
    case "sfetch":
      return createClient<any>({
        url: config.url ?? origin,
        root: config.root,
        fetch: watchStatus(track(server ? undefined : browserBlocked), false),
      });
    case "pfetch":
      return createClient<any>({
        url: origin,
        root: PROXY_PREFIX + config.root,
        init: cookie,
        // On the server the proxy is called in-process, so the same proxy hook applies as in the browser
        fetch: watchStatus(track(server ? ctx.fetch : undefined), true),
      });
    case "lfetch":
      return createClient<any>({
        url: origin,
        root: config.root,
        init: cookie,
        fetch: watchStatus(track(server ? ctx.fetch : undefined), true),
      });
  }
}
