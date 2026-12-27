import {
  getCurrentInstance,
  inject,
  onMounted,
  onServerPrefetch,
  ref,
  type InjectionKey,
  type Ref,
} from "vue";
import { errorKey } from "../classify-error";
import { isNoofpiError } from "../error";
import type { AsyncDataError, PayloadData } from "../payload";
import { handleFailure } from "./doofpi-errors";
import { registerRefresh } from "./invalidate";
import { LOADING_KEY } from "./loading";
import { callWithRetry, type RetryOptions } from "./retry";

export interface NoofpiPayloadState extends PayloadData {
  server: boolean;
  /** Server only: a guard sent the visitor to another page load, so the answer is a redirect to this URL */
  externalRedirect?: string;
}

export const PAYLOAD_KEY: InjectionKey<NoofpiPayloadState> =
  Symbol("noofpi:payload");

export interface UseAsyncDataOptions extends RetryOptions {
  /** Fetch during SSR and transfer the result to the browser (default: `true`). `false` fetches in the browser only. */
  server?: boolean;
  /** Runs in the browser when the fetch fails. Without it the global error handler runs (see `defineErrorPlugin`) */
  onError?: (error: AsyncDataError) => unknown;
  /** Title for the global error handler (a message key or plain text) */
  errorTitle?: string;
}

export interface AsyncData<T> {
  data: Ref<T | undefined>;
  error: Ref<AsyncDataError | undefined>;
  pending: Ref<boolean>;
  /** Fetch again (always runs the handler) */
  refresh: () => Promise<void>;
}

/** A doofpi API answered with an error status: its message was written for clients (matched by name, the module can be loaded twice) */
const isDoofpiClientError = (error: unknown) =>
  error instanceof Error && error.name === "DoofpiClientError";

/** On the server only `createError()` and doofpi API error messages are kept: any other error is an unexpected failure that must not reach the HTML */
export function toError(error: unknown, server = false): AsyncDataError {
  const { message, status } = (error ?? {}) as {
    message?: unknown;
    status?: unknown;
  };
  const hidden = server && !isNoofpiError(error) && !isDoofpiClientError(error);
  const key = hidden ? undefined : errorKey(error);
  return {
    message: hidden
      ? "Internal Server Error"
      : typeof message === "string"
        ? message
        : String(error),
    ...(typeof status === "number" ? { status } : {}),
    ...(key ? { details: { key } } : {}),
  };
}

/**
 * Fetches data once and shares it between server and browser: on the server the handler runs while rendering and
 * the result is embedded in the HTML; the browser hydrates from it without calling the handler again.
 * Client-side navigation runs the handler in the browser. `key` must be unique per piece of data.
 * Results must be JSON-serializable. Call inside `setup()`.
 */
export function useAsyncData<T>(
  key: string,
  handler: () => Promise<T>,
  options: UseAsyncDataOptions = {},
): AsyncData<T> {
  const payload = inject(PAYLOAD_KEY, null);
  if (!payload)
    throw new Error("[noofpi] useAsyncData() must be called inside setup()");

  const hydrated =
    !payload.server && (key in payload.data || key in payload.errors);
  const data = ref(hydrated ? payload.data[key] : undefined) as Ref<
    T | undefined
  >;
  const error = ref(hydrated ? payload.errors[key] : undefined) as Ref<
    AsyncDataError | undefined
  >;
  const pending = ref(!hydrated);
  const loading = inject(LOADING_KEY, null);

  const refresh = async () => {
    const done = loading?.track();
    pending.value = true;
    error.value = undefined;
    try {
      data.value = await callWithRetry(() => handler(), options);
    } catch (e) {
      error.value = toError(e, payload.server);
      if (!payload.server) await handleFailure(error.value, options);
    } finally {
      pending.value = false;
      done?.();
    }
  };

  if (payload.server) {
    if (options.server !== false) {
      onServerPrefetch(async () => {
        await refresh();
        if (error.value) payload.errors[key] = error.value;
        else payload.data[key] = data.value === undefined ? null : data.value;
      });
    }
  } else if (!hydrated) {
    void refresh();
  } else if (error.value && getCurrentInstance()) {
    // An error of the server render is reported once mounted, so hydration matches
    const failed = error.value;
    onMounted(() => handleFailure(failed, options));
  }
  if (!payload.server) registerRefresh(key, refresh);

  return { data, error, pending, refresh };
}
