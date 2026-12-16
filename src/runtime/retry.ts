import { classifyError } from "../classify-error";

export interface RetryOptions {
  /** Extra attempts after a failure with no answer (a lost connection or a timeout). An error the API answered with is never retried. Default `0` */
  retry?: number;
  /** Wait before the first retry in milliseconds, doubled for every further one. Default `300` */
  retryDelay?: number;
  /** Gives an attempt up after this many milliseconds as a `TimeoutError` (status `0`). The request is only cancelled if the call uses the `signal` it is given */
  timeout?: number;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function attempt<T>(
  fn: (signal: AbortSignal) => Promise<T> | T,
  timeout: number | undefined,
): Promise<T> {
  const controller = new AbortController();
  if (timeout === undefined) return Promise.resolve(fn(controller.signal));
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException(
        `The request timed out after ${timeout}ms`,
        "TimeoutError",
      );
      controller.abort(error);
      reject(error);
    }, timeout);
  });
  return Promise.race([
    Promise.resolve(fn(controller.signal)),
    expired,
  ]).finally(() => clearTimeout(timer));
}

/**
 * Runs `fn` with the retry and timeout rules and throws the last error unchanged. Only failures without an answer are
 * retried (`classifyError` = `"network"`), so a `4xx` or `5xx` from the API is never repeated. A retried write may
 * reach the API twice, so only retry writes that are safe to repeat.
 */
export async function callWithRetry<T>(
  fn: (signal: AbortSignal) => Promise<T> | T,
  options: RetryOptions = {},
): Promise<T> {
  const { retry = 0, retryDelay = 300, timeout } = options;
  for (let tries = 0; ; tries++) {
    try {
      return await attempt(fn, timeout);
    } catch (error) {
      if (tries >= retry || classifyError(error) !== "network") throw error;
      await sleep(retryDelay * 2 ** tries);
    }
  }
}
