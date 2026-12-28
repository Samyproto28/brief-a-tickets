import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts", "test/http/**/*.spec.ts", "test/tooling/**/*.spec.ts"],
  },
});
