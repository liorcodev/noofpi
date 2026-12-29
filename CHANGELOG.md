# Changelog

All notable changes to noofpi are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [5.5.0] - 2026-12-29

### Deprecated

- `authenticated` in `sessionGuard()`: it does the same as `forbidden`, so use `forbidden`. It keeps working until v6. `authenticated` in `routeGuard()` is not deprecated.

### Security

- Fixed an open redirect: `routeGuard` sent a signed-in visitor of a `guestOnly` page to another site for `?redirect=/\host` (also with a tab between the slashes). `routeGuard` and `useAuth().signIn` now share one check, which refuses `//host`, `\` and control characters.
- Fixed an open redirect in wildcard `routeRules` redirects: with `{ "/old/**": { redirect: "/**" } }`, `/old//a//host` redirected to another site. The same rule now sends `/old` to `/` instead of back to itself.
- Fixed `routeRules` `cache` serving one visitor's page to others when the login used a cookie or `Authorization` header other than the `noofpi` session. A request with either header is now rendered for that visitor and not cached, unless `cache.vary` lists the header. Visitors with any cookie (analytics, language) no longer get cached pages.
- A `cache` rule whose `vary` lists `cookie` or `authorization` now sends `Cache-Control: private`, so a CDN cannot hand one visitor's page to another. Cached pages also send their `vary` headers as `Vary`.

## [5.4.1] - 2026-12-29

### Changed

- Updated `securegeer` to `^2.0.0`.

## [5.4.0] - 2026-12-27

### Changed

- `toDoofpiError` no longer attaches the upstream error to the response (it is kept as `cause`). Below status 500 it passes on the API's `issues` and `details.key`, and without `messages` or `fallback` it now answers with the API's message instead of `"Unexpected error"`.
- `useDoofpiForm` and `errorsFromFailure` show the `issues` of any 4xx status as field errors (before: only 400). With `i18n`, `useDoofpiForm` translates them.

### Added

- One global handler for failed calls without their own `onError` (`safeDoofpi`, `useDoofpiAction`, `useDoofpiForm`, `defineAuth`, `useAsyncData` and loaders). It runs in the browser only, and nothing changes until you set one with `defineErrorPlugin(({ title, description }, error) => ...)` or `onDoofpiError()`.
- `errorTitle` on those calls (and on `definePage`): the title the handler gets, as a message key or plain text. `useDoofpiForm`, `useAsyncData` and `definePage` also take `onError`.
- `useDoofpiForm` takes `scrollToError`: after a submit with field errors, it scrolls to the first invalid field.
- `useScrollToFirstError()` (auto-imported): the same scroll for any other form, e.g. `<NForm @error="scrollToFirstError">`.
- `useErrorMessage()`: with `i18n`, the message of the API's `details.key`, else `errors.status.<status>`, else `errors.generic`; without it, the error's message.
- `useTranslatedSchema(schema)`: translates validation messages by `validation.<field>.<rule>`, else `validation.<rule>`, for `<NForm>` and `<NAuthForm>`.
- `defineMessages` suggests Zod's issue codes (`too_small`, `invalid_format`, ...) as keys of `validation` and of its fields.

### Fixed

- Tests: the changed-cookie test no longer fails at random, and the request log test also passes with `bun test`.

## [5.3.1] - 2026-12-23

### Fixed

- An `envConfig` key read from `NOOFPI_SESSION_SECRET_PREVIOUS` (such as `sessionSecretPrevious`) was accepted, so `useEnvConfig()` returned the previous session secret. It now fails at startup like the other reserved names.

## [5.3.0] - 2026-12-23

### Changed

- The page cache of `routeRules` `cache` keeps a separate copy per origin, so a page that renders the request's origin is never served to another domain. Request headers a cached page renders still need to be listed in `cache.vary`.

### Added

