export type EnvLike = Record<string, unknown> | undefined | null;

/** A Workers binding, else `process.env`; an empty value counts as not set */
export const readEnv = (env: EnvLike, name: string): string | undefined => {
  const fromBinding = env?.[name];
  if (typeof fromBinding === "string" && fromBinding) return fromBinding;
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[name] : undefined;
  return fromProcess || undefined;
};
