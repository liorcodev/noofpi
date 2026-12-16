import { getCurrentScope, onScopeDispose } from "vue";

type Refresh = () => Promise<unknown>;

/** Browser only: the data that is on screen, by key, so a write can refetch what it changed */
const registry = new Map<string, Set<Refresh>>();

/** Key of the current page's loader in {@link invalidateData} */
export const LOADER_INVALIDATE_KEY = "loader";

/** Makes `invalidateData(key)` refetch with `refresh`; unregisters when the current effect scope (a component) ends */
export function registerRefresh(key: string, refresh: Refresh): () => void {
  let refreshers = registry.get(key);
  if (!refreshers) registry.set(key, (refreshers = new Set()));
  refreshers.add(refresh);
  const stop = () => {
    refreshers.delete(refresh);
    if (!refreshers.size && registry.get(key) === refreshers)
      registry.delete(key);
  };
  if (getCurrentScope()) onScopeDispose(stop);
  return stop;
}

const matches = (key: string, pattern: string) =>
  key === pattern || key.startsWith(pattern + ":");

/**
 * Fetches again the data that is on screen under `key`: a `useAsyncData` / `useDoofpiFetch` key, or `"loader"` for the
 * current page's `definePage` loader. A key also matches the keys that continue it after a colon (`"users"` matches
 * `"users"` and `"users:5"`). Resolves when every refetch is done. It does nothing on the server.
 */
export async function invalidateData(keys: string | string[]): Promise<void> {
  const patterns = Array.isArray(keys) ? keys : [keys];
  const refreshers = new Set<Refresh>();
  for (const [key, set] of registry)
    if (patterns.some((pattern) => matches(key, pattern)))
      for (const refresh of set) refreshers.add(refresh);
  await Promise.all([...refreshers].map((refresh) => refresh()));
}
