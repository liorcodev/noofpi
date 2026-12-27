import { DoofpiClientError } from "doofpi";
import { classifyError } from "../classify-error";
import { handleFailure } from "./doofpi-errors";
import { callWithRetry, type RetryOptions } from "./retry";

export type SafeDoofpiResult<T> =
  { data: Awaited<T> } | { error: DoofpiClientError };

export interface SafeDoofpiCallbacks<T> {
  /** Runs with the data when the call succeeds. */
  onSuccess?: (data: Awaited<T>) => unknown;
  /** Runs with the error when the call fails. Without it the global error handler runs (see `defineErrorPlugin`). */
  onError?: (error: DoofpiClientError) => unknown;
  /** Title for the global error handler (a message key or plain text), used when there is no `onError` */
  errorTitle?: string;
  /** Runs last, after `onSuccess` or `onError`, whatever the outcome (even if a callback throws). */
  finally?: () => unknown;
}

export type SafeDoofpiOptions<T> = SafeDoofpiCallbacks<T> & RetryOptions;

/**
 * Runs a doofpi call and returns `{ data }` or `{ error }` instead of throwing: `const result = await safeDoofpi(() =>
 * client.users.list.read())`, then `"error" in result`. The error is always a `DoofpiClientError`: one the API
 * answered with passes through, a lost connection or a timeout becomes `status: 0`, anything else `status: 500`.
 *
 * Pass `{ onSuccess, onError, finally }` to react without checking the result; callbacks may be async and are awaited.
 * `retry`, `retryDelay` and `timeout` repeat or give up a call that gets no answer; `fn` receives an `AbortSignal` that
 * is aborted on a timeout.
 */
export async function safeDoofpi<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options?: SafeDoofpiOptions<T>,
): Promise<SafeDoofpiResult<T>> {
  try {
    const result = await run(fn, options);
    if ("error" in result) await handleFailure(result.error, options);
    else await options?.onSuccess?.(result.data);
    return result;
  } finally {
    await options?.finally?.();
  }
}

async function run<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  retry: RetryOptions | undefined,
): Promise<SafeDoofpiResult<T>> {
  try {
    return { data: await callWithRetry(fn, retry) };
  } catch (error) {
    return { error: toClientError(error) };
  }
}

/** Anything a call threw, as the `DoofpiClientError` callers handle */
export function toClientError(error: unknown): DoofpiClientError {
  switch (classifyError(error)) {
    case "client":
      return error as DoofpiClientError;
    case "network":
      return new DoofpiClientError({
        message: "Network error: the server could not be reached",
        status: 0,
        error,
      });
    default:
      return new DoofpiClientError({
        message: "Unexpected error",
        status: 500,
        error,
      });
  }
}
