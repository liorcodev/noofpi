import type { CacheRule } from "../route-rules";

/** A rendered page kept by a `cache` route rule */
export interface CachedPage {
  body: string;
  status: number;
  headers: [string, string][];
  storedAt: number;
}

const MAX_ENTRIES = 500;

/** In-memory store of rendered pages. One per handler, so nothing is shared between apps */
export class PageCache {
  private entries = new Map<string, CachedPage>();
  private inflight = new Map<string, Promise<unknown>>();

  get(key: string): CachedPage | undefined {
    return this.entries.get(key);
  }

  set(key: string, page: CachedPage): void {
    this.entries.delete(key);
    this.entries.set(key, page);
    // Maps iterate in insertion order, so the first key is the one stored longest ago
    if (this.entries.size > MAX_ENTRIES)
      this.entries.delete(this.entries.keys().next().value!);
  }

  clear(): void {
    this.entries.clear();
  }

  /** Runs `render` for `key` unless one is running already: concurrent requests share its result instead of each rendering */
  share<T>(key: string, render: () => Promise<T>): Promise<T> {
    let running = this.inflight.get(key) as Promise<T> | undefined;
    if (!running) {
      running = render().finally(() => this.inflight.delete(key));
      this.inflight.set(key, running);
    }
    return running;
  }

  isRendering(key: string): boolean {
    return this.inflight.has(key);
  }
}

/** `fresh`: serve as is. `stale`: serve and refresh in the background. `expired`: render again */
export function cacheState(
  page: CachedPage,
  rule: CacheRule,
  now: number,
): "fresh" | "stale" | "expired" {
  const age = (now - page.storedAt) / 1000;
  if (age < rule.maxAge) return "fresh";
  return age < rule.maxAge + (rule.swr ?? 0) ? "stale" : "expired";
}

/**
 * The `Cache-Control` value of a rule's responses. A rule that varies by credentials renders someone's own page, so
 * it is `private`: a shared cache (a CDN) may ignore cookies and hand that page to another visitor
 */
export function cacheControl(rule: CacheRule): string {
  const personal = rule.vary?.some((name) =>
    /^(cookie|authorization)$/i.test(name),
  );
  const parts = [personal ? "private" : "public", `max-age=${rule.maxAge}`];
  if (rule.swr) parts.push(`stale-while-revalidate=${rule.swr}`);
  return parts.join(", ");
}

/** The key of a request's page: its URL (with the origin, which a page may render), plus the values of the `vary` headers */
export function cacheKey(url: URL, request: Request, vary: string[] = []) {
  const headers = vary
    .map((name) => name.toLowerCase())
    .sort()
    .map((name) => `${name}=${request.headers.get(name) ?? ""}`);
  return [url.origin + url.pathname + url.search, ...headers].join("\n");
}
