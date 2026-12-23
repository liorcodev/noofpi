import { toValue, type MaybeRefOrGetter } from "vue";
import type { HeadTag } from "../head";
import { useHead } from "./head";
import { useRequestURL } from "./request";

type MetaValue = string | null | undefined;

export interface SeoMetaInput {
  /** The page title, as in `useHead()` */
  title?: string;
  description?: MetaValue;
  ogTitle?: MetaValue;
  ogDescription?: MetaValue;
  /** A path (`/cover.png`) is turned into a full URL of the site */
  ogImage?: MetaValue;
  ogImageAlt?: MetaValue;
  ogImageWidth?: number | MetaValue;
  ogImageHeight?: number | MetaValue;
  ogUrl?: MetaValue;
  ogType?: "website" | "article" | (string & {}) | null;
  ogSiteName?: MetaValue;
  ogLocale?: MetaValue;
  twitterCard?: "summary" | "summary_large_image" | "app" | "player" | null;
  twitterTitle?: MetaValue;
  twitterDescription?: MetaValue;
  /** A path (`/cover.png`) is turned into a full URL of the site */
  twitterImage?: MetaValue;
  twitterImageAlt?: MetaValue;
  twitterSite?: MetaValue;
  twitterCreator?: MetaValue;
}

const TAGS: Record<
  Exclude<keyof SeoMetaInput, "title">,
  ["name" | "property", string]
> = {
  description: ["name", "description"],
  ogTitle: ["property", "og:title"],
  ogDescription: ["property", "og:description"],
  ogImage: ["property", "og:image"],
  ogImageAlt: ["property", "og:image:alt"],
  ogImageWidth: ["property", "og:image:width"],
  ogImageHeight: ["property", "og:image:height"],
  ogUrl: ["property", "og:url"],
  ogType: ["property", "og:type"],
  ogSiteName: ["property", "og:site_name"],
  ogLocale: ["property", "og:locale"],
  twitterCard: ["name", "twitter:card"],
  twitterTitle: ["name", "twitter:title"],
  twitterDescription: ["name", "twitter:description"],
  twitterImage: ["name", "twitter:image"],
  twitterImageAlt: ["name", "twitter:image:alt"],
  twitterSite: ["name", "twitter:site"],
  twitterCreator: ["name", "twitter:creator"],
};

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * `useHead()` for the description, Open Graph and Twitter tags, as flat names: `useSeoMeta({ ogTitle: "Shoes" })`.
 * Only the tags you give are written. Call it inside `setup()`; pass a getter to react to data.
 */
export function useSeoMeta(input: MaybeRefOrGetter<SeoMetaInput>): void {
  // Read now: the head is resolved after rendering, outside of `setup()`
  const base = useRequestURL();
  useHead(() => {
    const { title, ...values } = toValue(input);
    const meta: HeadTag[] = [];
    for (const [key, value] of Object.entries(values)) {
      const tag = TAGS[key as keyof typeof TAGS];
      if (!tag || value === undefined || value === null || value === "")
        continue;
      const [attribute, name] = tag;
      const isImage = key === "ogImage" || key === "twitterImage";
      meta.push({
        [attribute]: name,
        content:
          isImage && !HAS_SCHEME.test(String(value))
            ? new URL(String(value), base).href
            : value,
      });
    }
    return { title, meta };
  });
}
