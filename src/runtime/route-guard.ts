import { hasInjectionContext, inject } from "vue";
import { START_LOCATION, type RouteLocationNormalized } from "vue-router";
import { matchesRoutePattern } from "../route-rules";
import type { RegisteredExposedSession, SessionData } from "../session";
import { hasRoleFor, resolveRoleRules, type RoleRules } from "../session-roles";
import {
  APP_KEY,
  defineRouteMiddleware,
  type RouteMiddleware,
} from "./middleware";
import { useSession } from "./session";

export interface RouteGuardOptions<
  T extends SessionData = RegisteredExposedSession,
> {
  /** Path patterns (`/dashboard/**`, `/account`, like `routeRules`) that need a session. Default: every path */
  match?: string | string[];
  /** Patterns that stay open although they match */
  exclude?: string | string[];
  /** Pages for visitors without a session (`/signin`). Visitors with one are sent to `authenticated` */
  guestOnly?: string | string[];
  /** Whether the session may pass. Default: it has data */
  allow?: (session: T) => boolean | Promise<boolean>;
  /** Where visitors without a session are sent, with the page they wanted in `?redirect=` */
  redirect: string;
  /** Name of that query parameter. Default: `redirect` */
  redirectParam?: string;
  /** Where visitors with a session leave a `guestOnly` page for, unless `?redirect=` names a page. Default: `/` */
  authenticated?: string;
  /** The role of the session (`(session) => session.user.role`), which `roles` is checked against. The role must be in `session.expose` */
  role?: (session: T) => string | undefined;
  /**
   * Roles a session needs for a path pattern: `{ "/dashboard/users/**": "admin" }`. A page that matches several
   * patterns needs a role they all list. Only pages the guard checks (`match`, `exclude`) are looked at. Needs `role`
   */
  roles?: RoleRules;
  /** Where visitors whose role is not enough are sent. Default: `authenticated` */
  forbidden?: string;
  /**
   * Called each time the guard has read the session: on the first page load (on the server too, so the
   * server HTML and the hydrated page agree) and on every navigation to a page the guard checks.
   * Use it to copy the session into your own state. `redirect(path)` sends the visitor to a local path instead
   * (a real `302` on the first load); it takes precedence over `allow`, `redirect` and `guestOnly`
   */
  onSession?: (context: RouteGuardSessionContext<T>) => void | Promise<void>;
}

export interface RouteGuardSessionContext<
  T extends SessionData = RegisteredExposedSession,
> {
  session: T;
  /** Ends the navigation and sends the visitor to `path`, which must start with `/` */
  redirect: (path: string) => void;
  /** The page being navigated to */
  to: RouteLocationNormalized;
  /** The page being left. On the first load it is the router's start location, so check `first` */
  from: RouteLocationNormalized;
  /** `true` on the first page load (server render and hydration), `false` on later navigations */
  first: boolean;
}

// Function declarations, not `const`: `app/middleware/*.ts` is imported while this module is still
// evaluating (the app entry imports the middleware, which imports `routeGuard` back). Declarations are
// hoisted, so `routeGuard()` called at the top level of a middleware file still finds them.
function toList(value: string | string[] | undefined): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function isPath(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//");
}

/**
 * A route middleware (`app/middleware/auth.global.ts`) that sends visitors without an allowed session to `redirect`
 * and, for `guestOnly` pages, visitors with one away. The client-side counterpart of `sessionGuard()`: that one only
 * sees full page requests, this one also runs on router links and back/forward. On the first page load it reads the
 * session the server already rendered with; on later navigations it fetches it first (`useSession().refresh()`).
 * A guard in the browser is only a convenience: protect data on the server too.
 */
export function routeGuard<T extends SessionData = RegisteredExposedSession>(
  options: RouteGuardOptions<T>,
): RouteMiddleware {
  if (!isPath(options.redirect))
    throw new Error(
      `[noofpi] routeGuard: redirect must be a path starting with "/" (got "${options.redirect}")`,
    );
  if (options.authenticated !== undefined && !isPath(options.authenticated))
    throw new Error(
      `[noofpi] routeGuard: authenticated must be a path starting with "/" (got "${options.authenticated}")`,
    );
  if (options.forbidden !== undefined && !isPath(options.forbidden))
    throw new Error(
      `[noofpi] routeGuard: forbidden must be a path starting with "/" (got "${options.forbidden}")`,
    );
  const rules = resolveRoleRules("routeGuard", options.roles, options.role);
  const match = toList(options.match);
  const exclude = toList(options.exclude);
  const guestOnly = toList(options.guestOnly);
  const param = options.redirectParam ?? "redirect";
  const any = (patterns: string[], path: string) =>
    patterns.some((pattern) => matchesRoutePattern(pattern, path));

  return defineRouteMiddleware(async (to, from) => {
    const first = from === START_LOCATION;
    const isGuestPage = any(guestOnly, to.path);
    const protectedPage =
      !isGuestPage &&
      to.path !== options.redirect &&
      (!match.length || any(match, to.path)) &&
      !any(exclude, to.path);
    // The first load has the session already, so it is read for `onSession` on any page
    if (!first && !protectedPage && !isGuestPage) return;

    // The context is gone after the first `await`; the callbacks get it back so they can use composables
    const app = hasInjectionContext() ? inject(APP_KEY, null) : null;
    const inApp = <R>(fn: () => R): R => (app ? app.runWithContext(fn) : fn());

    const session = useSession<T>();
    // A page the server did not render has no session yet: ask for it
    const unloaded =
      first &&
      typeof window !== "undefined" &&
      Object.keys(session.data.value).length === 0;
    if (!first || unloaded) {
      try {
        await session.refresh();
      } catch {
        return;
      }
    }
    const current = session.data.value as T;
    let target: string | undefined;
    const redirectTo = (path: string) => {
      if (!isPath(path))
        throw new Error(
          `[noofpi] routeGuard: onSession redirect must be a path starting with "/" (got "${path}")`,
        );
      target = path;
    };
    await inApp(() =>
      options.onSession?.({
        session: current,
        redirect: redirectTo,
        to,
        from,
        first,
      }),
    );
    if (target !== undefined) return target;

    const signedIn = options.allow
      ? await inApp(() => options.allow!(current))
      : Object.keys(current).length > 0;
    if (protectedPage && !signedIn)
      return { path: options.redirect, query: { [param]: to.fullPath } };
    if (protectedPage && !hasRoleFor(rules, to.path, options.role?.(current)))
      return options.forbidden ?? options.authenticated ?? "/";
    if (isGuestPage && signedIn) {
      const wanted = to.query[param];
      return typeof wanted === "string" && isPath(wanted)
        ? wanted
        : (options.authenticated ?? "/");
    }
  });
}
