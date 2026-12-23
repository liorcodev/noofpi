<template>
  <main class="mx-auto max-w-xl space-y-4 p-8">
    <h1 class="text-2xl font-semibold">Request helpers (strict)</h1>
    <p>
      Route rule: <code>block: ["*"]</code> with
      <code>allow: ["user-agent"]</code>.
    </p>
    <RequestInfo />
    <nav class="flex gap-4 underline">
      <a href="/request">normal page (reload)</a>
      <NoofpiLink to="/">home</NoofpiLink>
    </nav>
  </main>
</template>
