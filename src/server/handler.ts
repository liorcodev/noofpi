import { corsHeaders, isPreflight } from "../cors";
import { applyCookies, createCookieJar, type CookieJar } from "../cookies";
import { buildCspHeader, generateNonce, injectNonce, usesNonce } from "../csp";
import { isNoofpiError, toErrorData } from "../error";
import { applyHead, resolveHead } from "../head";
import { appendVary, modifyHeaders } from "../http";
import {
  injectPayload,
  injectRuntime,
  type BrowserRuntime,
  type PayloadData,
} from "../payload";
import { readDoofpiUrl, readEnvConfig } from "../env-config";
import type { EnvLike } from "../env";
import { filterRequestHeaders } from "../request-headers";
import {
  isServerRendered,
  matchRedirect,
  matchRouteRules,
  usesFetchMode,
  type CacheRule,
  type RouteRule,
} from "../route-rules";
import {
  applyRouteSecurity,
  applySecurityHeaders,
  isAllowedHost,
  isCrossSiteWrite,
  limitRequestBody,
  type ResolvedSecurity,
} from "../security";
import {
  openSession,
  resolveSessionSecrets,
  type SessionHandle,
} from "../session";
import { isBot } from "./bots";
import {
  cacheControl,
  cacheKey,
  cacheState,
  PageCache,
  type CachedPage,
} from "./cache";
import { bindRequestCookies } from "./cookies";
import { proxyRequest } from "./proxy";
import { bindRequestSession } from "./session";
import { clearRedirectTarget, endsSession } from "../session-clear";
import {
  isStreamResult,
  PROXY_PREFIX,
  SESSION_PATH,
  SSR_OUTLET,
  type RenderContext,
  type RenderResult,
  type ServerModule,
  type StreamRenderResult,
} from "./types";

export interface HandlerOptions {
  /** Returns the generated server module (`virtual:noofpi/server`, or the built bundle in production) */
  load: () => Promise<ServerModule>;
  /** Returns the HTML shell for a page URL */
  getTemplate: (url: string) => Promise<string>;
  onError?: (error: unknown) => void;
  /**
   * Rendering pages into files (`noofpi generate`): no streaming, no server cache, no visitor session and no CSP
   * nonces, because the HTML is written once and served to everybody
   */
  prerender?: boolean;
}

/** What a runtime that kills the request's work when the response is sent (Workers) offers to keep it alive */
export interface HandlerContext {
  waitUntil(promise: Promise<unknown>): void;
}

export type Handler = (
  request: Request,
  env?: unknown,
  ctx?: HandlerContext,
) => Promise<Response>;

const isUnder = (pathname: string, root: string) =>
  pathname === root ||
  pathname.startsWith(root + ".") ||
  pathname.startsWith(root + "/");

/** The global security options with the ones of the `routeRules` matching the URL applied */
function routeSecurity(mod: ServerModule, url: URL) {
  const rules = mod.config.routeRules;
  return applyRouteSecurity(
    mod.config.security,
    rules && matchRouteRules(rules, url.pathname).security,
  );
}

const CACHE_HEADER = "X-Noofpi-Cache";

/** Tells browsers and CDNs which request headers the pages of a `cache` rule depend on */
const addRuleVary = (headers: Headers, rule: CacheRule) => {
  for (const name of rule.vary ?? []) appendVary(headers, name);
};

interface RequestScope {
  mod: ServerModule;
  request: Request;
  url: URL;
  env: unknown;
  ctx: HandlerContext | undefined;
  cookies: CookieJar;
  session: SessionHandle | undefined;
  rule: RouteRule;
  security: Partial<ResolvedSecurity> | undefined;
}

/**: one web-standard `fetch(Request) -> Response` handler.
 * Order: redirects and CORS preflights -> middleware -> proxy (pfetch) -> local doofpi API -> HTML (SSR render or SPA shell).
 */
