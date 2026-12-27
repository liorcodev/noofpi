import type { DoofpiClientError } from "doofpi";
import { reactive, ref, type Ref } from "vue";
import {
  errorsFromFailure,
  validate,
  type FormErrors,
  type FormSchema,
  type ValidationIssue,
} from "../validation";
import {
  handleFailure,
  translateIssues,
  useOptionalI18n,
  useTranslatedSchema,
} from "./doofpi-errors";
import { toClientError } from "./safe-doofpi";
import { useScrollToFirstError } from "./scroll-to-error";

export interface UseDoofpiFormOptions<T, R> {
  initial: T;
  /** Called with the parsed data once it passes the schema, e.g. `(data) => client.users.create.write(data)` */
  onSubmit: (data: T) => Promise<R>;
  /** Runs when `onSubmit` throws. Without it the global error handler runs (see `defineErrorPlugin`) */
  onError?: (error: DoofpiClientError) => unknown;
  /** Title for the global error handler (a message key or plain text). With it, field errors are reported too */
  errorTitle?: string;
  /** After a submit with field errors, scrolls to the first invalid field. Off by default */
  scrollToError?: boolean;
}

export type SubmitResult<R> =
  { ok: true; result: R } | { ok: false; errors: FormErrors };

export interface DoofpiForm<T, R> {
  values: T;
  /** Field errors from the schema or from the server's validation, by path (`errors["user.email"]`) */
  errors: Ref<FormErrors>;
  /** Message of a failure that is not about a field (network, 5xx), `null` otherwise */
  failure: Ref<string | null>;
  submitting: Ref<boolean>;
  /** Validates with the schema, then calls `onSubmit`; server validation errors land in `errors` */
  submit(): Promise<SubmitResult<R>>;
  /** Validates without submitting */
  validate(): boolean;
  reset(): void;
}

/**
 * A form that validates with the same Zod schema as the doofpi endpoint (`model({ input: schema })`), so the browser
 * and the server agree, and maps the issues of a rejected request (400) onto the same `errors`.
 * Put the schema in a file both `server/` and `app/` import.
 */
export function useDoofpiForm<T extends object, R = unknown>(
  schema: FormSchema<T>,
  options: UseDoofpiFormOptions<T, R>,
): DoofpiForm<T, R> {
  const initial = () => structuredClone(options.initial);
  const values = reactive(initial()) as T;
  const errors = ref<FormErrors>({});
  const failure = ref<string | null>(null);
  const submitting = ref(false);
  const i18n = useOptionalI18n();
  const translated = useTranslatedSchema(schema);
  const scrollToFirstError = useScrollToFirstError();

  const check = () => {
    const result = validate(translated, values);
    errors.value = result.ok ? {} : result.errors;
    return result;
  };

  return {
    values,
    errors,
    failure,
    submitting,
    validate: () => check().ok,
    reset() {
      Object.assign(values, initial());
      errors.value = {};
      failure.value = null;
    },
    async submit() {
      if (submitting.value) return { ok: false, errors: errors.value };
      failure.value = null;
      const checked = check();
      if (!checked.ok) {
        if (options.scrollToError) await scrollToFirstError();
        return checked;
      }
      submitting.value = true;
      try {
        return { ok: true, result: await options.onSubmit(checked.data) };
      } catch (thrown) {
        const { status, issues } = (thrown ?? {}) as {
          status?: unknown;
          issues?: unknown;
        };
        const fieldErrors = errorsFromFailure(
          Array.isArray(issues)
            ? {
                status,
                issues: translateIssues(i18n, issues as ValidationIssue[]),
              }
            : thrown,
        );
        if (fieldErrors) {
          errors.value = fieldErrors;
          if (options.scrollToError) await scrollToFirstError();
        } else
          failure.value =
            thrown instanceof Error ? thrown.message : String(thrown);
        // Field errors already show under their fields, so they are reported only when asked to
        if (!fieldErrors || options.errorTitle || options.onError)
          await handleFailure(toClientError(thrown), options);
        return { ok: false, errors: errors.value };
      } finally {
        submitting.value = false;
      }
    },
  };
}
