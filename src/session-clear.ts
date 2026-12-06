import { PROXY_PREFIX } from "./server/types";

export interface ClearOnConfig {
  /** Response statuses of a doofpi call that end the session. Default: `[401]` */
  status?: number[];
  /** Endpoints that never end it, by name (`"auth.signIn"`); a group name (`"auth"`) covers all its endpoints */
  exclude?: string[];
  /**
   * Where the visitor is sent once the session has ended (`"/signin"`), with the page they were on in `?redirect=`:
   * a real `302` while a page renders, a navigation in the browser. Without it the call just fails. A path
   * starting with `/`
   */
  redirect?: string;
}

export interface ResolvedClearOn {
  status: number[];
  exclude: string[];
  redirect?: string | undefined;
}

export function resolveClearOn(
  input: boolean | ClearOnConfig | undefined,
): ResolvedClearOn | undefined {
  if (input === undefined || input === false) return undefined;
  const config = input === true ? {} : input;
  if (typeof config !== "object" || config === null)
    throw new Error("[noofpi] session.clearOn must be a boolean or an object");
  const status = config.status ?? [401];
  if (
    !Array.isArray(status) ||
    !status.length ||
    status.some((s) => !Number.isInteger(s) || s < 400 || s > 599)
  )
    throw new Error(
      "[noofpi] session.clearOn.status must be a list of HTTP error statuses (400-599)",
    );
  const exclude = config.exclude ?? [];
  if (!Array.isArray(exclude) || exclude.some((e) => typeof e !== "string"))
    throw new Error(
      "[noofpi] session.clearOn.exclude must be a list of endpoint names",
    );
  const { redirect } = config;
  if (
    redirect !== undefined &&
    (typeof redirect !== "string" ||
      !redirect.startsWith("/") ||
      redirect.startsWith("//"))
  )
    throw new Error(
      `[noofpi] session.clearOn.redirect must be a path starting with "/" (got "${String(redirect)}")`,
    );
  return { status: [...status], exclude: [...exclude], redirect };
}

/** Where the visitor on `pathname` goes after the session ended, or `undefined` (no `redirect`, or already there) */
export function clearRedirectTarget(
  clearOn: ResolvedClearOn | undefined,
  page: { pathname: string; search?: string },
): string | undefined {
  const target = clearOn?.redirect;
  if (!target || page.pathname === target.split("?")[0]) return undefined;
  const wanted = encodeURIComponent(page.pathname + (page.search ?? ""));
  return `${target}${target.includes("?") ? "&" : "?"}redirect=${wanted}`;
}

/** `auth.signIn` for `/doofpi.auth.signIn` (also behind the pfetch proxy prefix); `undefined` outside the doofpi `root` */
export function endpointName(
  pathname: string,
  root: string,
): string | undefined {
  const path = pathname.startsWith(PROXY_PREFIX + "/")
    ? pathname.slice(PROXY_PREFIX.length)
    : pathname;
  if (!path.startsWith(root)) return undefined;
  const rest = path.slice(root.length);
  if (rest !== "" && rest[0] !== "." && rest[0] !== "/") return undefined;
  return rest.replace(/^[./]+/, "").replace(/\//g, ".");
}

/** Whether a doofpi response of `status` for the request path `pathname` ends the session */
export function endsSession(
  clearOn: ResolvedClearOn | undefined,
  status: number,
  pathname: string,
  root: string,
): boolean {
  if (!clearOn || !clearOn.status.includes(status)) return false;
  const name = endpointName(pathname, root);
  if (name === undefined) return false;
  return !clearOn.exclude.some((e) => name === e || name.startsWith(e + "."));
}
