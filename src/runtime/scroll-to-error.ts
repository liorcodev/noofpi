import { nextTick } from "vue";

/**
 * Returns a function that scrolls to the first invalid field once the errors are rendered, for any form:
 * `<NForm @error="scrollToFirstError">`. With `useDoofpiForm`, the `scrollToError` option does it.
 */
export function useScrollToFirstError(): () => Promise<void> {
  return async () => {
    if (typeof document === "undefined") return;
    await nextTick();
    // `<NForm>` has `data-invalid` too, and scrolling to the whole form would miss the field
    document
      .querySelector('[data-invalid]:not(form), [aria-invalid="true"]')
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
}
