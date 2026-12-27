import { DoofpiClientError, DoofpiError } from "doofpi";
import { classifyError, errorKey } from "../classify-error";

export interface ToDoofpiErrorOptions {
  /** Message to answer with for an upstream status (`{ 401: "Incorrect password" }`) */
  messages?: Record<number, string>;
  /** Message for an upstream status that is not in `messages`. Default: the API's message below 500, else `"Unexpected error"` */
  fallback?: string;
}

/**
 * Turns what a doofpi call to another API threw into the `DoofpiError` to throw from your endpoint. An error the API
 * answered with keeps its status (the message comes from `messages`, else `fallback`, else the API); below 500 its
 * `issues` and `details.key` are passed on too. A lost connection or a timeout is a `503` and anything else a `500`.
 * The original error is only kept as `cause`, so it is not sent to the client:
 * `catch (error) { throw toDoofpiError(error) }`.
 */
export function toDoofpiError(
  error: unknown,
  options: ToDoofpiErrorOptions = {},
): DoofpiError {
  const kind = classifyError(error);
  if (kind === "client") {
    const { status, message, issues } = error as DoofpiClientError;
    const expected = status < 500;
    const key = expected ? errorKey(error) : undefined;
    return withCause(
      new DoofpiError({
        message:
          options.messages?.[status] ??
          options.fallback ??
          (expected ? message : "Unexpected error"),
        status,
        issues: expected ? issues : undefined,
        details: key ? { key } : undefined,
      }),
      error,
    );
  }
  const unavailable = kind === "network";
  return withCause(
    new DoofpiError({
      message: unavailable ? "Service unavailable" : "Internal error",
      status: unavailable ? 503 : 500,
    }),
    error,
  );
}

const withCause = (target: DoofpiError, cause: unknown): DoofpiError =>
  Object.assign(target, { cause });
