/** Which request headers `useRequestHeaders()` returns */
export interface RequestHeadersConfig {
  /** Exceptions to `block`: a header in both lists is returned */
  allow?: string[];
  /** Headers to hide, on top of `cookie` and `authorization`. `"*"` hides every header */
  block?: string[];
}

export type ResolvedRequestHeaders = Required<RequestHeadersConfig>;

export const DEFAULT_REQUEST_HEADERS: ResolvedRequestHeaders = {
  allow: [],
  block: ["cookie", "authorization"],
};

// An HTTP token without `*`, so a pattern like `x-*` fails instead of silently matching nothing
const NAME = /^[A-Za-z0-9!#$%&'+\-.^_`|~]+$/;

/** Validates the lists and lowercases the names */
export function resolveRequestHeaders(
  input: RequestHeadersConfig = {},
): ResolvedRequestHeaders {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw new Error("[noofpi] security.requestHeaders must be an object");
  const list = (option: "allow" | "block"): string[] => {
    const names = input[option] ?? [];
    if (!Array.isArray(names))
      throw new Error(
        `[noofpi] security.requestHeaders.${option} must be a list of header names`,
      );
    return names.map((name) => {
      if (
        typeof name !== "string" ||
        !(NAME.test(name) || (option === "block" && name === "*"))
      )
        throw new Error(
          `[noofpi] security.requestHeaders.${option}: "${String(name)}" is not a header name`,
        );
      return name.toLowerCase();
    });
  };
  return { allow: list("allow"), block: list("block") };
}

/** `over` on top of `base`: it decides for the headers it lists, `base` still decides for the rest */
export function mergeRequestHeaders(
  base: ResolvedRequestHeaders,
  over: ResolvedRequestHeaders,
): ResolvedRequestHeaders {
  const blocks = (name: string) =>
    over.block.includes("*") || over.block.includes(name);
  return {
    allow: [
      ...new Set([
        ...over.allow,
        ...base.allow.filter((name) => !blocks(name)),
      ]),
    ],
    block: [...new Set([...base.block, ...over.block])],
  };
}

/** The headers the lists let through, keyed by lowercase name */
export function filterRequestHeaders(
  headers: Headers,
  { allow, block }: ResolvedRequestHeaders = DEFAULT_REQUEST_HEADERS,
): Record<string, string> {
  return Object.fromEntries(
    [...headers].filter(
      ([name]) =>
        allow.includes(name) || !(block.includes("*") || block.includes(name)),
    ),
  );
}
