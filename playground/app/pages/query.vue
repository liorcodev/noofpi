<script setup lang="ts">
import { enumCodec } from "noofpi/runtime";

const PER_PAGE = 5;
const products = Array.from({ length: 42 }, (_, index) => ({
  id: index + 1,
  name: `${["Apple", "Banana", "Cherry"][index % 3]} ${index + 1}`,
  price: ((index * 37) % 90) + 10,
  tag: index % 2 ? "new" : "sale",
}));

const page = useRouteQuery("page", { default: 1 });
const q = useRouteQuery("q", { default: "" });
const sort = useRouteQuery("sort", {
  codec: enumCodec(["id", "price"]),
  default: "id",
});
const tags = useRouteQuery("tag", { default: [] as string[] });
const details = useRouteQuery("details", { default: false, history: "push" });

const found = computed(() =>
  products
    .filter(
      (product) =>
        product.name.toLowerCase().includes(q.value.toLowerCase()) &&
        (!tags.value.length || tags.value.includes(product.tag)),
    )
    .sort((a, b) => a[sort.value] - b[sort.value]),
);
const pages = computed(() =>
  Math.max(Math.ceil(found.value.length / PER_PAGE), 1),
);
const shown = computed(() =>
  found.value.slice((page.value - 1) * PER_PAGE, page.value * PER_PAGE),
);

// Two changes at once, one navigation
const search = (event: Event) => {
  q.value = (event.target as HTMLInputElement).value;
  page.value = 1;
};

const route = useRoute();
</script>

<template>
  <main class="mx-auto max-w-xl space-y-4 p-8">
    <h1 class="text-2xl font-semibold">useRouteQuery</h1>
    <code class="block rounded bg-gray-100 p-2">{{ route.fullPath }}</code>

    <div class="flex flex-wrap items-center gap-3">
      <input
        :value="q"
        class="rounded border px-2 py-1"
        placeholder="Search"
        @input="search"
      />
      <select
        v-model="sort"
        class="rounded border px-2 py-1"
        @change="page = 1"
      >
        <option value="id">by id</option>
        <option value="price">by price</option>
      </select>
      <label>
        <input v-model="tags" type="checkbox" value="new" @change="page = 1" />
        new
      </label>
      <label>
        <input v-model="tags" type="checkbox" value="sale" @change="page = 1" />
        sale
      </label>
      <label>
        <input v-model="details" type="checkbox" /> details (adds to history)
      </label>
    </div>

    <ul>
      <li v-for="product in shown" :key="product.id">
        {{ product.name }}
        <span v-if="details">- ${{ product.price }}, {{ product.tag }}</span>
      </li>
    </ul>

    <div class="flex items-center gap-3">
      <button type="button" :disabled="page <= 1" @click="page--">prev</button>
      <span>page {{ page }} of {{ pages }}</span>
      <button type="button" :disabled="page >= pages" @click="page++">
        next
      </button>
    </div>

    <nav class="flex gap-4 underline">
      <NoofpiLink to="/query?page=3&sort=price">link to page 3</NoofpiLink>
      <NoofpiLink to="/query">reset</NoofpiLink>
      <NoofpiLink to="/">home</NoofpiLink>
    </nav>
  </main>
</template>
