<script setup lang="ts">
const config = useEnvConfig();
// Only the server has `apiKey`, so what it saw is passed to the browser, never the key itself
const serverHasKey = useState("server-has-api-key", () =>
  Boolean(config.apiKey),
);
const inBrowser = ref("");
const read = () => {
  inBrowser.value = `greeting = ${config.public.greeting}, apiKey = ${config.apiKey}`;
};
</script>

<template>
  <main class="mx-auto max-w-xl space-y-4 p-8">
    <h1 class="text-2xl font-semibold">useEnvConfig</h1>
    <p>
      <code>public.greeting</code> (replaced by <code>.env</code>):
      <strong>{{ config.public.greeting }}</strong>
    </p>
    <p>
      <code>public.gaId</code> (default of the config):
      <strong>{{ config.public.gaId }}</strong>
    </p>
    <p>
      The server has <code>apiKey</code>:
      <strong>{{ serverHasKey ? "yes" : "no" }}</strong>
    </p>
    <button type="button" class="rounded border px-3 py-1" @click="read">
      read in the browser
    </button>
    <p v-if="inBrowser">{{ inBrowser }}</p>
    <nav class="flex gap-4 underline">
      <NoofpiLink to="/">home</NoofpiLink>
    </nav>
  </main>
</template>
