import {
  computed,
  getCurrentScope,
  onScopeDispose,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import { useState } from "./state";

export interface BreadcrumbItem {
  label: string;
  /** Left out for the current page and for a segment that has no page */
  to?: string;
  icon?: string;
}

export interface UseBreadcrumbOptions {
  /** First crumb, before the ones of the path */
  home?: BreadcrumbItem;
  /** Number of leading path segments to leave out, e.g. `1` for `dashboard` when `home` already points there */
  skip?: number;
  /** Labels by path (`"/dashboard/admin": "Administration"`), used instead of the one made from the segment */
  labels?: Record<string, string>;
}

type Label = MaybeRefOrGetter<string | undefined>;

export interface SetBreadcrumbLabel {
  /** Names the crumb of the current page */
  (label: Label): void;
  /** Names the crumb of `path` (a URL of the current route or one of its parents) */
  (path: string, label: Label): void;
}

export interface Breadcrumb {
  items: ComputedRef<BreadcrumbItem[]>;
  setLabel: SetBreadcrumbLabel;
}

const STATE_KEY = "noofpi:breadcrumb";

const titleCase = (segment: string) => {
  const text = segment.replace(/[-_]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** Whether a route pattern (`/users/:id`, `/docs/:slug(.*)*`) matches `path`; avoids `router.resolve`, which warns about misses */
function matches(pattern: string, path: string): boolean {
  const patternSegments = pattern.split("/").filter(Boolean);
  const segments = path.split("/").filter(Boolean);
  for (const [index, part] of patternSegments.entries()) {
    if (part.startsWith(":") && part.endsWith("*")) return true;
    if (index >= segments.length) return false;
    if (!part.startsWith(":") && part !== segments[index]) return false;
  }
  return patternSegments.length === segments.length;
}

/**
 * The breadcrumb of the current route: one crumb per path segment, `home` first. The label of a crumb is, in order,
 * what `setLabel` set for its path, `options.labels`, the value of a route param, or the segment in title case. A crumb
 * links only when a page exists for its path. Call it inside `setup()`.
 *
 * ```ts
 * const { items } = useBreadcrumb({ home: { label: "Home", to: "/dashboard" }, skip: 1 });
 * // in a page: setLabel(() => user.value?.name)
 * ```
 */
export function useBreadcrumb(options: UseBreadcrumbOptions = {}): Breadcrumb {
  const route = useRoute();
  const router = useRouter();
  const overrides = useState<Record<string, string>>(STATE_KEY, () => ({}));

  const items = computed<BreadcrumbItem[]>(() => {
    const segments = route.path.split("/").filter(Boolean);
    const params = new Set(
      Object.values(route.params)
        .flat()
        .map((value) => String(value)),
    );
    const patterns = router.getRoutes().map((record) => record.path);
    const crumbs = segments.map((segment, index): BreadcrumbItem => {
      const path = "/" + segments.slice(0, index + 1).join("/");
      const value = decode(segment);
      const label =
        overrides.value[path] ??
        options.labels?.[path] ??
        (params.has(value) ? value : titleCase(value));
      const last = index === segments.length - 1;
      return last || !patterns.some((pattern) => matches(pattern, path))
        ? { label }
        : { label, to: path };
    });
    return [
      ...(options.home ? [options.home] : []),
      ...crumbs.slice(options.skip ?? 0),
    ];
  });

  const setLabel = ((...args: [Label] | [string, Label]) => {
    const [path, label] = args.length === 1 ? [undefined, args[0]] : args;
    if (
      import.meta.env.DEV &&
      path !== undefined &&
      route.path !== path &&
      !route.path.startsWith(path.replace(/\/$/, "") + "/")
    )
      console.warn(
        `[noofpi] setLabel("${path}", ...): "${path}" is not a part of the current route "${route.path}", so no crumb shows it`,
      );
    let applied: { key: string; value: string } | undefined;
    const clear = () => {
      if (applied && overrides.value[applied.key] === applied.value) {
        const { [applied.key]: _removed, ...rest } = overrides.value;
        overrides.value = rest;
      }
      applied = undefined;
    };
    // Reads `route.path` for the shorthand, so a page that stays mounted while the id changes moves its label along
    watch(
      () => [path ?? route.path, toValue(label)] as const,
      ([key, value]) => {
        clear();
        if (value) {
          overrides.value = { ...overrides.value, [key]: value };
          applied = { key, value };
        }
      },
      { immediate: true },
    );
    if (getCurrentScope()) onScopeDispose(clear);
  }) as SetBreadcrumbLabel;

  return { items, setLabel };
}
