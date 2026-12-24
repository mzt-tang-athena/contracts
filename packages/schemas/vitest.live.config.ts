import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/live/**/*.live.test.ts"],
    globalSetup: ["test/live/global-setup.ts"],
    testTimeout: 60_000,
  },
});