- `envConfig` and `useEnvConfig()` (auto-imported): settings the server reads at request time, so they change without a rebuild. `envConfig: { apiKey: "", public: { gaId: "" } }` gives the defaults, and `NOOFPI_API_KEY` / `NOOFPI_PUBLIC_GA_ID` (a Workers binding, else `process.env`) replace them. Only `public` is sent to the browser; the other keys are `undefined` there. Values are strings and typed from the config. A static build has no server, so it keeps the values it was generated with. Also exports the `EnvConfig`, `EnvConfigValues` and `RegisteredEnvConfig` types.
- `NOOFPI_DOOFPI_URL`: replaces `doofpi.url` at request time for `pfetch`, `sfetch` and `dfetch`, without a rebuild. `doofpi.url` stays required as the default.
- A `/env-config` page in the playground to try `useEnvConfig()`.
- `useSeoMeta(input)` (auto-imported): the description, Open Graph and Twitter tags as flat, typed names, instead of writing `meta` entries for `useHead`: `useSeoMeta({ title: "Shoes", ogTitle: "Shoes", ogImage: "/cover.png" })`. Only the tags you give are written, a path in `ogImage` / `twitterImage` becomes a full URL, and a getter reacts to data. Also exports the `SeoMetaInput` type.
- `useRequestURL()`, `useRequestHeaders()` and `useRequest()` (auto-imported): the request during server rendering. `useRequestURL()` is the request URL on the server and the current location in the browser. `useRequestHeaders()` returns the request headers, `useRequestHeaders("user-agent")` one of them; `{}` / `undefined` in the browser. `useRequest()` is the incoming `Request`, unfiltered, and `undefined` in the browser.
- `security.requestHeaders: { allow, block }`, also in `routeRules[...].security`: which headers `useRequestHeaders()` returns. `cookie` and `authorization` are blocked by default, `block` adds to them (`"*"` blocks everything) and `allow` wins over `block`. A route's lists apply on top of the global ones: they decide for the headers they list, the rest stays. Also exports the `RequestHeadersConfig` type.
- `useLoadingIndicator(options?)` (auto-imported): returns `{ isLoading, progress, start, finish }` for a loading bar, so an app no longer needs its own `router.beforeEach` / `afterEach` / `onError` hooks: `const { isLoading } = useLoadingIndicator()` and `<NLoadingIndicator :loading="isLoading" />`. `isLoading` is `true` while a client navigation (its middleware and loader) and the `useAsyncData` / `useDoofpiFetch` fetches its page starts are under way, and `false` the moment they are done; the first page load, and a fetch started later (`refresh()`, a button), do not count. `progress` is simulated for a bar of your own: 0 when the work starts, creeping toward 90, then 100 when it is done. The `duration` option (default `2000`) sets how long the creep takes. The indicator is shared by the app and the first call's options are used. Also exports the `LoadingIndicator` and `UseLoadingIndicatorOptions` types.
- `useRouteQuery(name, options?)` (auto-imported): a query parameter of the URL as a typed ref, for filters and pagination: `const page = useRouteQuery("page", { default: 1 })`. It follows the URL (links, Back / Forward) and assigning it navigates. The type comes from `default` (string, number, boolean or `string[]`) or from `codec` (`numberCodec`, `enumCodec`, `jsonCodec`, ...). The default is not written to the URL, `undefined` removes the parameter, and a value that cannot be decoded counts as not set. Changes replace the current history entry (`history: "push"` adds one), and several changes at once make one navigation. A page with a `loader` runs it again on a change; with `useAsyncData`, `watch` the ref and call `refresh()`. Also exports the `UseRouteQueryOptions` type.
- `doofpi.rules`: rules for single endpoints, keyed by their dotted path in your routes and typed by them (a mistyped endpoint does not compile): `doofpi: { rules: { "files.upload": { security: { bodyLimit: 1024 * 1024 } } } }`. A rule applies to the endpoint on the API and on the pfetch proxy, so no `"/_noofpi/proxy/doofpi.files.upload"` key is needed, and takes `security`, `headers` and `cors`. It is server-only and cannot share a path with a `routeRules` entry. Also exports the `EndpointRule`, `EndpointRules` and `EndpointName` types.

## [5.2.0] - 2026-12-17

### Added

