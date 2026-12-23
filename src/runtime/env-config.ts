import { hasInjectionContext, inject, type InjectionKey } from "vue";
import type { Register } from "../register";
import type { EnvConfigValues } from "../env-config";

export const ENV_CONFIG_KEY: InjectionKey<EnvConfigValues> =
  Symbol("noofpi:env-config");

/** The `envConfig` registered through {@link Register} (generated from `noofpi.config.ts`) */
export type RegisteredEnvConfig = Register extends {
  envConfig: infer C;
}
  ? C
  : EnvConfigValues;

let browserConfig: EnvConfigValues | undefined;

export function setBrowserEnvConfig(config: EnvConfigValues): void {
  browserConfig = config;
}

/**
 * The `envConfig` of `noofpi.config.ts` with the values the environment variables have now. `public` is the same
 * on the server and in the browser; the other keys are `undefined` in the browser, so do not render them or put them
 * in `useState` or `useAsyncData`, which reach the browser.
 */
export function useEnvConfig(): RegisteredEnvConfig {
  const config =
    (hasInjectionContext() ? inject(ENV_CONFIG_KEY, undefined) : undefined) ??
    (typeof window !== "undefined" ? browserConfig : undefined);
  if (!config)
    throw new Error(
      "[noofpi] useEnvConfig() must be called inside setup() or app.runWithContext()",
    );
  return config as RegisteredEnvConfig;
}
