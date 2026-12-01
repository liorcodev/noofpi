const HEADER_NAME = /^[A-Za-z0-9-]+$/;
const FORBIDDEN_HEADER_VALUE = /[\u0000-\u001f\u007f]/;

export const isHeaderName = (name: string) => HEADER_NAME.test(name);

export const isHeaderValue = (value: unknown): value is string =>
  typeof value === "string" && !FORBIDDEN_HEADER_VALUE.test(value);

/** Changes the headers of a response, copying it when they are immutable (responses from `fetch()`) */
export function modifyHeaders(
  response: Response,
  change: (headers: Headers) => void,
): Response {
  try {
    change(response.headers);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    change(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

/** Adds `value` to the comma-separated `Vary` header unless it is listed already */
export function appendVary(headers: Headers, value: string): void {
  const current = headers.get("vary");
  if (current === "*") return;
  const listed = (current ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase());
  if (listed.includes(value.toLowerCase())) return;
  headers.set("vary", current ? `${current}, ${value}` : value);
}
