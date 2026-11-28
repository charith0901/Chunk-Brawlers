import { defineConfig } from "vitest/config";

// Each workspace package is a Vitest project; `pnpm test` runs them all.
export default defineConfig({
  test: {
    projects: [
      "packages/{shared,world,gameplay,modes,server}",
      "packages/client/{render,input,ui,app}",
      "tests/integration",
    ],
    passWithNoTests: true,
  },
});
