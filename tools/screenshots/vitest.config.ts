import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { name: "screenshots", include: ["src/**/*.test.ts"] },
});
