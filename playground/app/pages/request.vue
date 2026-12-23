<template>
  <main class="mx-auto max-w-xl space-y-4 p-8">
    <h1 class="text-2xl font-semibold">Request helpers</h1>
    <p>
      Global rule: <code>cookie</code>, <code>authorization</code> and
      <code>x-internal</code> are hidden.
    </p>
    <RequestInfo />
    <nav class="flex gap-4 underline">
      <a href="/request-strict">strict page (reload)</a>
      <NoofpiLink to="/request-strict">strict page (client)</NoofpiLink>
      <NoofpiLink to="/">home</NoofpiLink>
    </nav>
  </main>
</template>