- Icons in `useBreadcrumb`: the `icons` option gives a crumb an icon by path, and `setLabel` takes `{ label?, icon? }` (instead of a string) to set an icon, with or without a label: `setLabel({ label: user.name, icon: "i-lucide-user" })`, `setLabel("/dashboard/users", { icon: "i-lucide-users" })`. An icon a page set wins over `icons` and is removed when the page unmounts.
- `layout` in `routeRules`: `"/dashboard/**": { layout: "dashboard" }` gives every matching page that file layout without a `useLayout()` call in each one (`false` for no layout). The pattern is matched against the page's route path (`/users/:id`, route groups left out), the longest pattern wins, and a page's own `useLayout()` overrides it. It is applied at build time and is not sent to the browser.

## [5.1.0] - 2026-12-17

### Added

- Route groups: a folder of `app/pages` whose name is in parentheses only organizes files and is not part of the URL. `app/pages/dashboard/(admin)/users/[id].vue` is `/dashboard/users/:id`, and `app/pages/(marketing)/index.vue` is `/`. Routes, prerendering and the generated route types all follow it.
- `useBreadcrumb(options?)` (auto-imported): returns `{ items, setLabel }`. `items` has one crumb (`{ label, to?, icon? }`) per segment of the current route, `home` first, and a crumb links only when a page exists for its path. Its label is, in order, what `setLabel` set, `options.labels[path]`, the route param's value, or the segment in title case. `skip` drops leading segments. A page names its crumb with `setLabel(label)` (a string, ref or getter) or any crumb with `setLabel(path, label)`; the label is removed when the page unmounts.

## [5.0.0] - 2026-12-16

### Changed

- `safeFetch` is now `safeDoofpi`, and its types are `SafeDoofpiResult`, `SafeDoofpiCallbacks` and `SafeDoofpiOptions`. Rename it in your code.

### Added

- `safeDoofpi(fn, { onSuccess, onError, finally })`: react to the outcome without checking the result.
- `useDoofpiAction(fn, options)`: a call that a user starts, with `run()`, `pending`, `data` and `error`. Its `invalidate` option fetches again the data that is on screen after a success. Auto-imported.
- `retry`, `retryDelay` and `timeout` on `safeDoofpi`, `useDoofpiAction`, `useAsyncData` and `useDoofpiFetch`. Only a call that gets no answer is retried.
- `defineAuth(config)`: returns a `useAuth()` composable with `user`, `signIn`, `signOut` and `refresh()`. Auto-imported.
- `noofpi/test`: `mockDoofpi`, `mockError` and `withNoofpi` to test composables without a server.

## [4.3.0] - 2026-12-10

### Added

- `external` for navigation that loads a page as a whole (a full reload, like an `<a href>`) instead of going through the router, for pages outside the app, other sites, or a server-rendered path of your own site:
  - `<NoofpiLink external to="/billing">` renders a plain `<a href>` (and is skipped by link prefetching).
  - `navigateTo(to, { external: true })` calls `location.assign()` (`location.replace()` with `replace`). It goes to paths and `http(s)` URLs only and throws on the server.
  - `routeGuard()`: `redirect`, `authenticated` and `forbidden` take `{ to, external: true }` or an absolute `http(s)` URL, and `onSession`'s `redirect(path, { external: true })` does the same. The browser leaves the app; a first page request gets a real `302`. The `?redirect=` value stays the path the visitor wanted.
  - `sessionGuard()`: `redirect`, `forbidden` and `authenticated` accept an absolute `http(s)` URL. `//host` and other schemes are still refused.

## [4.2.2] - 2026-12-08

### Fixed

- A page below a layout (or `app.vue`) with a top-level `await` in `<script setup>` fetched its `useDoofpiFetch` / `useAsyncData` data again while hydrating and logged a hydration mismatch, because the server payload was cleared as soon as `app.mount()` returned, before the async component had hydrated. It is now cleared once the first render, async components included, has settled.

## [4.2.1] - 2026-12-07

### Added

- `authenticated` in `sessionGuard()`: where a page request goes when the session's role is not enough and `forbidden` is not set, like `routeGuard()`'s, so a refresh or a direct visit no longer ends on a `403` JSON page while a client-side navigation is redirected. Without `forbidden` and `authenticated` nothing changes: a `403`.

