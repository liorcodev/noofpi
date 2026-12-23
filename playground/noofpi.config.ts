import { defineNoofpiConfig } from "noofpi";

export default defineNoofpiConfig({
  tailwind: true,
  envConfig: {
    apiKey: "",
    public: { greeting: "from noofpi.config.ts", gaId: "default-ga-id" },
  },
  security: {
    requestHeaders: { block: ["x-internal"] },
  },
  routeRules: {
    "/request-strict": {
      security: { requestHeaders: { block: ["*"], allow: ["user-agent"] } },
    },
  },
});
