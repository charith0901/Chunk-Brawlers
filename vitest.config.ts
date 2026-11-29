import { defineConfig } from "vitest/config";

// One Vitest project per workspace package (project name = package name, e.g. --project @cb/world).
// `extends: true` makes every project inherit the shared options below; plain glob projects don't.
const packages: Array<[name: string, root: string]> = [
  ["@cb/shared", "packages/shared"],
  ["@cb/world", "packages/world"],
  ["@cb/gameplay", "packages/gameplay"],
  ["@cb/modes", "packages/modes"],
  ["@cb/server", "packages/server"],
  ["@cb/render", "packages/client/render"],
  ["@cb/input", "packages/client/input"],
  ["@cb/ui", "packages/client/ui"],
  ["@cb/client-app", "packages/client/app"],
  ["@cb/integration-tests", "tests/integration"],
];

export default defineConfig({
  test: {
    passWithNoTests: true,
    // Physics- and soak-style tests can exceed the 5 s default on a busy machine
    // (seen 2026-11-29: gameplay determinism, 600 steps, while the QA soak ran).
    testTimeout: 20_000,
    projects: packages.map(([name, root]) => ({ extends: true, test: { name, root } })),
  },
});
