import { describe, expect, it } from "vitest";
import { createSSRApp, defineComponent, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { PAYLOAD_KEY } from "../src/runtime/async-data";
import { DOOFPI_KEY } from "../src/runtime/doofpi-client";
import { useDoofpiImage } from "../src/runtime/doofpi-image";

const setup = (exists: () => boolean | undefined) => {
  let image!: ReturnType<typeof useDoofpiImage>;
  const app = createSSRApp(
    defineComponent({
      setup() {
        image = useDoofpiImage("users.avatar", { exists });
        return () => h("i", String(image.src.value));
      },
    }),
  );
  app.provide(DOOFPI_KEY, { root: "/doofpi" } as any);
  app.provide(PAYLOAD_KEY, { server: true, data: {}, errors: {} });
  return { app, image: () => image };
};

describe("useDoofpiImage", () => {
  it("points at the proxied endpoint and busts the cache on refresh", async () => {
    const { app, image } = setup(() => true);
    expect(await renderToString(app)).toBe(
      "<i>/_noofpi/proxy/doofpi.users.avatar</i>",
    );
    image().refresh();
    expect(image().src.value).toBe("/_noofpi/proxy/doofpi.users.avatar?v=1");
  });

  it("has no `src` while the image does not exist", async () => {
    const flag = ref<boolean | undefined>(false);
    const { app, image } = setup(() => flag.value);
    expect(await renderToString(app)).toBe("<i>undefined</i>");
    flag.value = true;
    expect(image().src.value).toBe("/_noofpi/proxy/doofpi.users.avatar");
  });
});
