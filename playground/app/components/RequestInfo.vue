<script setup lang="ts">
const route = useRoute();

// Read while rendering; `useState` carries the result to the browser
const rendered = useState(`request:${route.path}`, () => ({
  url: useRequestURL().href,
  headers: useRequestHeaders(),
  userAgent: useRequestHeaders("user-agent") ?? null,
  hasCookie: useRequest()?.headers.has("cookie") ?? null,
}));

const browser = ref<object>();
onMounted(() => {
  browser.value = {
    url: useRequestURL().href,
    headers: useRequestHeaders(),
    userAgent: String(useRequestHeaders("user-agent")),
    request: String(useRequest()),
  };
});

const cookie = useCookie("playground");
const addCookie = () => {
  cookie.value = "1";
  location.reload();
};
</script>

<template>
  <section class="space-y-4">
    <h2 class="font-semibold">While rendering (server after a reload)</h2>
    <pre class="overflow-auto rounded bg-gray-100 p-2 text-xs">{{
      rendered
    }}</pre>
    <h2 class="font-semibold">Called in the browser</h2>
    <pre class="overflow-auto rounded bg-gray-100 p-2 text-xs">{{
      browser
    }}</pre>
    <button type="button" class="underline" @click="addCookie">
      set a cookie and reload
    </button>
    <p>
      <code>hasCookie</code> comes from <code>useRequest()</code>; the
      <code>cookie</code> header must never be listed in <code>headers</code>.
    </p>
  </section>
</template>
