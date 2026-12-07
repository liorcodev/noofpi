import { matchesRoutePattern } from "./route-rules";

/** Path patterns (like `routeRules`) and the role(s) a session needs to open them */
export type RoleRules = Record<string, string | string[]>;

export interface ResolvedRoleRules {
  pattern: string;
  roles: string[];
}

export function resolveRoleRules(
  guard: string,
  roles: RoleRules | undefined,
  role: unknown,
): ResolvedRoleRules[] {
  if (!roles) return [];
  if (typeof role !== "function")
    throw new Error(`[noofpi] ${guard}: \`roles\` needs a \`role\` function`);
  return Object.entries(roles).map(([pattern, list]) => ({
    pattern,
    roles: Array.isArray(list) ? list : [list],
  }));
}

/** Every rule that matches `path` must list the session's role; a session without a role passes none */
export function hasRoleFor(
  rules: ResolvedRoleRules[],
  path: string,
  role: string | undefined,
): boolean {
  return rules.every(
    (rule) =>
      !matchesRoutePattern(rule.pattern, path) ||
      (role !== undefined && rule.roles.includes(role)),
  );
}
