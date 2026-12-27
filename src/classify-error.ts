import { DoofpiClientError } from "doofpi";

/**
 * What kind of failure an error is:
 * - `"client"`: a `DoofpiClientError`, the API answered with an error status
 * - `"network"`: no answer, a `TypeError` (connection lost) or a `TimeoutError`
 * - `"unknown"`: anything else
 */
export type ErrorKind = "client" | "network" | "unknown";

/** The translation key an API sends in `details.key` */
export function errorKey(error: unknown): string | undefined {
  const key = (error as { details?: { key?: unknown } } | null | undefined)
    ?.details?.key;
  return typeof key === "string" ? key : undefined;
}

export function classifyError(error: unknown): ErrorKind {
  if (error instanceof DoofpiClientError) return "client";
  if (
    error instanceof TypeError ||
    (error instanceof DOMException && error.name === "TimeoutError")
  )
    return "network";
  return "unknown";
}
