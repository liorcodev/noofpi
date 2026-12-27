import { inject, ref, shallowRef, type Ref } from "vue";
import { routeLocationKey } from "vue-router";
import type { DoofpiClientError } from "doofpi";
import type { FetchMode } from "../fetch-mode";
import {
  useDoofpi,
  type DoofpiClient,
  type RoutesForMode,
} from "./doofpi-client";
import { handleFailure } from "./doofpi-errors";
import { navigateTo } from "./navigate";
import {
  safeDoofpi,
  type SafeDoofpiCallbacks,
  type SafeDoofpiResult,
} from "./safe-doofpi";
import { useSession } from "./session";
import { useState } from "./state";
import type { RetryOptions } from "./retry";

/** Key of the signed-in user in `useState`, so it travels with the page like any state */
export const AUTH_USER_KEY = "noofpi:auth:user";

/** Query parameter a guard puts the wanted page in: `/signin?redirect=/dashboard` */
const REDIRECT_PARAM = "redirect";

export interface AuthConfig<
  U,
  C,
  M extends FetchMode | undefined = undefined,
  MU extends FetchMode | undefined = undefined,
> extends RetryOptions {
  /** Fetch mode of `signIn` and `signOut` (`"lfetch"` for endpoints in your own `server/doofpi.ts`). Default: the page's */
  mode?: M;
  /** Fetch mode of `user`, when it differs from `mode` (the user comes from the API, the sign-in from your server). Default: the page's */
  userMode?: MU;
  /** Name of the state that holds the user, so you can have several `defineAuth` (`"admin"`). Default `"noofpi:auth:user"` */
  key?: string;
  /** Loads the signed-in user: `(client) => client.v1.me.getMeSession.read()` */
  user: (client: DoofpiClient<RoutesForMode<MU>>) => Promise<U>;
  /** Signs in with what the form sends: `(client, credentials) => client.auth.signIn.write(credentials)` */
  signIn: (
    client: DoofpiClient<RoutesForMode<M>>,
    credentials: C,
  ) => Promise<unknown>;
  /** Signs out: `(client) => client.auth.signOut.write()` */
  signOut: (client: DoofpiClient<RoutesForMode<M>>) => Promise<unknown>;
  /** Where `signIn` goes when the page was not asked for in `?redirect=`. Default `/` */
  afterSignIn?: string;
  /** Where `signOut` goes. Default `/signin` */
  afterSignOut?: string;
  /** Load the target as a whole page (a full reload) instead of navigating inside the app, see `navigateTo` */
  external?: boolean;
}

export interface AuthRedirect {
  /** Go here instead of the configured page, or `false` to stay */
  redirect?: string | false;
  /** Load the target as a whole page (`true`) or navigate inside the app (`false`) for this call, instead of the config's `external` */
  external?: boolean;
}

/** What one `signIn` / `signOut` call takes: callbacks, where to go, and `retry` / `retryDelay` / `timeout` for this call (the config's are the defaults) */
export type AuthCallOptions = SafeDoofpiCallbacks<unknown> &
  AuthRedirect &
  RetryOptions;

export interface Auth<U, C> {
  /** The signed-in user, `null` when signed out or before `refresh()` loaded it. Shared by every `useAuth()` */
  user: Ref<U | null>;
  /** `true` while `signIn` or `signOut` runs */
  pending: Ref<boolean>;
  /** The error of the last `signIn` or `signOut`, `null` otherwise */
  error: Ref<DoofpiClientError | null>;
  /** Loads the user again: `user` is the result, or `null` when the call fails (no session) */
  refresh(
    options?: SafeDoofpiCallbacks<U> & RetryOptions,
  ): Promise<SafeDoofpiResult<U>>;
  /** Signs in, loads the user, then goes to `?redirect=` (a path of this app), else `afterSignIn` */
  signIn(
    credentials: C,
    options?: AuthCallOptions,
  ): Promise<SafeDoofpiResult<unknown>>;
  /** Signs out, clears the user, then goes to `afterSignOut`. Also works as an event handler: `@click="signOut"` */
  signOut(
    options?: AuthCallOptions | Event,
  ): Promise<SafeDoofpiResult<unknown>>;
}

/** A path inside this app: never `//host` or `/\host`, which browsers read as another site */
const isLocalPath = (value: unknown): value is string =>
  typeof value === "string" &&
  value.startsWith("/") &&
  !value.startsWith("//") &&
  !value.includes("\\");

