import { ref, shallowRef, type Ref } from "vue";
import type { DoofpiClientError } from "doofpi";
import { handleFailure } from "./doofpi-errors";
import { invalidateData } from "./invalidate";
import type { RetryOptions } from "./retry";
import {
  safeDoofpi,
  type SafeDoofpiCallbacks,
  type SafeDoofpiResult,
} from "./safe-doofpi";

export interface UseDoofpiActionOptions<T>
  extends SafeDoofpiCallbacks<T>, RetryOptions {
  /** Data to fetch again after the call succeeds: a `useAsyncData` / `useDoofpiFetch` key, or `"loader"` for the page's `definePage` loader, e.g. `invalidate: ["profile", "loader"]` */
  invalidate?: string | string[];
}

export interface DoofpiAction<T> {
  /** Runs the call. While one is running another `run()` does nothing and returns the one in progress */
  run(): Promise<SafeDoofpiResult<T>>;
  /** `true` while the call (and the fetching of the invalidated data) runs, e.g. `:loading="action.pending.value"` */
  pending: Ref<boolean>;
  /** The result of the last call that succeeded */
  data: Ref<Awaited<T> | undefined>;
  /** The error of the last call, `null` while it runs and after it succeeded */
  error: Ref<DoofpiClientError | null>;
  /** Clears `data` and `error` */
  reset(): void;
}

/**
 * A call that a user starts (a button, a menu item) with its loading state: `const remove = useDoofpiAction(() =>
 * client.users.remove.write(), { onSuccess, onError })`, then `remove.run()` and `remove.pending`. It uses
 * `safeDoofpi`, so the errors, the callbacks (`onSuccess(data)`, `onError(error)`, `finally()`) and `retry` / `timeout`
 * work the same.
 */
export function useDoofpiAction<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: UseDoofpiActionOptions<T> = {},
): DoofpiAction<T> {
  const pending = ref(false);
  const data: Ref<Awaited<T> | undefined> = shallowRef();
  const error: Ref<DoofpiClientError | null> = shallowRef(null);
  let running: Promise<SafeDoofpiResult<T>> | undefined;

  const run = () => {
    if (running) return running;
    pending.value = true;
    error.value = null;
    running = safeDoofpi(fn, {
      retry: options.retry,
      retryDelay: options.retryDelay,
      timeout: options.timeout,
      async onSuccess(result) {
        data.value = result;
        await options.onSuccess?.(result);
        if (options.invalidate) await invalidateData(options.invalidate);
      },
      async onError(failure) {
        error.value = failure;
        await handleFailure(failure, options);
      },
      finally: options.finally,
    }).finally(() => {
      pending.value = false;
      running = undefined;
    });
    return running;
  };

  return {
    run,
    pending,
    data,
    error,
    reset() {
      data.value = undefined;
      error.value = null;
    },
  };
}