## [4.2.0] - 2026-12-07

### Added

- `Register` now also takes `session` and `exposedSession` (`declare module "noofpi/runtime" { interface Register { session: {...}; exposedSession: {...} } }`): `getSession()`, `sessionGuard()`, `routeGuard()`, `useSession()` and the `session` of a server middleware and of the proxy hook use them without a type argument. `session` is the server-side data, `exposedSession` what `session.expose` lets the browser see (default: `session`). Also exports `RegisteredSession` and `RegisteredExposedSession`. Without a declaration nothing changes: the session is `SessionData`.
- Role-based guards: `role` (`(session) => session.role`), `roles` (`{ "/admin/**": "admin", "/reports/**": ["admin", "editor"] }`) and `forbidden` in `sessionGuard()` and `routeGuard()`. A session that is allowed but whose role no `roles` pattern for the path lists gets a `403` (a redirect to `forbidden` for page requests) from `sessionGuard()`, and is sent to `forbidden` (default `authenticated`, then `/`) by `routeGuard()`. A path that matches several patterns needs a role they all list, and a session without a role opens none; for `routeGuard()` the role has to be in `session.expose`. `roles` without `role` throws. Also exports the `RoleRules` type.
- `sessionGuard<T>()` is generic, so `allow` and `role` see a typed session.

## [4.1.0] - 2026-12-07

### Added

- `useDoofpiImage(route, { exists })`: the URL of a doofpi `download` endpoint that serves an image (`useDoofpiImage("users.avatar", { exists: () => user.value.hasAvatar })`), loaded by the browser through the proxy so the session cookie applies. It returns `src`, which is `undefined` while `exists` is falsy (the server renders no image that is going to fail, so an `NAvatar` shows its initials right away), and `refresh()`, which busts the browser cache after the image is replaced. Auto-imported.
- `safeFetch(fn)`: runs a doofpi call and returns `{ data }` or `{ error }` instead of throwing. The error is always a `DoofpiClientError`: one the API answered with passes through, a lost connection or a timeout becomes `status: 0`, anything else `status: 500`. Auto-imported.
- `classifyError(error)`: tells whether an error is `"client"` (a `DoofpiClientError`), `"network"` (a `TypeError` or a `TimeoutError`) or `"unknown"`. Exported from `noofpi/runtime` and `noofpi/server`, and auto-imported.
- `toDoofpiError(error, { messages, fallback })` in `noofpi/server`: turns what a doofpi call to another API threw into the `DoofpiError` to throw from your endpoint. An answer from the API keeps its status (the message comes from `messages` by status, else `fallback`), a lost connection or a timeout is a `503` and anything else a `500`.
- `DoofpiClients` has the doofpi `root` path of the API.

## [4.0.0] - 2026-12-06

### Changed

- `routeGuard()`'s `onSession` now receives one object, `({ session, to, from, first, redirect })`, instead of the session alone. Change `onSession: (session) => ...` to `onSession: ({ session }) => ...`.

### Added

- `session.clearOn`: ends the session when a doofpi call answers with one of the listed statuses (default `[401]`), whatever the fetch mode, so a rejected token no longer leaves a session that still looks signed in. `exclude` lists endpoints that never end it (`["auth.signIn"]`; a group name covers its endpoints). `redirect` (`"/signin"`) sends the visitor there, with the page they were on in `?redirect=`, once the session has ended: a real `302` while a page renders, a navigation in the browser; the redirect page itself is never redirected away from. `pfetch` and `lfetch` are handled by the server, also for calls made while rendering (not for a page that is already streaming); `dfetch` and `sfetch` report the response to the server with a `POST /_noofpi/session`, which only works when `clearOn` is set. Exports the `ClearOnConfig` type.
- `session.setMaxAge(seconds)`: makes one session expire `seconds` from now (e.g. with the token's lifetime) instead of `session.maxAge`. Later saves keep that expiry instead of renewing it, until `clear()`.
- `to`, `from` and `first` in `routeGuard()`'s `onSession` context: the page being navigated to, the page being left (the router's start location on the first load) and whether this is the first page load.
- `redirect(path)` in the same context ends the navigation and sends the visitor to a local path (a real `302` on the first page load). It takes precedence over `allow`, `redirect` and `guestOnly`, and throws if `path` does not start with a single `/`. Also exports the `RouteGuardSessionContext` type.

