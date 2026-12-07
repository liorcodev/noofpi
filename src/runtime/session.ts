import type { Ref } from "vue";
import type { RegisteredExposedSession, SessionData } from "../session";
import { SESSION_PATH } from "../server/types";
import { useState } from "./state";

/** Key of the session's browser-visible data in `useState` (so it travels with the page like any state) */
export const SESSION_STATE_KEY = "noofpi:session";

export interface UseSession<T extends SessionData = RegisteredExposedSession> {
  /**
   * The part of the session the `session.expose` option lists: set by the server while it renders, so SSR and hydration
   * agree. Read-only here; change the session on the server (a doofpi endpoint, a server middleware)
   */
  data: Readonly<Ref<Readonly<T>>>;
  /** Fetches the session again, e.g. after logging in or out through the API. It does nothing on the server */
  refresh(): Promise<void>;
}

/** Browser only: loads the exposed session data from the server into `state` */
export async function refreshSession(state: Ref<unknown>): Promise<void> {
  if (typeof window === "undefined") return;
  const response = await fetch(SESSION_PATH, {
    headers: { accept: "application/json" },
    credentials: "same-origin",
  });
  if (!response.ok)
    throw new Error(`[noofpi] Could not load the session (${response.status})`);
  const body = (await response.json()) as { data?: SessionData };
  state.value = body.data ?? {};
}

/**
 * The visitor's session as far as the browser may see it (the keys of `session.expose`), on the server and in the
 * browser. The full session, with what must stay private, is only reachable on the server with `getSession(request)`
 * from `noofpi/server`. Call it inside `setup()`, a route middleware or any code that runs while rendering.
 */
export function useSession<
  T extends SessionData = RegisteredExposedSession,
>(): UseSession<T> {
  const data = useState<T>(SESSION_STATE_KEY, () => ({}) as T);
  return { data, refresh: () => refreshSession(data) };
}
