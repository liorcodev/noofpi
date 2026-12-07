import { DoofpiClientError } from "doofpi";
import { classifyError } from "../classify-error";

export type SafeFetchResult<T> =
  { data: Awaited<T> } | { error: DoofpiClientError };

/**
 * Runs a doofpi call and returns `{ data }` or `{ error }` instead of throwing: `const result = await safeFetch(() =>
 * client.users.list.read())`, then `"error" in result`. The error is always a `DoofpiClientError`: one the API
 * answered with passes through, a lost connection or a timeout becomes `status: 0`, anything else `status: 500`.
 */
export async function safeFetch<T>(
  fn: () => Promise<T>,
): Promise<SafeFetchResult<T>> {
  try {
    return { data: await fn() };
  } catch (error) {
    switch (classifyError(error)) {
      case "client":
        return { error: error as DoofpiClientError };
      case "network":
        return {
          error: new DoofpiClientError({
            message: "Network error: the server could not be reached",
            status: 0,
            error,
          }),
        };
      default:
        return {
          error: new DoofpiClientError({
            message: "Unexpected error",
            status: 500,
            error,
          }),
        };
    }
  }
}