### Fixed

- A layout, page or `app.vue` with a top-level `await` in `<script setup>` (an async component) never rendered in the browser: there was no `<Suspense>` boundary, so Vue showed an empty placeholder and hydration of the server HTML stalled. The root component now renders the app inside a `<Suspense>`.
- With `session` on, a rendered page had no `Cache-Control`, so after a full page load the browser could show a stored copy of it (with the old session inside) on back/forward without asking the server, and `routeGuard()` and `sessionGuard()` never ran. Pages rendered with `session` on now send `Cache-Control: private, no-store` unless a route rule sets its own.

## [3.2.2] - 2026-12-05

### Fixed

- `useDoofpi()`, `useCookies()` and other composables threw `must be called inside setup() or app.runWithContext()` inside `routeGuard()`'s `onSession` (and `allow`) after the guard had fetched the session, because Vue's app context does not survive an `await`. The guard now runs both callbacks inside `app.runWithContext`, and the middleware chain starts every middleware inside it, so composables also work in a middleware that follows an async one.

## [3.2.1] - 2026-12-05

### Fixed

- `routeGuard()` called at the top level of `app/middleware/auth.global.ts` threw `TypeError: isPath is not a function`. The middleware files are imported while the runtime module is still evaluating (a circular import), and the guard's helpers were `const` arrow functions that were not initialised yet. They are now hoisted function declarations.

## [3.2.0] - 2026-12-05

### Added

- `routeGuard({ match, exclude, guestOnly, allow, redirect, redirectParam, authenticated, onSession })`, a ready-made route middleware (`app/middleware/auth.global.ts`, auto-imported, also exported from `noofpi/runtime`) and the client-side counterpart of `sessionGuard()`. `sessionGuard()` only sees full page requests; `routeGuard()` also runs on router links and back/forward. Visitors without an allowed session are sent to `redirect` with the page they wanted in `?redirect=`; visitors with one are sent away from `guestOnly` pages (to `?redirect=` when it is a local path, else `authenticated`, default `/`). On the first page load it reads the session the server rendered with (a redirect there becomes a real `302`); on later navigations it calls `useSession().refresh()` first and lets the navigation through if that fails. `onSession(session)` runs each time the guard has read the session: on the first load for any page, on the server too, so state filled from it (`useState("user")`) matches between SSR and hydration, and on every navigation to a page the guard checks.

## [3.1.0] - 2026-12-04

### Added

- `session.expose` accepts dot paths: `expose: ["session.id", "user.id"]` sends only those nested values to the browser (`useSession().data` is `{ session: { id }, user: { id } }`) and keeps the rest of `session` and `user` on the server. A path that does not exist exposes nothing, and `__proto__`, `constructor` and `prototype` segments are ignored. A plain key (`"user"`) still exposes the whole value.

## [3.0.0] - 2026-12-01

### Added

