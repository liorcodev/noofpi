<script setup lang="ts">
const name = ref("Red shoes");

useSeoMeta(() => ({
  title: name.value,
  description: "A pair of shoes",
  ogTitle: name.value,
  ogImage: "/shoes.png",
  ogType: "website",
  twitterCard: "summary_large_image",
}));

const tags = ref<string[]>([]);
const readTags = () => {
  tags.value = [
    ...document.head.querySelectorAll("meta[data-noofpi-head]"),
  ].map((tag) => tag.outerHTML.replace(' data-noofpi-head=""', ""));
};
onMounted(readTags);
watch(name, () => nextTick(readTags));
</script>

<template>
  <main class="mx-auto max-w-xl space-y-4 p-8">
    <h1 class="text-2xl font-semibold">useSeoMeta</h1>
    <label class="block">
      Name
      <input v-model="name" class="rounded border px-2 py-1" />
    </label>
    <h2 class="font-semibold">Meta tags in the document</h2>
    <pre class="overflow-auto rounded bg-gray-100 p-2 text-xs">{{
      tags.join("\n")
    }}</pre>
    <NoofpiLink to="/" class="underline">home</NoofpiLink>
  </main>
</template>
