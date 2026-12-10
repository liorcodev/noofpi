import { AsyncLocalStorage } from "node:async_hooks";
import type { App } from "vue";
import type { Router } from "vue-router";
import { renderToString, renderToWebStream } from "vue/server-renderer";
import ErrorPage from "virtual:noofpi/error";
import { createNoofpiApp } from "./app";
import { notFoundError, type ErrorState } from "./error";
import type { HeadManager } from "./head";
import type { I18n } from "./i18n";
import { snapshotEntries } from "./inspector";
import { collectState, setServerStateSource } from "./state";
import { isNoofpiError, toErrorData } from "../error";
import type { PayloadData } from "../payload";
import type { RequestLog } from "./inspector";
import type {
  RenderContext,
  RenderResult,
  StreamRenderResult,
} from "../server/types";
import type { NoofpiPayloadState } from "./async-data";

/** Which request's state `useState` reaches from code that is not inside the app (plain functions, after an `await`) */
const requestScope = new AsyncLocalStorage<{ payload?: NoofpiPayloadState }>();
setServerStateSource(() => requestScope.getStore()?.payload);

interface Prepared {
  app: App;
  router: Router;
  payload: NoofpiPayloadState;
  head: HeadManager;
  error: ErrorState;
  log: RequestLog | undefined;
  i18n: I18n | undefined;
}

/** Creates the app and resolves the route, or answers right away (nothing to render, a redirect) */
async function prepareRoute(
  url: string,
  ctx: RenderContext,
): Promise<{ early: RenderResult } | { prepared: Prepared }> {
  const created = createNoofpiApp({ server: true, ...ctx });
  const { app, router, payload, error } = created;
  requestScope.getStore()!.payload = payload;
  const failure = await router.push(url);
  await router.isReady();
  // A guard sent the visitor to a whole other page load: the browser has to follow it with a real redirect
  if (payload.externalRedirect)
    return {
      early: { html: "", status: 302, redirect: payload.externalRedirect },
    };
  // A middleware returned `false`: nothing to render
  if (failure) {
    if (!ErrorPage) return { early: { html: "", status: 404 } };
    error.value = notFoundError(url);
  } else {
    // A middleware redirect navigates to the new location; the browser has to follow it with a real redirect
    const requested = router.resolve(url).fullPath;
    const current = router.currentRoute.value.fullPath;
    if (current !== requested) {
      return {
        early: {
          html: "",
          status: 302,
          // One leading slash only, so a redirect can never turn into a protocol-relative (external) URL
          redirect: "/" + current.replace(/^\/+/, ""),
        },
      };
    }
    if (ErrorPage && !router.currentRoute.value.matched.length)
      error.value = notFoundError(url);
  }
  return { prepared: created };
}

const statusOf = ({ router, error }: Prepared) =>
  error.value
    ? error.value.statusCode
    : router.currentRoute.value.matched.length
      ? 200
      : 404;

/** What the browser needs to continue where the server stopped */
function payloadOf({ payload, error, log, i18n }: Prepared): PayloadData {
  return {
    data: payload.data,
    errors: payload.errors,
    state: collectState(payload),
    ...(error.value ? { error: error.value } : {}),
    ...(i18n ? { locale: i18n.locale.value } : {}),
    ...(log ? { requests: snapshotEntries(log) } : {}),
  };
}

async function renderRoute(
  url: string,
  ctx: RenderContext,
): Promise<RenderResult> {
  const route = await prepareRoute(url, ctx);
  if ("early" in route) return route.early;
  const prepared = route.prepared;
  const { app, head } = prepared;
  // Vue reports errors thrown while rendering to the app's handler (and carries on), so they are collected here
  const failures: unknown[] = [];
  if (ErrorPage)
    app.config.errorHandler = (failure) => void failures.push(failure);
  const html = await renderToString(app);
  if (failures.length) throw failures[0];
  return {
    html,
    status: statusOf(prepared),
    payload: payloadOf(prepared),
    // Resolved after rendering, so titles that depend on fetched data are included
    head: head.resolve(),
  };
}

/**
 * Renders as a stream: the markup comes out while `useAsyncData` is still fetching. A failure before the first bytes
 * falls back to the error page like `render`; a later one is reported by `finish()`, because the status was sent.
 */
async function renderRouteStream(
  url: string,
  ctx: RenderContext,
): Promise<RenderResult | StreamRenderResult> {
  const route = await prepareRoute(url, ctx);
  if ("early" in route) return route.early;
  const prepared = route.prepared;
  const { app, head } = prepared;
  const failures: unknown[] = [];
  if (ErrorPage)
    app.config.errorHandler = (failure) => void failures.push(failure);
  const stream = renderToWebStream(app);
  const reader = stream.getReader();
  // The first chunk is the markup before the first await in the tree: if rendering fails first, nothing was sent yet
  const first = await reader.read();
  if (failures.length) {
    await reader.cancel().catch(() => {});
    throw failures[0];
  }
  let queued = first.done ? undefined : first.value;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (queued) {
        controller.enqueue(queued);
        queued = undefined;
        return;
      }
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return {
    status: statusOf(prepared),
    head: head.resolve(),
    body,
    finish: () => ({
      payload: payloadOf(prepared),
      head: head.resolve(),
      ...(failures.length ? { error: failures[0] } : {}),
    }),
  };
}

/** Renders `app/error.vue` for an error thrown while rendering, in a fresh app (the failed one may be half-built) */
async function renderErrorPage(
  url: string,
  ctx: RenderContext,
  failure: unknown,
): Promise<RenderResult> {
  const { app, payload, head, error, log, i18n } = createNoofpiApp({
    server: true,
    ...ctx,
  });
  // The failed app may have left half-built state behind; this is a fresh app with its own
  requestScope.getStore()!.payload = payload;
  error.value = toErrorData(failure, url);
  const failures: unknown[] = [];
  app.config.errorHandler = (inner) => void failures.push(inner);
  const html = await renderToString(app);
  // A broken error page falls back to the plain 500 response
  if (failures.length) throw failures[0];
  return {
    html,
    status: error.value.statusCode,
    // Errors made with `createError()` are intended; anything else is a bug the server has to report
    ...(isNoofpiError(failure) ? {} : { error: failure }),
    payload: {
      data: {},
      errors: {},
      state: collectState(payload),
      error: error.value,
      ...(i18n ? { locale: i18n.locale.value } : {}),
      ...(log ? { requests: snapshotEntries(log) } : {}),
    },
    head: head.resolve(),
  };
}

export function render(url: string, ctx: RenderContext): Promise<RenderResult> {
  return requestScope.run({}, async () => {
    try {
      return await renderRoute(url, ctx);
    } catch (failure) {
      if (!ErrorPage) throw failure;
      return await renderErrorPage(url, ctx, failure);
    }
  });
}

/** Like `render`, but the page markup is returned as a stream (see `renderRouteStream`) */
export function renderStream(
  url: string,
  ctx: RenderContext,
): Promise<RenderResult | StreamRenderResult> {
  // The stream keeps rendering inside this scope, so `useState` finds the request's state after any `await`
  return requestScope.run({}, async () => {
    try {
      return await renderRouteStream(url, ctx);
    } catch (failure) {
      if (!ErrorPage) throw failure;
      return await renderErrorPage(url, ctx, failure);
    }
  });
}
