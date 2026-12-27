import { hasInjectionContext, inject } from "vue";
import { errorKey } from "../classify-error";
import type { FormSchema, ValidationIssue } from "../validation";
import { I18N_KEY, type I18n } from "./i18n";
import { defineNoofpiPlugin, type NoofpiPlugin } from "./plugins";

/** What the error handler gets: a `DoofpiClientError`, or the `error` of `useAsyncData` / a loader */
export interface ReportedError {
  message: string;
  status?: number;
  details?: unknown;
}

export type DoofpiErrorHandler = (
  error: ReportedError,
  errorTitle?: string,
) => unknown;

export interface ErrorText {
  /** The call's `errorTitle` (translated when it is a message key), else the error message */
  title: string;
  /** The error message, only when the call has an `errorTitle` */
  description?: string;
}

let handler: DoofpiErrorHandler | undefined;

/**
 * Sets the one handler of failed calls that have no `onError` of their own (`safeDoofpi`, `useDoofpiAction`,
 * `useDoofpiForm`, `defineAuth`, `useAsyncData` and loaders). It only runs in the browser. Returns a function that
 * removes it. {@link defineErrorPlugin} is the usual way to set it.
 */
export function onDoofpiError(next: DoofpiErrorHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = undefined;
  };
}

/** The caller's `onError`, else the global handler */
export async function handleFailure<E extends ReportedError>(
  error: E,
  callbacks: {
    onError?: (error: E) => unknown;
    errorTitle?: string;
  } = {},
): Promise<void> {
  if (callbacks.onError) await callbacks.onError(error);
  else if (typeof window !== "undefined")
    await handler?.(error, callbacks.errorTitle);
}

export function useOptionalI18n(): I18n | null {
  return hasInjectionContext() ? inject(I18N_KEY, null) : null;
}

/** The translation of `key`, `undefined` when no locale has it */
function find(i18n: I18n, key: string, params?: object): string | undefined {
  const t = i18n.t as (key: string, params?: object) => string;
  const text = t(key, params);
  return text === key ? undefined : text;
}

/**
 * Translates validation issues by field and rule: `validation.<path>.<rule>`, else `validation.<rule>`, else the
 * message stays. The rule is `params.rule`, else the issue's `code`; the issue fills the `{minimum}`, `{maximum}`, ...
 * placeholders.
 */
export function translateIssues<I extends ValidationIssue>(
  i18n: I18n | null,
  issues: readonly I[],
): readonly I[] {
  if (!i18n) return issues;
  return issues.map((issue) => {
    const { code, params } = issue as {
      code?: unknown;
      params?: { rule?: unknown };
    };
    const rule = params?.rule ?? code;
    if (typeof rule !== "string") return issue;
    const field = issue.path.map(String).join(".");
    const text =
      (field ? find(i18n, `validation.${field}.${rule}`, issue) : undefined) ??
      find(i18n, `validation.${rule}`, issue);
    return text === undefined ? issue : { ...issue, message: text };
  });
}

/**
 * The same schema with translated messages, for `<NForm :schema>` and `<NAuthForm :schema>` (`useDoofpiForm` does it
 * itself). Without `i18n` it returns the schema as it is. Call it inside `setup()`.
 */
export function useTranslatedSchema<T>(schema: FormSchema<T>): FormSchema<T> {
  const i18n = useOptionalI18n();
  if (!i18n) return schema;
  return {
    safeParse(value) {
      const result = schema.safeParse(value);
      return result.success
        ? result
        : {
            success: false,
            error: { issues: translateIssues(i18n, result.error.issues) },
          };
    },
  };
}

/**
 * Returns the text to show for an error. With `i18n`: the message of `details.key` (sent by the API), else
 * `errors.status.<status>`, else `errors.generic`, else `error.message`. Without `i18n`: `error.message`.
 * Call it inside `setup()` (or `app.runWithContext`).
 */
export function useErrorMessage(): (error: ReportedError) => string {
  const i18n = useOptionalI18n();
  return (error) => {
    if (!i18n) return error.message;
    const key = errorKey(error);
    return (
      (key ? find(i18n, key) : undefined) ??
      find(i18n, `errors.status.${error.status}`) ??
      find(i18n, "errors.generic") ??
      error.message
    );
  };
}

// A function declaration: `app/plugins/*.ts` call it while this module may still be evaluating
/**
 * A plugin that shows every failed call without an `onError` of its own, with your function:
 * `export default defineErrorPlugin(({ title, description }) => toast.error(title, description))`
 */
export function defineErrorPlugin(
  show: (text: ErrorText, error: ReportedError) => unknown,
): NoofpiPlugin {
  return defineNoofpiPlugin(({ app, server }) => {
    if (server) return;
    app.runWithContext(() => {
      const i18n = useOptionalI18n();
      const errorMessage = useErrorMessage();
      onDoofpiError((error, errorTitle) => {
        const message = errorMessage(error);
        return show(
          errorTitle
            ? {
                title: (i18n && find(i18n, errorTitle)) ?? errorTitle,
                description: message,
              }
            : { title: message },
          error,
        );
      });
    });
  });
}
