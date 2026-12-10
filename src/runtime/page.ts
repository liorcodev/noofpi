import layouts from "virtual:noofpi/layouts";
import { defineComponent, h } from "vue";
import {
  RouterLink,
  RouterView,
  useRouter,
  type RouteLocationRaw,
} from "vue-router";
import { createLayoutComponent } from "./layout-component";
import { externalHref } from "./navigate";

/** Renders the current page inside its layout. Use it in `app/app.vue`; give it a slot to place the page yourself */
export const NoofpiLayout = createLayoutComponent(layouts);

/** Renders the current route's page (like `<RouterView />`), for placing it inside your own markup */
export const NoofpiPage = RouterView;

/**
 * Client-side navigation link (like `<RouterLink>`). With `external` it is a plain `<a href>`: following it loads the
 * page as a whole (a full reload), also for a path of your own site that is not a page of the app
 */
export const NoofpiLink = defineComponent({
  name: "NoofpiLink",
  inheritAttrs: false,
  props: {
    ...(RouterLink as unknown as { props: Record<string, unknown> }).props,
    external: Boolean,
  },
  setup(props, { attrs, slots }) {
    const router = useRouter();
    return () => {
      const { external, ...linkProps } = props;
      if (!external)
        return h(RouterLink, { ...attrs, ...linkProps } as any, slots);
      const href = externalHref(
        (linkProps as unknown as { to: RouteLocationRaw }).to,
        {},
        router,
      );
      return h(
        "a",
        { ...attrs, href, "data-no-prefetch": "" },
        slots.default?.(),
      );
    };
  },
}) as unknown as new () => {
  $props: InstanceType<typeof RouterLink>["$props"] & { external?: boolean };
  $slots: InstanceType<typeof RouterLink>["$slots"];
};
