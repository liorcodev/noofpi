import { createApp, createSSRApp, ref, watch, type App } from "vue";
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  type Router,
} from "vue-router";
import { publicConfig, serverConfig } from "virtual:noofpi/config";
import routes from "virtual:noofpi/routes";
import routeMiddleware from "virtual:noofpi/middleware";
import appPlugins from "virtual:noofpi/plugins";
import AppRoot from "virtual:noofpi/app-root";
import ErrorPage from "virtual:noofpi/error";
import { i18nConfig, messageFiles, messageLoaders } from "virtual:noofpi/i18n";
import { readPayload, readRuntime } from "../payload";
import type { EnvConfigValues } from "../env-config";
import { ENV_CONFIG_KEY, setBrowserEnvConfig } from "./env-config";
import {
  LOCALE_COOKIE,
  matchLocale,
  parseAcceptLanguage,
  pickLocale,
  textDirection,
} from "../i18n";
import { isServerRendered } from "../route-rules";
import { PAYLOAD_KEY, type NoofpiPayloadState } from "./async-data";
import { installLoaders, LOADER_KEY, type Loaders } from "./loader";
import {
  createLoadingState,
  installLoadingHooks,
  LOADING_KEY,
} from "./loading";
import {
  createDoofpiClients,
  DOOFPI_KEY,
  type DoofpiClientContext,
} from "./doofpi-client";
import {
  applyHeadToDocument,
  createHeadManager,
  HEAD_KEY,
  type HeadManager,
} from "./head";
import {
  APP_KEY,
  createMiddlewareGuard,
  createMiddlewareRegistry,
} from "./middleware";
import { setBrowserRouter } from "./navigate";
import { runPlugins } from "./plugins";
import { REQUEST_KEY } from "./request";
import { refreshSession, SESSION_STATE_KEY } from "./session";
import { SESSION_PATH } from "../server/types";
import { clearRedirectTarget } from "../session-clear";
import { seedState, setBrowserState, stateOf } from "./state";
import type { SessionData } from "../session";
import { addEntries, createRequestLog, type RequestLog } from "./inspector";
import { createCookieJar, type CookieJar } from "../cookies";
import type { NoofpiErrorData } from "../error";
import { COOKIES_KEY, createBrowserCookieJar } from "./cookie";
import { catalogFromFiles, createI18n, I18N_KEY, type I18n } from "./i18n";
import {
  bindBrowserErrorPage,
  createRootComponent,
  ERROR_KEY,
  type ErrorState,
} from "./error";

export interface NoofpiAppContext extends Omit<DoofpiClientContext, "origin"> {
  origin?: string;
  /** The request's `Accept-Language` header (server only), used to pick the `i18n` locale */
  acceptLanguage?: string;
  /** The server's jar for the request; without it the server builds one from `cookie` and the browser uses `document.cookie` */
  cookies?: CookieJar;
  /** The part of the session the browser may see (server only), shown by `useSession()` */
  session?: SessionData;
  /** The request's `envConfig` (server only); the browser reads it from the page */
  envConfig?: EnvConfigValues;
  /** The request's `doofpi.url` (server only) */
  doofpiUrl?: string;
  /** The incoming request (server only), for `useRequestURL()` and `useRequest()` */
  request?: Request;
  /** The filtered request headers (server only), for `useRequestHeaders()` */
  requestHeaders?: Record<string, string>;
}

