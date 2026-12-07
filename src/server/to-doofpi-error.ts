import { DoofpiClientError, DoofpiError } from "doofpi";
import { classifyError } from "../classify-error";

export interface ToDoofpiErrorOptions {
  /** Message to answer with for an upstream status (`{ 401: "Incorrect password" }`) */
  messages?: Record<number, string>;
  /** Message for an upstream status that is not in `messages`. Default: `"Unexpected error"` */
  fallback?: string;
}

/**
 * Turns what a doofpi call to another API threw into the `DoofpiError` to throw from your endpoint. An error the API
 * answered with keeps its status (the message comes from `messages`, else `fallback`), a lost connection or a timeout
 * is a `503` and anything else a `500`: `catch (error) { throw toDoofpiError(error, { messages: { 401: "..." } }) }`.
 */
export function toDoofpiError(
  error: unknown,
  options: ToDoofpiErrorOptions = {},
): DoofpiError {
  const kind = classifyError(error);
  if (kind === "client") {
    const { status } = error as DoofpiClientError;
    return new DoofpiError({
      message:
        options.messages?.[status] ?? options.fallback ?? "Unexpected error",
      status,
      error,
    });
  }
  const unavailable = kind === "network";
  return new DoofpiError({
    message: unavailable ? "Service unavailable" : "Internal error",
    status: unavailable ? 503 : 500,
    error,
  });
}