- **Prerendering.** `routeRules[...].prerender: true` marks pages, `prerender.routes` lists extra URLs (dynamic pages nothing links to), and the new `noofpi generate` command renders them with the server renderer and writes real HTML files (`about/index.html`) into `.output/public`, next to the client build and an SPA `404.html` fallback for every other path. Marked pages are followed through their links (`prerender.crawlLinks`, default on), so `"/users/*": { prerender: true }` also writes the user pages the home page links to. Without any marked page, every static page is prerendered (`prerender: false` leaves one out). `generate` targets `github-pages` or `cloudflare-pages` (`--preset`; default: `build.preset` when static, else `github-pages`) and leaves no server behind. For `cloudflare-pages` it also writes `_headers` (the security headers, `headers` and `cache` rules) and `_redirects` (`redirect` rules); `github-pages` cannot apply those, and the build says which rules were skipped. `noofpi build --preset github-pages` generates too when pages are marked. A named page that fails to prerender stops the build; one found by a link, or prerendered by default, is skipped and reported.
- **`routeRules` `cache`, `headers`, `redirect` and `cors`**, on every server preset:
  - `cache: { maxAge, swr?, vary?, server? }` keeps rendered pages in the server's memory and sends `Cache-Control: public, max-age, stale-while-revalidate`. A fresh page is served without rendering; a stale one (within `swr` seconds) is served at once while a new one renders in the background (Workers: kept alive with `ctx.waitUntil`). Concurrent requests share one render. `X-Noofpi-Cache` is `HIT`, `STALE`, `MISS` or `BYPASS`. A page that sets a cookie, is not a `200`, has a CSP nonce, or is requested with a session is never shared. `server: false` only sends the header, for a CDN.
  - `headers` sets response headers on everything the noofpi server answers for matching paths; matching rules are merged, the most specific winning per header.
  - `redirect: "/new"` or `{ to, status }` (`301`, `302`, `303`, `307` default, `308`) redirects before anything else runs, keeps the query, and `"/blog/**": { redirect: "/articles/**" }` keeps the rest of the path.
  - `cors: true | { origin, methods, allowHeaders, exposeHeaders, credentials, maxAge }` adds CORS headers and answers preflights (`OPTIONS`) without running middleware. With `credentials`, the request's origin is echoed instead of `*`. CORS does not relax `security.csrf`: list the origin in `security.csrf.allowedOrigins` too.
