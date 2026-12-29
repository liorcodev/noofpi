import { isRedirectTarget } from "../redirect-target";
import { matchesRoutePattern } from "../route-rules";
import type { RegisteredSession, Session, SessionData } from "../session";
import { hasRoleFor, resolveRoleRules, type RoleRules } from "../session-roles";
import type { ServerMiddleware } from "./types";

// A registered symbol keeps this working when server code and the framework hold separate copies of this module
const SESSION = Symbol.for("noofpi.request-session");

type WithSession = Request & { [SESSION]?: Session };

export function bindRequestSession(request: Request, session: Session): void {
  (request as WithSession)[SESSION] = session;
}

/** The session of a request, or `undefined` when sessions are off or the request is not one the server is handling */
export function findSession(request: Request): Session | undefined {
  return (request as WithSession)[SESSION];
}

/**
 * The session of a request the noofpi server is handling (needs the `session` option). Pass the `Request` you were
 * given (a doofpi endpoint's `req`, a server middleware's `request`, a `server/proxy.ts` hook's `request`); a copy of
 * it is not known to the server. Changes are saved with the response.
 */
export function getSession<T extends SessionData = RegisteredSession>(
  request: Request,
): Session<T> {
  const session = (request as WithSession)[SESSION];
  if (!session)
    throw new Error(
      "[noofpi] getSession() needs the `session` option in noofpi.config.ts and the original Request of a request handled by the noofpi server",
    );
  return session as Session<T>;
}

export interface SessionGuardOptions<
  T extends SessionData = RegisteredSession,
> {
  /** Path patterns (`/admin/**`, `/account`, like `routeRules`) the guard protects. Default: every path */
  match?: string | string[];
  /** Patterns that stay open although they match, e.g. `/login` and the API that logs in */
  exclude?: string | string[];
  /** Whether the session may pass. Default: it has data */
  allow?: (session: Session<T>) => boolean | Promise<boolean>;
  /** Where a browser asking for a page is sent instead of getting a 401, with the page it wanted in `?redirect=`. A path or an absolute `http(s)` URL */
  redirect?: string;
  /** Name of that query parameter. Default: `redirect` */
  redirectParam?: string;
  /** The role of a session's data (`(session) => session.user.role`), which `roles` is checked against */
  role?: (session: T) => string | undefined;
  /**
   * Roles a session needs for a path pattern: `{ "/admin/**": "admin", "/reports/**": ["admin", "editor"] }`. A path
   * that matches several patterns needs a role they all list. Only paths the guard checks (`match`, `exclude`) are
   * looked at, and only for a session that `allow`s. Needs `role`
   */
  roles?: RoleRules;
  /** Where a browser asking for a page is sent when its role is not enough. Others, and without it, get a `403` */
  forbidden?: string;
  /**
   * The same as `forbidden`, which wins when both are set
   *
   * @deprecated Use `forbidden`. It will be removed from `sessionGuard()` in v6; `routeGuard()` keeps its `authenticated`
   */
  authenticated?: string;
}

const toList = (value: string | string[] | undefined) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const wantsPage = (request: Request) =>
  (request.method === "GET" || request.method === "HEAD") &&
  (request.headers.get("accept") ?? "").includes("text/html");

/**
 * A `server/middleware/*.ts` that only lets requests with an allowed session through. Others get a `401` JSON answer,
 * or, for pages, a redirect to `redirect`. Because it runs around every request, it also protects the doofpi API and the
 * pfetch proxy under the patterns it matches. `roles` also keeps a session out of the paths its role does not open.
 */
export function sessionGuard<T extends SessionData = RegisteredSession>(
  options: SessionGuardOptions<T> = {},
): ServerMiddleware {
  const match = toList(options.match);
  const exclude = toList(options.exclude);
  const param = options.redirectParam ?? "redirect";
  const rules = resolveRoleRules("sessionGuard", options.roles, options.role);
  for (const [name, value] of [
    ["redirect", options.redirect],
    ["forbidden", options.forbidden],
    ["authenticated", options.authenticated],
  ] as const)
    if (value !== undefined && !isRedirectTarget(value))
      throw new Error(
        `[noofpi] sessionGuard: ${name} must be a path starting with "/" or an absolute http(s) URL (got "${value}")`,
      );
  return async ({ request, url }, next) => {
    const guarded =
      (!match.length ||
        match.some((p) => matchesRoutePattern(p, url.pathname))) &&
      !exclude.some((p) => matchesRoutePattern(p, url.pathname));
    if (!guarded) return next();
    const session = getSession<T>(request);
    const allowed = options.allow
      ? await options.allow(session)
      : !session.isEmpty;
    if (allowed) {
      if (hasRoleFor(rules, url.pathname, options.role?.(session.data)))
        return next();
      const denied = options.forbidden ?? options.authenticated;
      if (denied && wantsPage(request))
        return new Response(null, {
          status: 302,
          headers: { Location: denied },
        });
      return new Response(JSON.stringify({ message: "Forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (options.redirect && wantsPage(request)) {
      const target = new URL(options.redirect, url);
      target.searchParams.set(param, url.pathname + url.search);
      return new Response(null, {
        status: 302,
        headers: {
          Location:
            target.origin === url.origin
              ? target.pathname + target.search
              : target.href,
        },
      });
    }
    return new Response(JSON.stringify({ message: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  };
}
