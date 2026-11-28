import { describe, expect, it } from "vitest";
import { CHUNK_SIZE } from "@cb/shared";
import { PACKAGE_READY } from "./index.js";

// Phase 0 smoke test: proves the package resolves @cb/shared. Delete once real tests exist.
describe("gameplay placeholder", () => {
  it("resolves shared contracts", () => {
    expect(CHUNK_SIZE).toBe(16);
    expect(PACKAGE_READY).toBe(false);
  });
});