- **Streaming SSR.** `streaming: true`, or `routeRules[...].stream: true` per page, sends the HTML shell as soon as the route is resolved and the page markup while `useAsyncData` is still fetching, using Vue's `renderToWebStream`. Data, `useState` and errors follow in the payload at the end. The head set by components is applied in the browser after hydration, so crawlers and link previewers (by `User-Agent`) get the complete page at once. An error before the first bytes still renders `app/error.vue` with its status; a later one is reported and shown by the browser. A page with a `cache` rule is not streamed.
- **Sessions.** The `session` option (`true` or `{ name, maxAge, mode, expose, cookie }`) adds an encrypted (default) or signed cookie session, built on [`securegeer`](https://www.npmjs.com/package/securegeer) (AES-256-GCM, HMAC-SHA256), an optional peer dependency: install it to use sessions (`bun add securegeer`). Without `session` in the config nothing needs it, and a missing package is reported with the name to install. The secret is read at runtime from `NOOFPI_SESSION_SECRET` (a Workers binding or `process.env`, at least 32 characters), and `NOOFPI_SESSION_SECRET_PREVIOUS` still opens cookies made before a rotation. Server code uses `getSession(request)` (`noofpi/server`, also in `server/middleware`, doofpi endpoints and the `server/proxy.ts` hook, which gets `session` in its context): `data`, `update()`, `clear()`; changes are saved with the response. `sessionGuard({ match, exclude, allow, redirect })` is a ready-made server middleware that answers `401`, or redirects page requests to a login page. `useSession()` in components returns `{ data, refresh }` with the keys listed in `session.expose`, the same on the server and after hydration; everything else stays on the server. The pfetch proxy no longer forwards the session cookie (only that one, other cookies still go through) to the remote API.
- The server handler takes a third argument, `ctx` (`{ waitUntil }`), which the Cloudflare entries pass on.

### Changed

- The static `github-pages` build no longer fails for the default `lfetch` fetch mode unless the project has a `server/doofpi.ts` (the local API it cannot serve).
- `toPublicRouteRules()` only sends `ssr` and `fetch` to the browser.

### Changed

- **Breaking:** the `docker` preset is replaced by `docker-node` and `docker-bun`. Both write `.output/Dockerfile`: `docker-node` for a Node image (`node:22-alpine`), `docker-bun` for a Bun image (`oven/bun:1`) with the Bun server build (`Bun.serve`). The image no longer depends on whether `bun.lock` exists in the project. `build.docker.image` and `build.docker.healthcheck` apply to both.

## [2.0.1] - 2026-11-27

### Fixed

- The `cloudflare-pages` preset no longer sends API and proxy requests to the `ASSETS` binding when the endpoint name looks like a file extension (`/_noofpi/proxy/doofpi.users.list`). Paths under `/_noofpi/` and the `doofpi` root are always handled by the app.
- A util in `app/utils` that is only used in a template is auto-imported (`vueTemplate: true`) instead of compiling to `_ctx.name` and being `undefined` at runtime.
- A failed first navigation (a `createError()` from a route middleware) no longer hangs the page when the client awaits the locale or devtools before mounting: the navigation is observed right away, and vue-router never settles a later `isReady()`.

## [2.0.0] - 2026-11-25

### Added

- Error overlay in `noofpi dev`. A page that fails to render on the server and has no `app/error.vue` shows a page with the error and its stack trace instead of a bare "Internal Server Error". Errors of the server render (also when `app/error.vue` handled them), uncaught errors of Vue components and event handlers, `window` errors, unhandled promise rejections and failed navigations are listed in a new **Errors** tab of the devtools, which opens by itself on a new error and counts them on the button. Production builds are unchanged.
- Devtools (`noofpi dev`) are organized in tabs: **Route** (current route, middleware chain, route rules), **Routes** (every page with its rendering, fetch mode, layout and named middleware; click a static route to navigate), **Payload** (what the server transferred to the browser for the first render: `useAsyncData` / loader data, `useState`, errors, locale, with the size of each entry), **doofpi** (the recorded requests, with a _Clear_ button) and **CSP** (violations).
- `seo` option: `noofpi build` generates `sitemap.xml` (the static pages, without params) and `robots.txt` (pointing to the sitemap) in `.output/public`. `seo.siteUrl` enables the sitemap, `seo.sitemap: false` / `seo.robots: false` disable either file, and `seo.exclude` (`routeRules`-style patterns) leaves pages out of the sitemap and disallows them in `robots.txt`. A `sitemap.xml` or `robots.txt` in `public/` is never overwritten. `robots.txt` is generated by default.
- `noofpi preview` builds, then runs the production build (`node`, `bun` and `docker` presets).
- `noofpi prepare` generates the `.noofpi/` type declarations without starting a server, for a `postinstall` script.
- `noofpi typecheck` runs `prepare`, then `vue-tsc --noEmit` (arguments after `--` go to vue-tsc).
- `--open` opens the browser once `dev`, `start` or `preview` is ready.
- `--help` / `-h` and `--version` / `-v`.
- The `node`, `bun` and `docker` presets serve precompressed files: `noofpi build` writes a `.br` and a `.gz` next to each compressible file of `.output/public` (`.html`, `.js`, `.mjs`, `.css`, `.json`, `.svg`, `.txt`, `.xml`, `.map`, `.ico`; 1 KB and up, only when smaller), and the static server answers `Accept-Encoding` with the best one the client accepts (`br`, then `gzip`), with `Vary: Accept-Encoding`.
- Static files carry `ETag`, `Last-Modified` and `Accept-Ranges`. Conditional requests (`If-None-Match`, `If-Modified-Since`) are answered with `304`, and single byte ranges (`Range`, `If-Range`) with `206`, or `416` when unsatisfiable. A range request is never served from a compressed variant.
- `build.docker.image` sets the base image of the `docker` preset's Dockerfile (default `node:22-alpine`, or `oven/bun:1` for a bun project), and `build.docker.healthcheck` the path its `HEALTHCHECK` requests (default `/`, `false` for none).
- The `cloudflare-worker` preset merges the project's `wrangler.json` / `wrangler.jsonc` (bindings, vars, routes, `compatibility_date`, extra `compatibility_flags`...) into `.output/wrangler.json`. `main` and `assets.directory` stay the build's own, `nodejs_compat` stays on, and `$schema`, `build` and `pages_build_output_dir` are not copied. A `wrangler.toml` is not read and the build warns about it.

### Changed

- The `docker` preset's Dockerfile has two stages: dependencies are installed with `npm ci --omit=dev` (`bun install --production`) in the first, and the final image only holds those, `package.json` and `.output`. It declares a `HEALTHCHECK`, and the build writes `.output/Dockerfile.dockerignore` (read by BuildKit before the project's `.dockerignore`) so the build context is only `.output` and the dependency files. Your runtime dependencies have to be in `dependencies`, not `devDependencies`.
- The `cloudflare-worker` preset pins `compatibility_date` to `2026-01-01` instead of the build date, so a build no longer picks up the runtime changes of the day it runs on. Set `compatibility_date` in your `wrangler.json` to use a newer one.
- The CLI parses its options with `node:util`'s `parseArgs`: `--port=3000` works, a missing option value or an unknown option is an error, and an invalid `--port` is rejected instead of becoming `NaN`.
- `noofpi --help` exits with code 0. An unknown command exits with code 1 and names the commands.
- **Breaking:** `tailwindcss`, `@tailwindcss/vite` and `sharp` are optional peer dependencies instead of dependencies, so projects that skip Tailwind and images no longer install them. Add `tailwindcss` and `@tailwindcss/vite` when you set `tailwind: true`, and `sharp` when you import images with `?image`. A missing package is reported with the package names to install.

