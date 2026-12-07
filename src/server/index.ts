export { createHandler } from "./handler";
export type { Handler, HandlerContext, HandlerOptions } from "./handler";
export { proxyRequest, resolveProxyTarget } from "./proxy";
export { getRequestCookies } from "./cookies";
export { toDoofpiError } from "./to-doofpi-error";
export type { ToDoofpiErrorOptions } from "./to-doofpi-error";
export { classifyError } from "../classify-error";
export type { ErrorKind } from "../classify-error";
export { getSession, sessionGuard } from "./session";
export type { SessionGuardOptions } from "./session";
export type { Session, SessionData, SessionConfig } from "../session";
export type { CorsOptions } from "../cors";
export type { CacheRule, RedirectRule, RouteRule } from "../route-rules";
export {
  booleanCodec,
  defineCookie,
  enumCodec,
  jsonCodec,
  numberCodec,
  stringCodec,
} from "../cookies";
export type {
  CookieCodec,
  CookieDefinition,
  CookieJar,
  CookieOptions,
} from "../cookies";
export {
  FORM_ERROR_KEY,
  errorsFromFailure,
  issuesToErrors,
  validate,
} from "../validation";
export type {
  FormErrors,
  FormSchema,
  InferSchema,
  ValidationIssue,
  ValidationResult,
} from "../validation";
export type { PayloadData } from "../payload";
export type { ResolvedSecurity } from "../security";
export { PROXY_PREFIX } from "./types";
import type { ServerMiddleware } from "./types";
export type { ResolvedHead } from "../head";
export type {
  ProxyHook,
  ServerMiddleware,
  ServerMiddlewareContext,
  ServerModule,
  ServerConfig,
  RenderContext,
  RenderResult,
  StreamRenderResult,
} from "./types";

/** Typing helper for `server/middleware/*.ts` */
export function defineServerMiddleware(
  middleware: ServerMiddleware,
): ServerMiddleware {
  return middleware;
}
