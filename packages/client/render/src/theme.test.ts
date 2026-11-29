import { BLOCK_DEFS, BLOCK_TYPES, BlockType, parseChunkKey } from "@cb/shared";
import { makeSampleIsland } from "@cb/shared/mocks";
import { createWorld } from "@cb/world";
import { describe, expect, it } from "vitest";
import { meshChunk } from "./mesher.js";
import { BLOCK_LINEAR, ISLAND_THEMES, THEMES, hexToLinear, themeBlockLinear, themeSpec } from "./palette.js";

describe("island themes (R-6)", () => {
  it("has a spec for every IslandJson theme, and unknown themes fall back to grass", () => {
    expect(new Set(Object.keys(THEMES))).toEqual(new Set(ISLAND_THEMES));
    for (const t of ISLAND_THEMES) expect(themeSpec(t).theme).toBe(t);
    expect(themeSpec("moon").theme).toBe("grass");
    expect(themeSpec(undefined).theme).toBe("grass");
  });

  it("grass is today's look: BLOCK_DEFS colours unchanged", () => {
    expect(themeBlockLinear("grass")).toBe(BLOCK_LINEAR);
    for (const t of BLOCK_TYPES) {
      const [r, g, b] = hexToLinear(BLOCK_DEFS[t].color);
      expect(BLOCK_LINEAR[t * 3]).toBeCloseTo(r);
      expect(BLOCK_LINEAR[t * 3 + 1]).toBeCloseTo(g);
      expect(BLOCK_LINEAR[t * 3 + 2]).toBeCloseTo(b);
    }
  });

  it("every other theme recolours dirt and keeps colours in range; BLOCK_LINEAR is never mutated", () => {
    const before = BLOCK_LINEAR.slice();
    for (const t of ISLAND_THEMES) {
      const pal = themeBlockLinear(t);
      expect(pal.length).toBe(BLOCK_LINEAR.length);
      for (const v of pal) expect(v >= 0 && v <= 1).toBe(true);
      if (t !== "grass") expect(pal[BlockType.Dirt * 3]).not.toBeCloseTo(BLOCK_LINEAR[BlockType.Dirt * 3]!, 3);
      expect(themeBlockLinear(t)).toBe(pal); // cached
    }
    expect(BLOCK_LINEAR).toEqual(before);
  });

  it("theme looks: ice is pale blue with icy glass, lava is dark with red-orange underglow", () => {
    const ice = themeBlockLinear("ice");
    const glassB = ice[BlockType.Glass * 3 + 2]!, glassR = ice[BlockType.Glass * 3]!;
    expect(glassB).toBeGreaterThan(glassR);
    expect(THEMES.ice.glassOpacity).toBeGreaterThan(THEMES.grass.glassOpacity);
    const lava = themeBlockLinear("lava");
    const lum = (p: Float32Array, t: BlockType) => p[t * 3]! + p[t * 3 + 1]! + p[t * 3 + 2]!;
    expect(lum(lava, BlockType.Dirt)).toBeLessThan(lum(BLOCK_LINEAR, BlockType.Dirt));
    const g = THEMES.lava.hemiGround;
    expect((g >> 16) & 255).toBeGreaterThan(200); // red-dominant
    expect(g & 255).toBeLessThan(60);
    const candy = themeBlockLinear("candy");
    expect(candy[BlockType.Dirt * 3]!).toBeGreaterThan(candy[BlockType.Dirt * 3 + 1]!); // pink
  });

  it("the mesher uses the palette it is given", () => {
    const island = makeSampleIsland();
    const world = createWorld(island);
    const keys = [...world.chunkKeys()];
    const [cx, cy, cz] = parseChunkKey(keys[0]!);
    const grass = meshChunk(world, cx, cy, cz)!.opaque.colors;
    const lava = meshChunk(world, cx, cy, cz, themeBlockLinear("lava"))!.opaque.colors;
    expect(grass.length).toBe(lava.length);
    expect(Array.from(grass)).not.toEqual(Array.from(lava));
  });
});
