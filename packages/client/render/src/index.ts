/**
 * @cb/render: three.js rendering for Chunk Brawlers (R-1…R-8).
 * OWNER: Rendering agent. See docs/briefs/render.md.
 */
export { createRenderer, type GameRenderer, type RendererOptions, type RenderStats } from "./scene/renderer.js";
export { runRenderDemo, type RenderDemo } from "./demo.js";
// Pure building blocks (no WebGL), exported for tests/tools.
export { meshChunk, type ChunkMeshData, type ChunkSource, type MeshArrays } from "./mesher.js";
export { WorldChangeTracker, type BlockChange, type CrumblingBlock } from "./tracker.js";
export { PlayerInterpolator, type InterpolatedPlayer } from "./interp.js";
export { followOffset, DEFAULT_FOLLOW, type FollowCameraOptions } from "./camera.js";
export { skinColors, themeSpec, themeBlockLinear, THEMES, ISLAND_THEMES, type IslandTheme, type ThemeSpec } from "./palette.js";
export { arcPosition, projectileExpired, warningProgress, meteorPosition, zoneColor } from "./modefx.js";
export { playerTeamColor, teamColor, flagOnCarrier, holdsTnt, detectPlacements, isPlacement, popScale } from "./teamfx.js";