### Fixed

- `noofpi/server/node` and `noofpi/server/bun` ship type declarations, and so do the `noofpi/runtime/*` subpaths (`routes`, `default-app`, `entry-client`, `entry-server`, `silent-diagnostics`) that the exports map already pointed `types` at.

## [1.2.0] - 2026-11-18

### Added

- `Register` in `noofpi/runtime` has separate `localRoutes` (`lfetch`) and `remoteRoutes` (`dfetch`, `pfetch`, `sfetch`) keys. `useDoofpi()` and `useDoofpiFetch()` type their client with the routes of its mode, taken from the `{ mode }` option or, without one, from the new `defaultFetch` key (the `doofpi.fetch` of the config). A key that is not registered falls back to `routes`.

### Changed

- `.noofpi/doofpi.d.ts` registers the `routes` export of `server/doofpi.ts` as `localRoutes` (plus `defaultFetch`) instead of `routes`, so it no longer clashes with `routes` registered in your own `env.d.ts`.
- `useDoofpi()` and `useDoofpiFetch()` are overloaded. `useDoofpi<OtherRoutes>()` and `useDoofpiFetch<T, OtherRoutes>()` keep working.

## [1.1.2] - 2026-11-18

### Fixed

- `useAsyncData`, `useDoofpiFetch` and page loaders keep the message of a doofpi API error (`DoofpiClientError`, e.g. `401 Invalid credentials`) when it happens during SSR, instead of replacing it with `Internal Server Error`. Other unexpected errors are still hidden.

## [1.1.1] - 2026-11-17

### Changed

- vue-router's console diagnostics (for example `[VUE_ROUTER_R0004] No match found for location with path ...` on an unknown URL) are silenced. `nostics`, which vue-router reports through, is aliased to a no-op module in the Vite config, and `vue-router` is bundled for SSR so the alias applies there too.

## [1.1.0] - 2026-11-17

### Added

- `noofpi dev` emulates Cloudflare bindings (vars, KV, D1, R2, ...) with Wrangler's `getPlatformProxy` for the `cloudflare-*` presets, so `env` is available in server middleware and doofpi endpoints. Needs `wrangler` installed.

## [1.0.0] - 2026-11-16

### Added

- First release: a Vue + Vite full-stack framework built around doofpi.
- File-based pages, layouts, route middleware and an error page.
- SSR or SPA, switchable globally or per route with `routeRules`.
- A built-in doofpi server (`server/doofpi.ts`) and a doofpi client with four fetch modes: `lfetch`, `pfetch`, `dfetch` and `sfetch`.
- Typed i18n, fonts and images, Tailwind CSS v4 and auto-imports.
- Security headers, CSRF checks and a request body limit by default.
- `noofpi dev`, `noofpi build` and `noofpi start`, with `node`, `bun`, `docker`, `cloudflare-worker`, `cloudflare-pages` and `github-pages` build presets.