/**
 * Describes how your app signs users in and out once, and returns the `useAuth()` composable to use anywhere. Put it in
 * `app/composables/useAuth.ts` (auto-imported):
 *
 * ```ts
 * export const useAuth = defineAuth({
 *   mode: "lfetch", // signIn and signOut are endpoints of your own server/doofpi.ts
 *   user: (client) => client.v1.me.getMeSession.read(), // with `userMode` unset, from the page's fetch mode
 *   signIn: (client, credentials: { username: string; password: string }) => client.auth.signIn.write(credentials),
 *   signOut: (client) => client.auth.signOut.write(),
 *   afterSignIn: "/dashboard",
 *   afterSignOut: "/signin",
 * });
 * ```
 *
 * `const { user, signIn, signOut } = useAuth()` then works in any component. It is a thin layer over the calls you
 * give it and the session: it does not choose how users are stored or verified.
 */
export function defineAuth<
  U,
  C = void,
  M extends FetchMode | undefined = undefined,
  MU extends FetchMode | undefined = undefined,
>(config: AuthConfig<U, C, M, MU>): () => Auth<U, C> {
  return function useAuth() {
    const client = useDoofpi({ mode: config.mode }) as DoofpiClient<
      RoutesForMode<M>
    >;
    const userClient = useDoofpi({ mode: config.userMode }) as DoofpiClient<
      RoutesForMode<MU>
    >;
    const user = useState<U | null>(
      config.key ?? AUTH_USER_KEY,
      () => null,
    ) as Ref<U | null>;
    const route = inject(routeLocationKey, null);
    const session = useSession();
    const pending = ref(false);
    const error = shallowRef<DoofpiClientError | null>(null);

    const go = (to: string, external: boolean | undefined) =>
      navigateTo(to, { replace: true, external: external ?? config.external });
    // The session data may have changed; failing to read it must not undo a sign-in or sign-out that worked
    const refreshSession = () => session.refresh().catch(() => {});

    const retryOf = (options: RetryOptions = {}): RetryOptions => ({
      retry: options.retry ?? config.retry,
      retryDelay: options.retryDelay ?? config.retryDelay,
      timeout: options.timeout ?? config.timeout,
    });

    const refresh = async (
      options: SafeDoofpiCallbacks<U> & RetryOptions = {},
    ) => {
      const {
        onSuccess,
        onError,
        errorTitle,
        finally: done,
        ...retry
      } = options;
      const result = await safeDoofpi(() => config.user(userClient), {
        ...retryOf(retry),
        async onSuccess(data) {
          user.value = data as U;
          await onSuccess?.(data as Awaited<U>);
        },
        async onError(failure) {
          user.value = null;
          await handleFailure(failure, { onError, errorTitle });
        },
        finally: done,
      });
      return result as SafeDoofpiResult<U>;
    };

    const run = async (
      call: () => Promise<unknown>,
      {
        redirect,
        external,
        retry,
        retryDelay,
        timeout,
        ...callbacks
      }: AuthCallOptions,
      afterSuccess: () => Promise<void>,
      target: () => string,
    ) => {
      pending.value = true;
      error.value = null;
      try {
        return await safeDoofpi(call, {
          ...retryOf({ retry, retryDelay, timeout }),
          async onSuccess(data) {
            await afterSuccess();
            await refreshSession();
            await callbacks.onSuccess?.(data);
            if (redirect !== false) await go(redirect ?? target(), external);
          },
          async onError(failure) {
            error.value = failure;
            await handleFailure(failure, callbacks);
          },
          finally: callbacks.finally,
        });
      } finally {
        pending.value = false;
      }
    };

    return {
      user,
      pending,
      error,
      refresh,
      signIn: (credentials, options = {}) =>
        run(
          () => config.signIn(client, credentials),
          options,
          async () => {
            // The sign-in worked, so a user that cannot be loaded is not reported
            await refresh({ onError: () => {} });
          },
          () => {
            const wanted = route?.query[REDIRECT_PARAM];
            return isLocalPath(wanted) ? wanted : (config.afterSignIn ?? "/");
          },
        ),
      signOut: (options = {}) =>
        run(
          () => config.signOut(client),
          // As an event handler it is called with the event, which is not options
          Object.getPrototypeOf(options) === Object.prototype
            ? (options as AuthCallOptions)
            : {},
          async () => {
            user.value = null;
          },
          () => config.afterSignOut ?? "/signin",
        ),
    };
  };
}
