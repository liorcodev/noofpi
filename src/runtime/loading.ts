import {
  computed,
  effectScope,
  inject,
  readonly,
  ref,
  nextTick,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from "vue";
import {
  isNavigationFailure,
  NavigationFailureType,
  START_LOCATION,
  type Router,
} from "vue-router";

export interface UseLoadingIndicatorOptions {
  /** Milliseconds the simulated `progress` takes to get close to 90 (default: `2000`) */
  duration?: number;
}

export interface LoadingIndicator {
  /** `true` while a client navigation or the fetches of its page are under way, `false` the moment they are done */
  isLoading: Readonly<Ref<boolean>>;
  /** For a bar of your own: 0 when the work starts, creeps toward 90 while it runs, 100 when it is done (it stays there until the next start) */
  progress: Readonly<Ref<number>>;
  /** Starts the indicator by hand; a client navigation and the fetches of its page do it on their own */
  start(): void;
  /** Ends what `start()` began */
  finish(): void;
}

/** What the app knows about the work in progress; the indicator of the app is driven by it */
export interface LoadingState {
  server: boolean;
  /** A client navigation is under way (guards, middleware and loaders run) */
  navigating: Ref<boolean>;
  /** The navigation is confirmed and its page is mounting: the fetches it starts still belong to it */
  settling: Ref<boolean>;
  fetches: Ref<number>;
  /** Set by `start()` and `finish()` */
  manual: Ref<boolean>;
  busy: ComputedRef<boolean>;
  indicator?: LoadingIndicator;
  /** Counts a fetch that belongs to a navigation; returns the function that ends it, `undefined` for any other fetch */
  track(): (() => void) | undefined;
}

export const LOADING_KEY: InjectionKey<LoadingState> = Symbol("noofpi:loading");

const STEP = 50;
const CEILING = 90;

export function createLoadingState(server: boolean): LoadingState {
  const navigating = ref(false);
  const settling = ref(false);
  const fetches = ref(0);
  const manual = ref(false);
  return {
    server,
    navigating,
    settling,
    fetches,
    manual,
    busy: computed(
      () =>
        navigating.value || settling.value || fetches.value > 0 || manual.value,
    ),
    track() {
      if (!navigating.value && !settling.value) return undefined;
      fetches.value++;
      return () => {
        fetches.value--;
      };
    },
  };
}

/** Marks the client navigations (the first load is not one: the page already comes with its data) */
export function installLoadingHooks(router: Router, state: LoadingState) {
  router.beforeEach((to, from) => {
    if (from !== START_LOCATION && to.fullPath !== from.fullPath)
      state.navigating.value = true;
  });
  router.afterEach((_to, _from, failure) => {
    // A newer navigation took over, the work goes on
    if (isNavigationFailure(failure, NavigationFailureType.cancelled)) return;
    if (!state.navigating.value) return;
    if (failure) {
      state.navigating.value = false;
      return;
    }
    state.settling.value = true;
    state.navigating.value = false;
    // The page's `setup()` runs in the render this resolves after, and the fetches it starts are counted by then
    void nextTick(() => {
      state.settling.value = false;
    });
  });
  router.onError(() => {
    state.navigating.value = false;
  });
}

function createIndicator(
  state: LoadingState,
  options: UseLoadingIndicatorOptions,
): LoadingIndicator {
  const progress = ref(0);
  // Nothing is ever loading while a page renders on the server
  if (state.server)
    return {
      isLoading: readonly(ref(false)),
      progress: readonly(progress),
      start() {},
      finish() {},
    };
  const indicator: LoadingIndicator = {
    isLoading: state.busy,
    progress: readonly(progress),
    start() {
      state.manual.value = true;
    },
    finish() {
      state.manual.value = false;
    },
  };

  const duration = Math.max(options.duration ?? 2000, STEP);
  let timer: ReturnType<typeof setInterval> | undefined;
  // Lives as long as the app, not as long as the component that asked first
  effectScope(true).run(() =>
    watch(
      state.busy,
      (busy) => {
        clearInterval(timer);
        if (!busy) {
          progress.value = 100;
          return;
        }
        progress.value = 0;
        let elapsed = 0;
        timer = setInterval(() => {
          elapsed += STEP;
          progress.value = CEILING * (1 - Math.exp((-3 * elapsed) / duration));
        }, STEP);
      },
      { flush: "sync" },
    ),
  );
  return indicator;
}

/**
 * The work the app does while the visitor waits: a client navigation (its middleware and loader) and the
 * `useAsyncData` / `useDoofpiFetch` fetches its page starts. `isLoading` is `true` while it is under way and `false`
 * the moment it is done: bind it to a bar that animates itself. `progress` is simulated, for a bar of your own. The
 * indicator is shared by the whole app and `options` are read by the first call. The first page load does not count,
 * and neither does a fetch started later (`refresh()`, a button). Call it inside `setup()`.
 *
 * ```vue
 * <script setup lang="ts">
 * const { isLoading } = useLoadingIndicator();
 * </script>
 * <template>
 *   <NLoadingIndicator :loading="isLoading" />
 * </template>
 * ```
 */
export function useLoadingIndicator(
  options: UseLoadingIndicatorOptions = {},
): LoadingIndicator {
  const state = inject(LOADING_KEY, null);
  if (!state)
    throw new Error(
      "[noofpi] useLoadingIndicator() must be called inside setup()",
    );
  return (state.indicator ??= createIndicator(state, options));
}