export function createNoofpiApp(ctx: NoofpiAppContext): {
  app: App;
  router: Router;
  payload: NoofpiPayloadState;
  head: HeadManager;
  /** The error `app/error.vue` shows instead of the app; `null` for a normal render */
  error: ErrorState;
  /** Dev request inspector: the doofpi requests of this app (`undefined` in production or with `devtools: false`) */
  log: RequestLog | undefined;
  /** `undefined` unless `i18n` is configured */
  i18n: I18n | undefined;
  loaders: Loaders;
  /** Settles once the first render is done, including the layouts and pages with a top-level `await` in `<script setup>` */
  firstRender: Promise<void>;
} {
  const config = ctx.server ? serverConfig! : publicConfig;
  // The browser hydrates server markup only for pages the server rendered (`ssr` and `routeRules`)
  const hydrate =
    ctx.server ||
    isServerRendered(config.ssr, config.routeRules, location.pathname);
  let settleFirstRender = () => {};
  const firstRender = new Promise<void>((resolve) => {
    settleFirstRender = resolve;
  });
  const app = (hydrate ? createSSRApp : createApp)(
    createRootComponent(AppRoot, ErrorPage ?? undefined, settleFirstRender),
  );
  const router = createRouter({
    history: ctx.server
      ? createMemoryHistory()
      : createWebHistory(import.meta.env.BASE_URL),
    routes,
  });
  const log =
    import.meta.env.DEV && publicConfig.devtools
      ? createRequestLog()
      : undefined;
  const clearOn = publicConfig.clearOn;
  const runtime = ctx.server ? undefined : readRuntime();
  const envConfig: EnvConfigValues = runtime
    ? { public: { ...publicConfig.envConfig?.public, ...runtime.public } }
    : (ctx.envConfig ?? { public: {} });
  const clients = createDoofpiClients(
    {
      ...config.doofpi,
      url: (runtime ? runtime.doofpiUrl : ctx.doofpiUrl) ?? config.doofpi.url,
      clearOn,
    },
    config.routeRules,
    {
      ...ctx,
      origin: ctx.origin ?? window.location.origin,
      log,
      // The browser ends the session: its cookie is `HttpOnly`, so unless the server already did it, it is asked to
      clearSession:
        ctx.clearSession ??
        (ctx.server
          ? undefined
          : async (viaServer: boolean) => {
              if (!viaServer)
                await fetch(SESSION_PATH, {
                  method: "POST",
                  credentials: "same-origin",
                });
              stateOf(payload, SESSION_STATE_KEY).value = {};
              const current = router.currentRoute.value;
              const leaveTo = clearRedirectTarget(clearOn, {
                pathname: current.path,
                search: current.fullPath
                  .slice(current.path.length)
                  .replace(/#.*$/, ""),
              });
              if (leaveTo) void router.push(leaveTo);
            }),
    },
  );
  const loading = createLoadingState(!!ctx.server);
  if (!ctx.server) installLoadingHooks(router, loading);
  router.beforeEach((to) => {
    clients.pending = to.path;
  });
  router.beforeEach(
    createMiddlewareGuard(createMiddlewareRegistry(routeMiddleware), app),
  );
  const settle = () => {
    clients.pending = undefined;
  };
  router.afterEach(settle);
  router.onError(settle);
  app.use(router);
  if (!ctx.server) setBrowserRouter(router);
  const cookies =
    ctx.cookies ??
    (ctx.server
      ? createCookieJar({ cookie: ctx.cookie })
      : createBrowserCookieJar());
  app.provide(COOKIES_KEY, cookies);
  app.provide(ENV_CONFIG_KEY, envConfig);
  if (!ctx.server) setBrowserEnvConfig(envConfig);
  if (ctx.server && ctx.request)
    app.provide(REQUEST_KEY, {
      event: ctx.request,
      headers: ctx.requestHeaders ?? {},
    });
  app.provide(DOOFPI_KEY, clients);
  app.provide(LOADING_KEY, loading);
  app.provide(APP_KEY, app);
  const payload: NoofpiPayloadState = ctx.server
    ? { server: true, data: {}, errors: {} }
    : {
        server: false,
        ...(hydrate ? readPayload() : { data: {}, errors: {} }),
      };
  app.provide(PAYLOAD_KEY, payload);
  // What the browser may know of the session travels as state, so `useSession()` agrees between SSR and hydration
  if (ctx.server && ctx.session && Object.keys(ctx.session).length)
    seedState(payload, SESSION_STATE_KEY, ctx.session);
  // After the middleware guard (`beforeEach`): a page's loader only runs for a navigation that was not redirected or aborted
  const loaders = installLoaders(router, {
    payload,
    rendered: firstRender,
    run: (to, call) => {
      // `useDoofpi()` in the loader gets the client of the page it loads, also for a prefetch (no navigation in progress)
      const previous = clients.pending;
      clients.pending = to.path;
      try {
        return app.runWithContext(call);
      } finally {
        clients.pending = previous;
      }
    },
  });
  app.provide(LOADER_KEY, loaders.state);
  if (!ctx.server) setBrowserState(payload);
  // A page the server did not render has no session in it: ask for it
  if (!ctx.server && !hydrate && publicConfig.session)
    refreshSession(stateOf(payload, SESSION_STATE_KEY)).catch(() => {});
  if (log && payload.requests) addEntries(log, payload.requests);
  const error: ErrorState = ref<NoofpiErrorData | null>(payload.error ?? null);
  app.provide(ERROR_KEY, error);
  if (ErrorPage && !ctx.server) bindBrowserErrorPage(app, router, error);

  let i18n: I18n | undefined;
  if (i18nConfig) {
    // What the server rendered in wins in the browser, so hydration matches whatever the server detected
    const rendered =
      !ctx.server && hydrate
        ? matchLocale([payload.locale], i18nConfig.locales)
        : undefined;
    i18n = createI18n({
      config: i18nConfig,
      catalog: catalogFromFiles(messageFiles, i18nConfig.locales),
      loaders: catalogFromFiles(messageLoaders, i18nConfig.locales),
      locale:
        rendered ??
        pickLocale(i18nConfig, {
          saved: cookies.get(LOCALE_COOKIE),
          preferred: ctx.server
            ? parseAcceptLanguage(ctx.acceptLanguage)
            : navigator.languages,
        }),
      cookies,
    });
    app.provide(I18N_KEY, i18n);
    app.config.globalProperties.$t = i18n.t;
  }

  const head = createHeadManager(config.head);
  app.provide(HEAD_KEY, head);
  // First, so a page's own `useHead({ htmlAttrs })` can override it
  if (i18n) {
    const { locale } = i18n;
    head.add(() => ({
      htmlAttrs: { lang: locale.value, dir: textDirection(locale.value) },
    }));
  }
  // The server writes the head into the HTML; the browser keeps the document in sync after that
  if (!ctx.server)
    watch(() => head.resolve(), applyHeadToDocument, { flush: "post" });
  runPlugins(appPlugins, { app, router, server: !!ctx.server });
  return { app, router, payload, head, error, log, i18n, loaders, firstRender };
}