export function createHandler(options: HandlerOptions): Handler {
  const encoder = new TextEncoder();
  const pageCache = new PageCache();
  let cachedFor: ServerModule | undefined;
  let warnedNonceCache = false;

  const reportError = (error: unknown) => {
    options.onError?.(error);
    if (!options.onError) console.error(error);
  };

  /** The HTML of a page: the template with the head, the rendered markup and the payload */
  const renderPage = async (
    scope: RequestScope,
    streaming: boolean,
  ): Promise<Response> => {
    const { mod, request, url, env, cookies, security } = scope;
    const template = await options.getTemplate(url.pathname + url.search);
    let html = "";
    let head = resolveHead(mod.config.head);
    let payload: PayloadData | undefined;
    let status = 200;
    let stream: StreamRenderResult | undefined;
    const envConfig = readEnvConfig(mod.config.envConfig, env as EnvLike);
    const doofpiUrl = readDoofpiUrl(mod.config.doofpi.url, env as EnvLike);
    const renderer =
      streaming && mod.renderStream ? mod.renderStream : mod.render;
    if (
      renderer &&
      isServerRendered(mod.config.ssr, mod.config.routeRules, url.pathname)
    ) {
      let sessionEnded = false;
      const endSession = () => {
        scope.session?.session.clear();
        sessionEnded = true;
      };
      const context: RenderContext = {
        origin: url.origin,
        request,
        requestHeaders: filterRequestHeaders(
          request.headers,
          security?.requestHeaders,
        ),
        cookie: request.headers.get("cookie") ?? undefined,
        cookies,
        acceptLanguage: request.headers.get("accept-language") ?? undefined,
        session: scope.session?.exposed(),
        envConfig,
        doofpiUrl,
        fetch: async (input, init) => {
          const inner = new Request(input, init);
          const response = await handler(inner, env, scope.ctx);
          // This render has its own session, which the inner request (a copy of the cookie) cannot reach
          if (
            scope.session &&
            endsSession(
              mod.config.session?.clearOn,
              response.status,
              new URL(inner.url).pathname,
              mod.config.doofpi.root,
            )
          )
            endSession();
          return response;
        },
        clearSession: endSession,
      };
      const target = url.pathname + url.search;
      const result = await renderer(target, context);
      const leaveTo = sessionEnded
        ? clearRedirectTarget(mod.config.session?.clearOn, url)
        : undefined;
      if (leaveTo) {
        // The visitor's session ended while rendering: send them away instead of the page that failed or is unauthorized
        if (isStreamResult(result)) await result.body.cancel().catch(() => {});
        return new Response(null, {
          status: 302,
          headers: { Location: leaveTo },
        });
      }
      if (isStreamResult(result)) {
        stream = result;
        head = result.head;
        status = result.status;
      } else {
        if (result.redirect)
          return new Response(null, {
            status: result.status,
            headers: { Location: result.redirect },
          });
        if (result.error !== undefined) reportError(result.error);
        html = result.html;
        head = result.head ?? head;
        payload = result.payload;
        status = result.status;
      }
    }
    // The head goes into the template first, so rendered markup can never be mistaken for it
    let shell = applyHead(template, head);
    const { csp } = security ?? {};
    const nonce =
      !options.prerender && usesNonce(csp) ? generateNonce() : undefined;
    // Only the shell gets nonces: scripts or styles inside rendered content must not be trusted
    if (nonce) shell = injectNonce(shell, nonce);
    const runtime: BrowserRuntime = {};
    if (Object.keys(envConfig.public).length) runtime.public = envConfig.public;
    if (
      doofpiUrl !== mod.config.doofpi.url &&
      usesFetchMode(mod.config.doofpi.fetch, mod.config.routeRules, "dfetch")
    )
      runtime.doofpiUrl = doofpiUrl;
    if (runtime.public || runtime.doofpiUrl)
      shell = injectRuntime(shell, runtime);
    const headers = new Headers({ "Content-Type": "text/html; charset=utf-8" });
    if (csp && !options.prerender) {
      const [name, value] = buildCspHeader(csp, nonce);
      headers.set(name, value);
    }
    if (stream) {
      headers.set("X-Accel-Buffering", "no");
      return new Response(
        streamBody(stream, shell, url, (error) => reportError(error)),
        { status, headers },
      );
    }
    let body = shell.replace(SSR_OUTLET, () => html);
    if (payload) body = injectPayload(body, payload);
    return new Response(request.method === "HEAD" ? null : body, {
      status,
      headers,
    });
  };

  /** The page as a stream: the shell up to the markup at once, the markup as it renders, then the rest with the payload */
  const streamBody = (
    result: StreamRenderResult,
    shell: string,
    url: URL,
    report: (error: unknown) => void,
  ): ReadableStream<Uint8Array> => {
    const at = shell.indexOf(SSR_OUTLET);
    const before = at < 0 ? shell : shell.slice(0, at);
    const after = at < 0 ? "" : shell.slice(at + SSR_OUTLET.length);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

    // Ends the page: what rendering gathered goes in as the payload, an error in it as the error the browser shows
    const tail = (failure?: unknown) => {
      let payload: PayloadData = { data: {}, errors: {} };
      let error = failure;
      try {
        const done = result.finish();
        payload = done.payload;
        error ??= done.error;
      } catch (finishError) {
        error ??= finishError;
      }
      if (error !== undefined) {
        // `createError()` is an intended error; anything else is a bug the server has to report
        if (!isNoofpiError(error)) report(error);
        payload = { ...payload, error: toErrorData(error, url.pathname) };
      }
      return encoder.encode(injectPayload(after, payload));
    };

    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!reader) {
          reader = result.body.getReader();
          controller.enqueue(encoder.encode(before));
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (!done) {
            controller.enqueue(value);
            return;
          }
          controller.enqueue(tail());
        } catch (failure) {
          // Bytes are on the wire already, so the status cannot change: the browser gets the error in the payload
          controller.enqueue(tail(failure));
        }
        controller.close();
      },
      cancel: (reason) => (reader ?? result.body).cancel(reason),
    });
  };

  /** A response from a stored page */
  const fromCache = (
    request: Request,
    page: CachedPage,
    rule: CacheRule,
    state: "HIT" | "STALE" | "MISS",
  ) => {
    const headers = new Headers(page.headers);
    if (!headers.has("cache-control"))
      headers.set("Cache-Control", cacheControl(rule));
    addRuleVary(headers, rule);
    headers.set(CACHE_HEADER, state);
    return new Response(request.method === "HEAD" ? null : page.body, {
      status: page.status,
      headers,
    });
  };

  /** A page kept by a `cache` rule: served from memory while fresh, or stale while a new one renders in the background */
  const cachedPage = async (
    scope: RequestScope,
    rule: CacheRule,
  ): Promise<Response> => {
    const { request, url, cookies } = scope;
    const key = cacheKey(url, request, rule.vary);
    const render = async (
      jar: CookieJar,
      source: Request,
    ): Promise<{ page: CachedPage; cacheable: boolean }> => {
      const queued = jar.toSetCookieHeaders().length;
      const response = await renderPage(
        { ...scope, request: source, cookies: jar },
        false,
      );
      const page: CachedPage = {
        body: await response.text(),
        status: response.status,
        headers: [...response.headers],
        storedAt: Date.now(),
      };
      // A page that sets a cookie or is not a success belongs to one visitor, so it is never shared
      const cacheable =
        response.status === 200 && jar.toSetCookieHeaders().length === queued;
      if (cacheable) pageCache.set(key, page);
      return { page, cacheable };
    };

    const stored = pageCache.get(key);
    const state = stored && cacheState(stored, rule, Date.now());
    if (stored && state === "fresh")
      return fromCache(request, stored, rule, "HIT");
    if (stored && state === "stale") {
      if (!pageCache.isRendering(key)) {
        // The refresh must not touch this request's cookies, which are done with
        const jar = createCookieJar({
          cookie: request.headers.get("cookie"),
          defaults: { secure: url.protocol === "https:" },
        });
        const refresh = pageCache
          .share(key, () =>
            render(jar, new Request(request.url, { headers: request.headers })),
          )
          .catch(reportError);
        scope.ctx?.waitUntil(refresh);
      }
      return fromCache(request, stored, rule, "STALE");
    }
    const { page, cacheable } = await pageCache.share(key, () =>
      render(cookies, request),
    );
    if (cacheable) return fromCache(request, page, rule, "MISS");
    const response = fromCache(request, page, rule, "MISS");
    response.headers.set(CACHE_HEADER, "BYPASS");
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };

  const respond = async (scope: RequestScope): Promise<Response> => {
    const { mod, request, url, env, cookies, security, rule } = scope;
    const { ssr, doofpi } = mod.config;

    const isProxy =
      usesFetchMode(doofpi.fetch, mod.config.routeRules, "pfetch") &&
      url.pathname.startsWith(PROXY_PREFIX + "/");
    const isApi = !!mod.doofpi && isUnder(url.pathname, doofpi.root);
    if (
      security?.csrf &&
      (isProxy || isApi) &&
      isCrossSiteWrite(request, url, security.csrf)
    ) {
      return new Response(JSON.stringify({ message: "Forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    /** Ends the visitor's session when the doofpi API answered with a status `session.clearOn` lists */
    const watchStatus = (response: Response) => {
      if (
        scope.session &&
        endsSession(
          mod.config.session?.clearOn,
          response.status,
          url.pathname,
          doofpi.root,
        )
      )
        scope.session.session.clear();
      return response;
    };

    if (isProxy) {
      return watchStatus(
        await proxyRequest(request, {
          base: readDoofpiUrl(doofpi.url, env as EnvLike)!,
          root: doofpi.root,
          hook: mod.proxyHook,
          omitCookie: mod.config.session?.name,
        }),
      );
    }

    if (isApi) {
      return watchStatus(await mod.doofpi!.fetch(request, env));
    }

    // What the browser's `useSession().refresh()` reads, and where its doofpi calls end the session (`session.clearOn`)
    if (scope.session && url.pathname === SESSION_PATH) {
      if (
        request.method === "POST" &&
        mod.config.session?.clearOn &&
        !(security?.csrf && isCrossSiteWrite(request, url, security.csrf))
      ) {
        scope.session.session.clear();
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("Method Not Allowed", { status: 405 });
      return new Response(
        request.method === "HEAD"
          ? null
          : JSON.stringify({ data: scope.session.exposed() }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    // Unknown file requests (favicon.ico, *.map...) are not pages
    if (/\.[a-z0-9]+$/i.test(url.pathname))
      return new Response("Not Found", { status: 404 });

    const rendered = isServerRendered(ssr, mod.config.routeRules, url.pathname);
    const cache = rule.cache || undefined;
    if (cache && rendered && !options.prerender) {
      // A request with credentials may render someone's own page (its API calls forward them), so it is only shared
      // between requests that `vary` keeps apart
      const vary = cache.vary?.map((name) => name.toLowerCase()) ?? [];
      const personal =
        (!!scope.session && !scope.session.session.isEmpty) ||
        ["cookie", "authorization"].some(
          (name) => request.headers.has(name) && !vary.includes(name),
        );
      if (usesNonce(security?.csp)) {
        // A nonce is per response: a stored page (or a CDN's copy) would reuse one for every visitor
        if (!warnedNonceCache) {
          warnedNonceCache = true;
          console.warn(
            "[noofpi] routeRules `cache` is ignored for pages with a CSP nonce, because a cached page would reuse its nonce",
          );
        }
      } else if (personal) {
        // The page may hold the visitor's own data: it must not be stored for others
        const response = await renderPage(scope, false);
        response.headers.set("Cache-Control", "private, no-store");
        response.headers.set(CACHE_HEADER, "BYPASS");
        return response;
      } else if (request.method === "GET" && cache.server !== false)
        return cachedPage(scope, cache);
      else {
        const response = await renderPage(scope, false);
        if (response.status === 200) {
          response.headers.set("Cache-Control", cacheControl(cache));
          addRuleVary(response.headers, cache);
        }
        return response;
      }
    }

    const streaming =
      !options.prerender &&
      request.method === "GET" &&
      rendered &&
      (rule.stream ?? mod.config.streaming ?? false) &&
      !isBot(request.headers.get("user-agent"));
    const response = await renderPage(scope, streaming);
    // The page carries the visitor's session (or the lack of it). Without this the browser may show a stored copy on
    // back/forward, with the old session in it, and never ask the server again
    if (scope.session && !response.headers.has("cache-control"))
      response.headers.set("Cache-Control", "private, no-store");
    return response;
  };

  const handler: Handler = async (incoming, env, ctx) => {
    let request = incoming;
    let tooLarge = () => false;
    const payloadTooLarge = () =>
      new Response("Payload Too Large", { status: 413 });
    try {
      const mod = await options.load();
      // In dev a changed module means the app was edited: what was rendered with the old code is stale
      if (cachedFor !== mod) {
        pageCache.clear();
        cachedFor = mod;
      }
      const middleware = mod.middleware ?? [];
      const url = new URL(request.url);
      if (!isAllowedHost(url, mod.config.security?.allowedHosts))
        return new Response("Invalid Host", { status: 400 });
      const security = routeSecurity(mod, url);
      if (security?.bodyLimit) {
        const limited = limitRequestBody(request, security.bodyLimit);
        request = limited.request;
        tooLarge = limited.tooLarge;
      }
      const rules = mod.config.routeRules;
      const rule = rules ? matchRouteRules(rules, url.pathname) : {};
      const finish = (response: Response) => {
        const secured = applySecurityHeaders(
          response,
          security?.headers ?? {},
          url.protocol === "https:",
        );
        const cors = rule.cors ? corsHeaders(rule.cors, request) : undefined;
        const hasCors = !!cors && !cors.keys().next().done;
        if (!rule.headers && !hasCors) return secured;
        return modifyHeaders(secured, (headers) => {
          for (const [name, value] of Object.entries(rule.headers ?? {}))
            headers.set(name, value);
          for (const [name, value] of cors ?? [])
            if (name.toLowerCase() === "vary") appendVary(headers, value);
            else if (!headers.has(name)) headers.set(name, value);
        });
      };
      if (tooLarge()) return finish(payloadTooLarge());

      const redirect = rules && matchRedirect(rules, url.pathname);
      if (redirect) {
        const target = new URL(redirect.to, url);
        if (!target.search) target.search = url.search;
        return finish(
          new Response(null, {
            status: redirect.status,
            headers: {
              Location: redirect.to.startsWith("/")
                ? target.pathname + target.search
                : target.href,
            },
          }),
        );
      }
      if (rule.cors && isPreflight(request))
        return finish(
          new Response(null, {
            status: 204,
            headers: corsHeaders(rule.cors, request, true),
          }),
        );

      const cookies = createCookieJar({
        cookie: request.headers.get("cookie"),
        defaults: { secure: url.protocol === "https:" },
      });
      bindRequestCookies(request, cookies);
      let session: SessionHandle | undefined;
      if (mod.config.session) {
        // Prerendering has no visitor: an empty session, so guards and `getSession()` work (and deny)
        session = await openSession({
          config: mod.config.session,
          cookies,
          secrets: options.prerender
            ? []
            : resolveSessionSecrets(env as Record<string, unknown>),
        });
        bindRequestSession(request, session.session);
      }
      const scope: RequestScope = {
        mod,
        request,
        url,
        env,
        ctx,
        cookies,
        session,
        rule,
        security,
      };
      const run = async (index: number): Promise<Response> => {
        const current = middleware[index];
        if (!current) return respond(scope);
        const response = await current(
          { request, url, env, cookies, session: session?.session },
          () => run(index + 1),
        );
        if (!(response instanceof Response))
          throw new Error(
            "[noofpi] Server middleware must return a Response (return next() to continue).",
          );
        return response;
      };
      const result = await run(0);
      // Before the cookies are applied: saving the session adds its cookie to them
      await session?.commit();
      const response = applyCookies(result, cookies);
      return finish(tooLarge() ? payloadTooLarge() : response);
    } catch (error) {
      if (tooLarge()) return payloadTooLarge();
      reportError(error);
      return new Response("Internal Server Error", { status: 500 });
    }
  };
  return handler;
}
