import { hasInjectionContext, inject, type InjectionKey } from "vue";

export interface ServerRequest {
  event: Request;
  /** The request headers `security.requestHeaders` lets through */
  headers: Record<string, string>;
}

export const REQUEST_KEY: InjectionKey<ServerRequest> =
  Symbol("noofpi:request");

/** `undefined` in the browser */
function serverRequest(composable: string): ServerRequest | undefined {
  const request = hasInjectionContext()
    ? inject(REQUEST_KEY, undefined)
    : undefined;
  if (!request && typeof window === "undefined")
    throw new Error(
      `[noofpi] ${composable}() must be called inside setup() or app.runWithContext()`,
    );
  return request;
}

/** The URL of the request on the server, the current location in the browser */
export function useRequestURL(): URL {
  const request = serverRequest("useRequestURL");
  return new URL(request ? request.event.url : window.location.href);
}

/**
 * The request headers on the server, without the ones `security.requestHeaders` hides (`cookie` and `authorization`
 * by default). With a name, that one header. The browser has no request: `{}` (`undefined` for a name).
 */
export function useRequestHeaders(): Record<string, string>;
export function useRequestHeaders(name: string): string | undefined;
export function useRequestHeaders(
  name?: string,
): Record<string, string> | string | undefined {
  const headers = serverRequest("useRequestHeaders")?.headers ?? {};
  if (name === undefined) return { ...headers };
  const key = name.toLowerCase();
  return Object.hasOwn(headers, key) ? headers[key] : undefined;
}

/**
 * The incoming `Request` on the server, `undefined` in the browser. Nothing is filtered: this is the way to read
 * `cookie` or `authorization` on purpose, so do not put them in `useState` or `useAsyncData`, which reach the browser.
 */
export function useRequest(): Request | undefined {
  return serverRequest("useRequest")?.event;
}
