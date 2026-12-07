import {
  computed,
  inject,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
} from "vue";
import { DOOFPI_KEY, PROXY_PREFIX } from "./doofpi-client";
import { useState } from "./state";

export interface UseDoofpiImageOptions {
  /** Whether the image exists (a flag from your own data). While it is falsy `src` is `undefined`. Default: `true` */
  exists?: MaybeRefOrGetter<boolean | undefined>;
}

export interface DoofpiImage {
  /** Same-origin URL of the `download` endpoint, for `<img :src>`; `undefined` while `exists` is falsy */
  src: ComputedRef<string | undefined>;
  /** Changes the URL after the image was replaced, so the browser does not show the cached one */
  refresh: () => void;
}

/**
 * The URL of a doofpi `download` endpoint that serves an image (`useDoofpiImage("users.avatar")`), loaded by the
 * browser through the noofpi proxy, so the session cookie applies. Give it the flag that tells whether the image
 * exists: the server then renders `src` as `undefined` and the markup has no image that is going to fail to load (an
 * `NAvatar` shows its initials right away). Call `refresh()` after an upload, as the endpoint keeps its URL.
 * Call inside `setup()`.
 */
export function useDoofpiImage(
  route: string,
  options: UseDoofpiImageOptions = {},
): DoofpiImage {
  const clients = inject(DOOFPI_KEY, null);
  if (!clients)
    throw new Error(
      "[noofpi] useDoofpiImage() must be called inside setup() or app.runWithContext()",
    );
  const version = useState<number>(`noofpi:image:${route}`, () => 0);
  const src = computed(() => {
    if (!toValue(options.exists ?? true)) return undefined;
    const url = `${PROXY_PREFIX}${clients.root}.${route}`;
    return version.value ? `${url}?v=${version.value}` : url;
  });
  return { src, refresh: () => version.value++ };
}
