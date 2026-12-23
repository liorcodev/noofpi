import type Doofpi from "doofpi";
import type { Register } from "./register";
import {
  validateRouteRules,
  type RouteRule,
  type RouteRules,
} from "./route-rules";
import { PROXY_PREFIX } from "./server/types";

type Routes = Parameters<Doofpi["routes"]>[0];

/** What a rule of one doofpi endpoint may set: the options that apply to an API path, not to a page */
export type EndpointRule = Pick<RouteRule, "security" | "headers" | "cors">;

/** `"users.list"`, `"me.avatar.upload"`: the dotted path of every endpoint of a routes type, `string` for `any` */
type EndpointPaths<R, Prefix extends string = ""> = 0 extends 1 & R
  ? string
  : R extends Routes
    ? {
        [K in keyof R & string]: R[K] extends Routes
          ? EndpointPaths<R[K], `${Prefix}${K}.`>
          : `${Prefix}${K}`;
      }[keyof R & string]
    : never;

type RegisteredSources =
  | (Register extends { localRoutes: infer R extends Routes } ? R : never)
  | (Register extends { remoteRoutes: infer R extends Routes } ? R : never)
  | (Register extends { routes: infer R extends Routes } ? R : never);

/** The endpoints of the routes registered through {@link Register}, any string while none are registered */
export type EndpointName = [RegisteredSources] extends [never]
  ? string
  : EndpointPaths<RegisteredSources>;

/** Rules keyed by the dotted path of an endpoint (`"users.list"`), as in the routes you registered */
export type EndpointRules = { [Name in EndpointName]?: EndpointRule };

const ENDPOINT_OPTIONS = ["security", "headers", "cors"];
const ENDPOINT_NAME = /^[^\s*/.]+(\.[^\s*/.]+)*$/;

/**
 * Turns `doofpi.rules` into `routeRules` patterns: the endpoint's path on the API (`/doofpi.users.list`) and on the
 * pfetch proxy (`/_noofpi/proxy/doofpi.users.list`), so every option works as it does for any other `routeRules` path
 */
export function expandEndpointRules(
  rules: unknown,
  root: string,
  routeRules: RouteRules,
  ssr: boolean,
): RouteRules {
  if (rules === undefined) return {};
  if (typeof rules !== "object" || rules === null || Array.isArray(rules))
    throw new Error(
      '[noofpi] doofpi.rules must be an object keyed by endpoint, e.g. { "users.list": { ... } }',
    );
  const expanded: RouteRules = {};
  for (const [name, rule] of Object.entries(rules)) {
    const where = `doofpi.rules["${name}"]`;
    if (!ENDPOINT_NAME.test(name))
      throw new Error(
        `[noofpi] ${where}: the key must be the path of an endpoint like "users.list" (names joined by dots, without "/" or "*")`,
      );
    if (typeof rule !== "object" || rule === null || Array.isArray(rule))
      throw new Error(`[noofpi] ${where} must be an object`);
    for (const option of Object.keys(rule))
      if (!ENDPOINT_OPTIONS.includes(option))
        throw new Error(
          `[noofpi] ${where}.${option} is not supported: a rule for an endpoint takes ${ENDPOINT_OPTIONS.join(", ")}`,
        );
    const api = `${root}.${name}`;
    const proxy = `${PROXY_PREFIX}${root}.${name}`;
    for (const pattern of [api, proxy]) {
      if (pattern in routeRules)
        throw new Error(
          `[noofpi] ${where} and routeRules["${pattern}"] are the same path: keep one of them`,
        );
    }
    try {
      validateRouteRules({ [api]: rule as RouteRule }, ssr);
    } catch (error) {
      throw new Error(
        (error as Error).message.replace(`routeRules["${api}"]`, where),
      );
    }
    expanded[api] = rule as RouteRule;
    expanded[proxy] = rule as RouteRule;
  }
  return expanded;
}
