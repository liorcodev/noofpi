/**
 * Registers the types of your app, so they are typed without a generic. Augment it yourself
 * (`declare module "noofpi/runtime" { interface Register { ... } }`):
 * - `remoteRoutes`: the routes of the remote API, used by `dfetch`, `pfetch` and `sfetch`
 * - `localRoutes`: the routes of `server/doofpi.ts`, used by `lfetch`. Filled in by the `.noofpi/doofpi.d.ts` that
 *   noofpi generates (its `routes` export), so you rarely set it
 * - `routes`: used by every mode that has no `localRoutes` / `remoteRoutes`
 * - `defaultFetch`: the `doofpi.fetch` mode of the config (also filled in by `.noofpi/doofpi.d.ts`). A call without
 *   `{ mode }` is typed for it, so it cannot see `routeRules[...].fetch`: pass `{ mode }` where a page differs
 * - `session`: the shape of the session on the server (`getSession()`, `sessionGuard()`, the `session` of a server
 *   middleware), so it is typed without a generic. `exposedSession`: what `session.expose` lets the browser see
 *   (`useSession()`, `routeGuard()`), default `session`
 * - `envConfig`: what `useEnvConfig()` returns. Filled in by the `.noofpi/env-config.d.ts` that noofpi
 *   generates from the config
 */
export interface Register {}
