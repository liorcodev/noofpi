import { computed, inject, shallowRef, type Ref, type ShallowRef } from "vue";
import {
  useRoute,
  useRouter,
  type LocationQuery,
  type Router,
} from "vue-router";
import {
  booleanCodec,
  numberCodec,
  stringCodec,
  type CookieCodec,
} from "../cookies";
import { PAYLOAD_KEY } from "./async-data";

export interface UseRouteQueryOptions {
  /** How a change is recorded: `"replace"` (default) keeps one history entry, `"push"` adds one the Back button returns to */
  history?: "replace" | "push";
}

/** A change that is on its way to the URL */
interface PendingQuery {
  path: string;
  query: LocationQuery;
  push: boolean;
}

const pendingByRouter = new WeakMap<
  Router,
  ShallowRef<PendingQuery | undefined>
>();

function pendingOf(router: Router) {
  let pending = pendingByRouter.get(router);
  if (!pending) pendingByRouter.set(router, (pending = shallowRef()));
  return pending;
}

/**
 * A change made while the navigation of an earlier one is still under way builds on it, not on a URL that does not
 * have it yet: the new navigation supersedes the earlier one and carries both
 */
function write(
  router: Router,
  name: string,
  value: string | string[] | undefined,
  push: boolean,
) {
  const pending = pendingOf(router);
  const { path, hash, query: current } = router.currentRoute.value;
  const previous = pending.value?.path === path ? pending.value : undefined;
  const query = { ...(previous?.query ?? current) };
  if (value === undefined) delete query[name];
  else query[name] = value;
  const next: PendingQuery = { path, query, push: push || !!previous?.push };
  pending.value = next;
  void router[next.push ? "push" : "replace"]({ path, query, hash }).finally(
    () => {
      if (pending.value === next) pending.value = undefined;
    },
  );
}

/**
 * A query parameter of the URL as a ref: it follows the URL (links, Back / Forward), and assigning it navigates.
 * The type comes from `default` (string, number, boolean or `string[]`) or from `codec` (`enumCodec`, `jsonCodec`,
 * ...). The default is not written to the URL, and `undefined` / `null` removes the parameter. A value the codec
 * cannot decode counts as not set. Assign a new value instead of mutating one in place. Call it inside `setup()`.
 * On the server it only reads.
 *
 * A page with a `loader` runs it again on a change; `useAsyncData` does not, so `watch` the ref and `refresh()`.
 *
 * ```ts
 * const page = useRouteQuery("page", { default: 1 });
 * const sort = useRouteQuery("sort", { codec: enumCodec(["new", "old"]), default: "new" });
 * ```
 */
export function useRouteQuery<T>(
  name: string,
  options: UseRouteQueryOptions & {
    codec: CookieCodec<T>;
    default: NoInfer<T>;
  },
): Ref<T>;
export function useRouteQuery<T>(
  name: string,
  options: UseRouteQueryOptions & { codec: CookieCodec<T> },
): Ref<T | undefined>;
export function useRouteQuery(
  name: string,
  options: UseRouteQueryOptions & { default: number },
): Ref<number>;
export function useRouteQuery(
  name: string,
  options: UseRouteQueryOptions & { default: boolean },
): Ref<boolean>;
export function useRouteQuery(
  name: string,
  options: UseRouteQueryOptions & { default: string },
): Ref<string>;
export function useRouteQuery(
  name: string,
  options: UseRouteQueryOptions & { default: string[] },
): Ref<string[]>;
export function useRouteQuery(
  name: string,
  options?: UseRouteQueryOptions,
): Ref<string | undefined>;
export function useRouteQuery(
  name: string,
  options: UseRouteQueryOptions & {
    default?: unknown;
    codec?: CookieCodec<any>;
  } = {},
): Ref<any> {
  const route = useRoute();
  const router = useRouter();
  const server = inject(PAYLOAD_KEY, null)?.server;
  const pending = pendingOf(router);
  const { default: fallback, history } = options;
  const list = !options.codec && Array.isArray(fallback);
  const codec: CookieCodec<any> =
    options.codec ??
    (typeof fallback === "number"
      ? numberCodec
      : typeof fallback === "boolean"
        ? booleanCodec
        : stringCodec);

  const encode = (value: any): string | string[] =>
    list ? [...value] : codec.encode(value);

  return computed({
    get() {
      const query =
        pending.value?.path === route.path ? pending.value.query : route.query;
      const values = [query[name]]
        .flat()
        .filter((value): value is string => typeof value === "string");
      if (values.length) {
        if (list) return values;
        try {
          return codec.decode(values[0]!);
        } catch {}
      }
      return list ? [...(fallback as string[])] : fallback;
    },
    set(value) {
      if (server) return;
      let encoded =
        value === undefined || value === null ? undefined : encode(value);
      if (
        encoded !== undefined &&
        fallback !== undefined &&
        JSON.stringify(encoded) === JSON.stringify(encode(fallback))
      )
        encoded = undefined;
      write(router, name, encoded, history === "push");
    },
  });
}
