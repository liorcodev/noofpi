import type { ClientFetch } from "doofpi";
import type { FetchMode } from "../fetch-mode";
import type { CookieJar } from "../cookies";
import type { ResolvedSecurity } from "../security";
import type { ResolvedHead, HeadConfig } from "../head";
import type { PayloadData } from "../payload";
import type { RouteRules } from "../route-rules";
import type { EnvConfigValues, ResolvedEnvConfig } from "../env-config";
import type {
  RegisteredSession,
  ResolvedSession,
  Session,
  SessionData,
} from "../session";

export const PROXY_PREFIX = "/_noofpi/proxy";
/** Where the browser's `useSession().refresh()` reads the exposed session data */
export const SESSION_PATH = "/_noofpi/session";
export const SSR_OUTLET = "<!--ssr-outlet-->";

/** Server-side config (includes the remote `doofpi.url`, which is never sent to the browser for pfetch/sfetch) */
export interface ServerConfig {
  ssr: boolean;
  /** Stream pages by default (`routeRules[...].stream` overrides it per route) */
  streaming?: boolean;
  doofpi: {
    fetch: FetchMode;
    url: string | undefined;
    root: string;
  };
  head?: HeadConfig;
  routeRules?: RouteRules;
  security?: Partial<ResolvedSecurity>;
  session?: ResolvedSession;
  envConfig?: ResolvedEnvConfig;
}

export interface RenderContext {
  origin: string;
  /** The incoming request, what `useRequest()` returns */
  request?: Request;
  /** The headers `useRequestHeaders()` returns, already filtered by `security.requestHeaders` */
  requestHeaders?: Record<string, string>;
  cookie?: string;
  /** The request's cookies; changes made while rendering are sent with the response */
  cookies: CookieJar;
  /** The request's `Accept-Language` header, for the `i18n` locale detection */
  acceptLanguage?: string;
  /** The part of the session the browser may see (`session.expose`): what `useSession()` returns on the page */
  session?: SessionData;
  /** What `useEnvConfig()` returns while rendering this request */
  envConfig?: EnvConfigValues;
  /** `doofpi.url` of this request (`NOOFPI_DOOFPI_URL` replaces the built one) */
  doofpiUrl?: string;
  /** In-process fetch into the noofpi server (used for `lfetch` / `pfetch` during SSR) */
  fetch: ClientFetch;
  /** Ends the request's session (for `dfetch` / `sfetch` calls the server makes itself while rendering) */
  clearSession?: () => void;
}

export interface RenderResult {
  html: string;
  status: number;
  /** Set when a route middleware redirected: the handler answers with a 302 to this path instead of HTML */
  redirect?: string;
  /** An unexpected error that was rendered as `app/error.vue` (status 500); the handler reports it like any server error */
  error?: unknown;
  /** Data gathered by `useAsyncData` while rendering, embedded in the page for the browser */
  payload?: PayloadData;
  /** Title, meta tags and attributes gathered by `useHead` while rendering, written into the HTML shell */
  head?: ResolvedHead;
}

/** A page that is still rendering: the handler sends `body` as it comes and adds what `finish()` returns at the end */
export interface StreamRenderResult {
  status: number;
  /** The head known before rendering (config defaults, `i18n`); it goes out with the first bytes */
  head: ResolvedHead;
  /** The app markup as it renders */
  body: ReadableStream<Uint8Array>;
  /** Call once `body` has ended: what the page gathered while rendering */
  finish(): { payload: PayloadData; head: ResolvedHead; error?: unknown };
}

export const isStreamResult = (
  result: RenderResult | StreamRenderResult,
): result is StreamRenderResult => "body" in result;

/**
 * Optional `server/proxy.ts` default export. Mutate `headers` to change what is sent to the doofpi API
 * (e.g. inject an `Authorization` token from the session), or return a `Response` to short-circuit the request.
 */
export type ProxyHook = (ctx: {
  request: Request;
  headers: Headers;
  target: URL;
  /** The visitor's session (`undefined` without the `session` option) */
  session?: Session<RegisteredSession>;
}) => void | Response | Promise<void | Response>;

export interface DoofpiLike {
  fetch(request: Request, env?: any, extra?: any): Promise<Response>;
}

export interface ServerMiddlewareContext {
  request: Request;
  url: URL;
  env?: unknown;
  /** Read the request's cookies and set / remove cookies on the response (also when you return your own `Response`) */
  cookies: CookieJar;
  /** The visitor's session (`undefined` without the `session` option) */
  session?: Session<RegisteredSession>;
}

/**
 * A `server/middleware/*.ts` default export. Runs around every request the noofpi server handles (pages, the doofpi
 * API and the pfetch proxy). Call `next()` to continue and optionally change its response, or return your own
 * `Response` without calling it to short-circuit. Always returns a `Response`.
 */
export type ServerMiddleware = (
  ctx: ServerMiddlewareContext,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

/** Shape of the generated `virtual:noofpi/server` module */
export interface ServerModule {
  config: ServerConfig;
  doofpi?: DoofpiLike;
  proxyHook?: ProxyHook;
  /** `server/middleware/*` in file-name order, outermost first */
  middleware?: ServerMiddleware[];
  render?: (url: string, ctx: RenderContext) => Promise<RenderResult>;
  /** Like `render`, but the markup comes as a stream (or, for a redirect or an error page, as a normal result) */
  renderStream?: (
    url: string,
    ctx: RenderContext,
  ) => Promise<RenderResult | StreamRenderResult>;
}
