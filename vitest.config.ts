import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["gpt-live/tests/**/*.test.ts", "local-sts/tests/**/*.test.ts"],
    testTimeout: 10_000,
  },
});
