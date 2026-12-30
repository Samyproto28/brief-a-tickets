import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./test/helpers/block-outbound-network.mjs"],
    include: [
      "src/**/*.spec.ts",
      "test/http/**/*.spec.ts",
      "test/tooling/**/*.spec.ts",
      "test/unit/**/*.spec.ts",
    ],
  },
});
