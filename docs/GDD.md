# Chunk Brawlers: Game Design Document

> **Every punch breaks the world. The last one standing on solid ground wins.**

## MVP scope (build this first)

| In the MVP | Later |
|---|---|
| 1 island (`sample`, then one hand-made grass island) | More themed islands |
| Blocks: Dirt, Stone, Glass (+ TNT and Bedrock in the data, used sparingly) | Full TNT play, placing blocks |
| Move, jump + double-jump, punch, grab & throw | Ground pound, dive (contracts already support them) |
| 1 minigame: **Last Block Standing** | Every other minigame |
| Up to **8 players** joining from a shared link | 16 players |
| Desktop (keyboard + mouse) | Mobile touch controls, auto-aim tuning |
| Procedural voxel characters | Skins, cosmetics, progression |

**Success test:** 8 friends in one room, laughing, for 5 rounds, with zero desyncs (measured by QA bots).

---

## Pitch

Up to 16 blocky brawlers drop onto a floating voxel island in the sky. Each round is a different minigame, but the rule never changes: the ground is made of chunks, and chunks break. You win by being clever, chaotic, and still standing when the dust settles.

## Setting and tone

A sky archipelago of small floating islands, each with a theme: grassland, ice, candy, lava, junkyard. Below them is a bottomless cloud sea, where fallen players drop with a funny scream and a puff of feathers. The tone is bright and silly with no gore. A knocked-out player becomes a little ghost cube.

## Moveset

The controls are kept small so they work on both phone and keyboard.

| Action | What it does | Destruction effect |
|---|---|---|
| Move / Jump | Platforming with a short double-jump | None |
| Punch | Short-range shove that builds knockback | Cracks the block you hit |
| Grab & Throw | Pick up a player or a loose block and throw it | Thrown blocks smash what they land on |
| Ground Pound | Slam down from the air (punch while airborne) | Breaks a small crater under you, which is risky |
| Dive | Fast lunge for escaping or tackling | None |

**Knockback** works like an accumulated damage %. Every hit you take raises your `knockback`, and the higher it is, the farther the next hit sends you. It resets every round.

## Cracking (the core mechanic)

Blocks don't vanish on the first hit. They go **Solid → Cracked → Crumbling → gone**. Crumbling lasts `CRUMBLE_MS` (400 ms) and is still solid, which gives players a moment to react. It creates visible tension and allows traps: crack the bridge behind you and watch someone chase you onto it.

| Block | Hits | Notes |
|---|---|---|
| Glass / ice | 1 | Slippery |
| Dirt / grass | 2 | Standard |
| Stone | 3 | Tough |
| TNT | 1 | Explodes (radius 2) when it breaks and chains into other TNT |
| Bedrock | never | Safe zones, used rarely |

## Minigames

All of them run on the same destruction system. Each is one `GameMode` in `packages/modes/`.

1. **Last Block Standing** (MVP): free-for-all. The island also shrinks inward from the edges on a timer, so nobody can hide forever.
2. **Dig Down**: be the first to tunnel through the island and fall out the bottom into a goal portal. Others can grab you and pull you back up.
3. **Meteor Shower**: voxel meteors carve random holes. Punch others into the shadows where meteors are about to land.
4. **King of the Crumbling Hill**: stand on the golden peak to earn points while everyone tears the hill apart beneath you.
5. **Bridge Rush** (teams): race across a long bridge to grab a flag. You can destroy the bridge behind you, but your team still has to get back.
6. **Hot Potato TNT**: one player holds a lit TNT block and must throw it to someone else before it explodes. It leaves a big crater either way.
7. **Builder Panic**: players get a limited stack of blocks to place while a lava tide rises. Build up fast, or knock other players' towers down. (This introduces block placing, which could become a power-up in other modes.)

## Session flow

1. **Lobby island:** players spawn on a hub and can brawl freely while waiting.
2. **Vote:** 3 random minigames are shown and players vote (`MATCH.voteDurationMs`).
3. **Round (2–4 min):** points are awarded by placement (`MATCH.placementPoints`).
4. **Results:** a short replay of the funniest knockout, then the scoreboard.
5. **Best of 5:** the overall winner gets a crown and a podium moment.

Players join from a **shared link** (`/?room=ABCD`), so a whole group can be in within seconds.

## Progression (cosmetic only, later)

Skins (voxel heads, hats, costumes such as knight, astronaut or toast), knockout effects (confetti, rubber chicken squeak, rainbow trail), emotes, and daily challenges ("Knock out 3 players with a thrown block"). Monetization, if any: a cosmetic shop or a season pass.

## Mobile controls (later)

Virtual joystick on the left. On the right: Jump (large), Punch, Grab. Ground pound = jump + punch in the air. Mild auto-aim (`COMBAT.autoAimCone`) and a camera that follows the player automatically.

## Tech direction (locked for the MVP)

- **Rendering:** three.js, one mesh per 16³ chunk. Only dirty chunks are rebuilt.
- **Physics:** Rapier (`@dimforge/rapier3d-compat`, WASM), run on the server and for client-side prediction of the local player.
- **Networking:** an authoritative Colyseus server (`@colyseus/core` + `@colyseus/ws-transport`). The server sends small `blockDelta` events, never the whole world.
- **Hosting:** one small server room per match.

**Hard problems to prototype early:** keeping destruction in sync across many players, and making knockback feel fair at high ping.
