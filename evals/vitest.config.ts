import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./test/helpers/block-outbound-network.mjs"],
    include: [
      "src/**/*.spec.ts",
      "test/unit/**/*.spec.ts",
      "test/integration/**/*.spec.ts",
      "test/tooling/**/*.spec.ts",
    ],
  },
});
