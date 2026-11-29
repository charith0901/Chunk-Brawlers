/**
 * The gameplay simulation (G-1…G-4), shared by the authoritative server and client prediction.
 *
 * Determinism: fixed TICK_MS steps, no Math.random, no wall clock, players iterated in id order,
 * projectiles in spawn order. Rapier holds only the terrain (a pure function of the IWorld); players
 * are not Rapier bodies. Movement is a kinematic move-and-slide: the player's box is shape-cast
 * against the terrain one axis at a time (Y, X, Z), keeping a small skin gap. Rapier's
 * KinematicCharacterController was evaluated and rejected: on block terrain it caught on seams
 * between chunk colliders (dead stops on flat ground) and sank into Voxels shapes.
 *
 * Step order: terrain sync → timers → actions (place/jump/dive/punch/grab/throw, mash-to-escape) →
 * separation → movement → carried players follow → thrown blocks → falls → anim.
 * The world itself is ticked by the owner (server: world.tick after sim.step).
 */
import {
  BLOCK_DEFS,
  BlockType,
  COMBAT,
  CrackStage,
  FALL_Y,
  PHYSICS,
  TICK_MS,
  emptyInput,
  isBreakable,
  type ExplosionEvent,
  type HitCause,
  type IWorld,
  type InputFrame,
  type PlayerState,
  type Vec3,
} from "@cb/shared";
import { RAPIER, isPhysicsReady } from "./physics.js";
import { TerrainColliders } from "./terrain.js";
import {
  TUNING,
  type AddPlayerOptions,
  type GrabTarget,
  type KnockoutCause,
  type PlayerMeta,
  type PlayerSnapshot,
  type Projectile,
  type ReleaseReason,
  type SimEvent,
  type SimEvents,
  type SimOptions,
} from "./types.js";

type PhysicsWorld = InstanceType<typeof RAPIER.World>;

const HALF_HEIGHT = PHYSICS.playerHeight / 2;
/** Gap kept between the player box and terrain, so coplanar seams never register as hits. */
const SKIN = TUNING.skin;
/**
 * Spawns/teleports are lifted this far so a body placed exactly on a block top (island spawn points
 * are surface-flush) starts with a gap and settles at SKIN. Flush with zero gap, the per-axis
 * horizontal casts snag on the next block's top edge and the player can't walk (found in N-4).
 */
const SPAWN_LIFT = 0.05;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const COS_AIM = Math.cos(COMBAT.autoAimCone);
const PUNCH_TILT = (35 * Math.PI) / 180;

interface Rec {
  readonly id: string;
  readonly state: PlayerState;
  meta: PlayerMeta;
  input: InputFrame;
  pushX: number;
  pushZ: number;
}

interface ProjRec {
  id: number;
  blockType: BlockType;
  throwerId: string;
  pos: Vec3;
  vel: Vec3;
  ageMs: number;
}

function newMeta(): PlayerMeta {
  return {
    jumps: 0,
    airMs: 0,
    punchCdMs: 0,
    diveCdMs: 0,
    diveMs: 0,
    stunMs: 0,
    actionMs: 0,
    action: "idle",
    pounding: false,
    escapePresses: 0,
    heldMs: 0,
    lastHitBy: null,
    lastHitCause: "fall",
    lastHitAtMs: -Infinity,
    fallen: false,
    prevJump: false,
    prevPunch: false,
    prevGrab: false,
    prevDive: false,
    prevPlace: false,
    inventory: 0,
    inventoryType: BlockType.Dirt,
    placeCdMs: 0,
  };
}

function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const t = Math.PI * 2;
  let r = ((a % t) + t) % t;
  if (r > Math.PI) r -= t;
  return r;
}

const fin = (n: number): number => (Number.isFinite(n) ? n : 0);

function cloneInput(f: InputFrame): InputFrame {
  let x = fin(f.move[0]);
  let z = fin(f.move[1]);
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  const out: InputFrame = { seq: f.seq, move: [x, z], yaw: fin(f.yaw), jump: !!f.jump, punch: !!f.punch, grab: !!f.grab, dive: !!f.dive };
  if (f.place) out.place = true;
  return out;
}

export function clonePlayerState(s: PlayerState): PlayerState {
  const out: PlayerState = {
    id: s.id,
    name: s.name,
    pos: [s.pos[0], s.pos[1], s.pos[2]],
    vel: [s.vel[0], s.vel[1], s.vel[2]],
    yaw: s.yaw,
    status: s.status,
    knockback: s.knockback,
    holding: { ...s.holding },
    anim: s.anim,
    grounded: s.grounded,
    skin: s.skin,
  };
  if (s.heldBy !== undefined) out.heldBy = s.heldBy;
  return out;
}

/** Copy `src` into the live object `dst` (keeps dst's identity). */
function assignState(dst: PlayerState, src: PlayerState): void {
  dst.name = src.name;
  dst.pos[0] = src.pos[0];
  dst.pos[1] = src.pos[1];
  dst.pos[2] = src.pos[2];
  dst.vel[0] = src.vel[0];
  dst.vel[1] = src.vel[1];
  dst.vel[2] = src.vel[2];
  dst.yaw = src.yaw;
  dst.status = src.status;
  dst.knockback = src.knockback;
  dst.holding = { ...src.holding };
  if (src.heldBy !== undefined) dst.heldBy = src.heldBy;
  else delete dst.heldBy;
  dst.anim = src.anim;
  dst.grounded = src.grounded;
  dst.skin = src.skin;
}

export class Sim {
  readonly world: IWorld;
  readonly authoritative: boolean;

  private readonly physics: PhysicsWorld;
  private readonly terrain: TerrainColliders;
  private readonly box: InstanceType<typeof RAPIER.Cuboid>;
  private readonly recs = new Map<string, Rec>();
  private order: Rec[] = [];
  private projs: ProjRec[] = [];
  /** Block types that are caught by the player they hit (setCatchable). */
  private catchable = new Set<BlockType>();
  private nextProjId = 1;
  private timeMs = 0;
  private tickNum = 0;
  private events: SimEvent[] = [];
  private readonly v = { x: 0, y: 0, z: 0 };
  private readonly dir = { x: 0, y: 0, z: 0 };

  constructor(world: IWorld, opts: SimOptions = {}) {
    if (!isPhysicsReady()) throw new Error("@cb/gameplay: await initPhysics() before createSim()");
    this.world = world;
    this.authoritative = opts.authoritative ?? true;
    this.physics = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.terrain = new TerrainColliders(this.physics, world);
    // Player body: an axis-aligned box (playerRadius half-width, playerHeight tall), only ever shape-cast.
    // Players are not Rapier colliders, so the physics world holds terrain only.
    this.box = new RAPIER.Cuboid(PHYSICS.playerRadius, HALF_HEIGHT, PHYSICS.playerRadius);
  }

  // ───────── queries ─────────

  /** Sim time in ms (sum of step dt). */
  get time(): number {
    return this.timeMs;
  }

  get tick(): number {
    return this.tickNum;
  }

  /** Terrain stats, for tests and profiling. */
  get terrainStats(): { chunks: number; rebuilds: number; dirty: number } {
    return { chunks: this.terrain.chunkCount, rebuilds: this.terrain.rebuilds, dirty: this.terrain.dirtyCount };
  }

  hasPlayer(id: string): boolean {
    return this.recs.has(id);
  }

  /**
   * The LIVE state object (same object every call; the sim mutates it in place).
   * Treat it as read-only and change it through setState/teleport. Throws for unknown ids.
   */
  getState(id: string): PlayerState {
    return this.rec(id).state;
  }

  /** Live states sorted by id (the sim's iteration order). */
  players(): PlayerState[] {
    return this.order.map((r) => r.state);
  }

  /** Thrown blocks in flight (copies). */
  projectiles(): Projectile[] {
    return this.projs.map((p) => ({ id: p.id, blockType: p.blockType, throwerId: p.throwerId, pos: [...p.pos], vel: [...p.vel], ageMs: p.ageMs }));
  }

  /** Exact deep copy of a player's full state (public + hidden + current input), for rollback. */
  getSnapshot(id: string): PlayerSnapshot {
    const r = this.rec(id);
    return { state: clonePlayerState(r.state), meta: { ...r.meta }, input: cloneInput(r.input) };
  }

  /** Restore a snapshot taken with getSnapshot (exact). */
  restoreSnapshot(id: string, snap: PlayerSnapshot): void {
    const r = this.rec(id);
    assignState(r.state, snap.state);
    r.meta = { ...snap.meta };
    r.input = cloneInput(snap.input);
  }

  // ───────── players ─────────

  addPlayer(id: string, spawn: Vec3, opts: AddPlayerOptions = {}): PlayerState {
    if (this.recs.has(id)) throw new Error(`player ${id} already in sim`);
    const state: PlayerState = {
      id,
      name: opts.name ?? id,
      pos: [spawn[0], spawn[1] + SPAWN_LIFT, spawn[2]],
      vel: [0, 0, 0],
      yaw: 0,
      status: "alive",
      knockback: 0,
      holding: { kind: "none" },
      anim: "idle",
      grounded: false,
      skin: opts.skin ?? id,
    };
    const r: Rec = { id, state, meta: newMeta(), input: emptyInput(), pushX: 0, pushZ: 0 };
    this.recs.set(id, r);
    this.order.push(r);
    this.order.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return state;
  }

  removePlayer(id: string): void {
    const r = this.recs.get(id);
    if (!r) return;
    this.dropHeld(r, "removed");
    if (r.state.heldBy) this.releaseFrom(r, "removed");
    this.recs.delete(id);
    this.order = this.order.filter((o) => o !== r);
  }

  /** Set the input used from the next step on. It stays in effect until replaced (buttons are edge-detected). */
  applyInput(id: string, frame: InputFrame): void {
    this.rec(id).input = cloneInput(frame);
  }

  /**
   * Overwrite a player's public state (reconciliation, mode resets). Hidden state is kept, except
   * what can be derived: grounded resets jumps; anim "doubleJump"/"pound" restore those flags.
   */
  setState(id: string, s: PlayerState): void {
    const r = this.rec(id);
    assignState(r.state, s);
    const m = r.meta;
    if (s.grounded) {
      m.jumps = 0;
      m.airMs = 0;
    } else if (s.anim === "doubleJump") m.jumps = 2;
    m.pounding = s.anim === "pound" && !s.grounded;
    if (!s.heldBy) {
      m.escapePresses = 0;
      m.heldMs = 0;
    }
  }

  /** Move a player (respawn / mode reset): clears velocity, carry links, stun and fall state. */
  teleport(id: string, pos: Vec3): void {
    const r = this.rec(id);
    if (r.state.heldBy) this.releaseFrom(r, "reset");
    this.dropHeld(r, "reset");
    const s = r.state;
    s.pos[0] = pos[0];
    s.pos[1] = pos[1] + SPAWN_LIFT;
    s.pos[2] = pos[2];
    s.vel[0] = s.vel[1] = s.vel[2] = 0;
    s.grounded = false;
    const m = r.meta;
    m.stunMs = m.diveMs = m.actionMs = 0;
    m.pounding = false;
    m.fallen = false;
    m.lastHitBy = null;
    m.lastHitCause = "fall";
  }

  /** Reset a player's knockback % (e.g. at round start). */
  resetKnockback(id: string): void {
    this.rec(id).state.knockback = 0;
  }

  // ───────── mode powers (G-5, G-6) ─────────

  /**
   * Put a block in a player's hands (Hot Potato's lit TNT). Whatever they held before is let go
   * first: a carried player is released, a held block drops (authoritative: as a projectile).
   */
  giveBlock(id: string, blockType: BlockType): void {
    const r = this.rec(id);
    this.dropHeld(r, "replaced");
    r.state.holding = { kind: "block", blockType };
  }

  /** Empty a player's hands: a carried player is released, a held block is deleted (not dropped). */
  clearHolding(id: string): void {
    const r = this.rec(id);
    if (r.state.holding.kind === "block") r.state.holding = { kind: "none" };
    else this.dropHeld(r, "cleared");
  }

  /**
   * Thrown blocks of these types are caught by the player they hit: no damage, no knockback, the
   * catcher now holds it and a `caught` event is emitted. Replaces the previous set ([] = none).
   */
  setCatchable(blockTypes: readonly BlockType[]): void {
    this.catchable = new Set(blockTypes);
  }

  /** Placeable blocks a player has (G-6). Negative/non-finite counts become 0. Part of the snapshot. */
  setInventory(id: string, count: number, blockType: BlockType = BlockType.Dirt): void {
    const m = this.rec(id).meta;
    m.inventory = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    m.inventoryType = blockType;
  }

  /** Placeable blocks left, as spent by this sim. */
  getInventory(id: string): number {
    return this.rec(id).meta.inventory;
  }

  /** Block type a player places from their inventory. */
  getInventoryType(id: string): BlockType {
    return this.rec(id).meta.inventoryType;
  }

  /** Rebuild all terrain colliders. Call after world.loadIsland (it emits no deltas). */
  rebuildTerrain(): void {
    this.terrain.rebuildAll();
    this.projs = [];
  }

  /**
   * Knock back players caught in an explosion (from world.drainExplosions()). Authoritative only.
   * Returns the blastHit events (they are not part of step()'s result).
   */
  applyExplosion(ex: ExplosionEvent): SimEvent[] {
    const byId = ex.cause.kind === "explosion" ? ex.cause.sourcePlayerId : "playerId" in ex.cause ? ex.cause.playerId : undefined;
    return this.blast(ex.pos, ex.radius, { byId });
  }

  /**
   * Knock back players near `pos` like an explosion, without touching blocks (ModeContext.blast).
   * `power` multiplies the knockback force (default 1 = a TNT explosion). `byId` credits falls.
   * Authoritative only. Returns the blastHit events (they are not part of step()'s result).
   */
  blast(pos: Vec3, radius: number, opts: { power?: number; byId?: string | undefined } = {}): SimEvent[] {
    const out: SimEvent[] = [];
    if (!this.authoritative) return out;
    const byId = opts.byId;
    const power = opts.power ?? 1;
    const reach = radius + 1.5;
    for (const r of this.order) {
      if (!this.targetable(r)) continue;
      const s = r.state;
      const dx = s.pos[0] - pos[0];
      const dy = s.pos[1] + HALF_HEIGHT - pos[1];
      const dz = s.pos[2] - pos[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > reach) continue;
      const h = Math.hypot(dx, dz);
      const dirX = h > 1e-6 ? dx / h : 0;
      const dirZ = h > 1e-6 ? dz / h : 0;
      const falloff = 1 - d / reach;
      const force = (TUNING.explosionBase + s.knockback * COMBAT.knockbackScaling) * (0.5 + 0.5 * falloff) * power;
      this.knock(r, dirX, dirZ, force, TUNING.explosionDamagePercent, byId ?? null, "explosion");
      const ev: SimEvent = { kind: "blastHit", targetId: r.id, force, knockback: s.knockback };
      if (byId) ev.byId = byId;
      out.push(ev);
    }
    return out;
  }

  dispose(): void {
    this.terrain.dispose();
    this.physics.free();
    this.recs.clear();
    this.order = [];
  }

  // ───────── step ─────────

  /** Advance one fixed step. Pass TICK_MS (the default); other values work but break server/client agreement. */
  step(dtMs: number = TICK_MS): SimEvents {
    this.events = [];
    if (!(dtMs > 0)) return this.events;
    const dt = dtMs / 1000;
    this.terrain.sync();
    this.timeMs += dtMs;
    this.tickNum++;
    const order = this.order;

    for (const r of order) this.updateTimers(r, dtMs);
    for (const r of order) this.processActions(r);
    this.computeSeparation();
    for (const r of order) if (!r.state.heldBy) this.move(r, dt, dtMs);
    for (const r of order) if (r.state.heldBy) this.follow(r);
    if (this.projs.length > 0) this.stepProjectiles(dt, dtMs);
    for (const r of order) {
      this.checkFall(r);
      this.updateAnim(r);
    }
    return this.events;
  }

  // ───────── internals: bookkeeping ─────────

  private rec(id: string): Rec {
    const r = this.recs.get(id);
    if (!r) throw new Error(`unknown player ${id}`);
    return r;
  }

  private emit(e: SimEvent): void {
    if (this.authoritative) this.events.push(e);
  }

  /** Can be punched / grabbed / blasted. */
  private targetable(r: Rec): boolean {
    return r.state.status === "alive" && !r.state.heldBy && !r.meta.fallen;
  }

  private updateTimers(r: Rec, dtMs: number): void {
    const m = r.meta;
    m.punchCdMs = Math.max(0, m.punchCdMs - dtMs);
    m.diveCdMs = Math.max(0, m.diveCdMs - dtMs);
    m.diveMs = Math.max(0, m.diveMs - dtMs);
    m.stunMs = Math.max(0, m.stunMs - dtMs);
    m.actionMs = Math.max(0, m.actionMs - dtMs);
    m.placeCdMs = Math.max(0, m.placeCdMs - dtMs);
    if (r.state.heldBy) m.heldMs += dtMs;
  }

  // ───────── internals: actions ─────────

  private processActions(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    const inp = r.input;
    const jumpEdge = inp.jump && !m.prevJump;
    const punchEdge = inp.punch && !m.prevPunch;
    const grabEdge = inp.grab && !m.prevGrab;
    const diveEdge = inp.dive && !m.prevDive;
    const place = !!inp.place;
    const placeEdge = place && !m.prevPlace;
    m.prevPlace = place;
    m.prevJump = inp.jump;
    m.prevPunch = inp.punch;
    m.prevGrab = inp.grab;
    m.prevDive = inp.dive;

    if (s.status !== "alive") {
      this.dropHeld(r, "status");
      return;
    }

    if (s.heldBy) {
      if (jumpEdge || punchEdge || grabEdge || diveEdge) m.escapePresses++;
      if (this.authoritative) {
        if (m.escapePresses >= TUNING.escapePresses) this.releaseFrom(r, "escaped");
        else if (m.heldMs >= TUNING.maxCarryMs) this.releaseFrom(r, "timeout");
      }
      return;
    }
    if (m.stunMs > 0) return;

    if (!m.pounding && m.diveMs <= 0) s.yaw = wrapAngle(inp.yaw);

    if (placeEdge && m.inventory > 0 && m.placeCdMs <= 0) this.place(r);

    if (jumpEdge && !m.pounding) this.jump(r);

    if (diveEdge && m.diveCdMs <= 0 && !m.pounding && s.holding.kind === "none") this.dive(r);

    if (grabEdge && this.authoritative) {
      if (s.holding.kind === "none") this.grab(r);
      else this.throwHeld(r);
    }

    if (punchEdge && m.punchCdMs <= 0 && !m.pounding && s.holding.kind === "none") {
      if (s.grounded) this.punch(r);
      else this.startPound(r);
    }
  }

  private jump(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    if (s.grounded || (m.jumps === 0 && m.airMs <= TUNING.coyoteMs)) {
      s.vel[1] = PHYSICS.jumpVelocity;
      m.jumps = 1;
      s.grounded = false;
    } else if (m.jumps < 2) {
      s.vel[1] = PHYSICS.doubleJumpVelocity;
      m.jumps = 2;
    }
  }

  private dive(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    s.vel[0] = fx * PHYSICS.diveSpeed;
    s.vel[2] = fz * PHYSICS.diveSpeed;
    s.vel[1] = Math.max(s.vel[1], TUNING.diveLift);
    s.grounded = false;
    m.diveMs = TUNING.diveMs;
    m.diveCdMs = PHYSICS.diveCooldownMs;
  }

  private setAction(m: PlayerMeta, anim: PlayerMeta["action"], ms: number): void {
    m.action = anim;
    m.actionMs = ms;
  }

  private punch(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    m.punchCdMs = COMBAT.punchCooldownMs;
    this.setAction(m, "punch", TUNING.punchAnimMs);
    if (!this.authoritative) return;

    const target = this.findPunchTarget(r);
    if (target) {
      const t = target.state;
      const dx = t.pos[0] - s.pos[0];
      const dz = t.pos[2] - s.pos[2];
      const h = Math.hypot(dx, dz);
      if (h > 1e-6) s.yaw = Math.atan2(-dx, -dz); // auto-aim snap
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const force = COMBAT.punchBaseKnockback + t.knockback * COMBAT.knockbackScaling;
      this.knock(target, fx, fz, force, COMBAT.punchDamagePercent, r.id, "punch");
      this.emit({ kind: "punchHit", attackerId: r.id, targetId: target.id, source: "punch", force, knockback: t.knockback });
      return;
    }

    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const ox = s.pos[0];
    const oy = s.pos[1] + 0.9;
    const oz = s.pos[2];
    const reach = COMBAT.punchRange + PHYSICS.playerRadius;
    let cell = this.raycastBlock(ox, oy, oz, fx, 0, fz, reach);
    if (!cell) {
      const c = Math.cos(PUNCH_TILT);
      cell = this.raycastBlock(ox, oy, oz, fx * c, -Math.sin(PUNCH_TILT), fz * c, (0.9 + 0.15) / Math.sin(PUNCH_TILT));
    }
    if (cell) this.hitBlock(r, cell, COMBAT.punchBlockPower, { kind: "punch", playerId: r.id });
  }

  private findPunchTarget(r: Rec): Rec | null {
    const s = r.state;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const reach = COMBAT.punchRange + PHYSICS.playerRadius;
    let best: Rec | null = null;
    let bestD = Infinity;
    for (const o of this.order) {
      if (o === r || !this.targetable(o)) continue;
      const t = o.state;
      const dy = t.pos[1] - s.pos[1];
      if (Math.abs(dy) > TUNING.hitHeight) continue;
      const dx = t.pos[0] - s.pos[0];
      const dz = t.pos[2] - s.pos[2];
      const d = Math.hypot(dx, dz);
      if (d > reach) continue;
      if (d > 1e-6) {
        const cos = (dx * fx + dz * fz) / d;
        // Touching bodies only need to be in the front half; otherwise inside the auto-aim cone.
        if (cos < (d <= PHYSICS.playerRadius * 2 ? 0 : COS_AIM)) continue;
      }
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  /** Apply knockback + damage to a target and remember who did it. */
  private knock(target: Rec, dirX: number, dirZ: number, force: number, damage: number, byId: string | null, cause: KnockoutCause): void {
    const t = target.state;
    const m = target.meta;
    t.vel[0] = dirX * force;
    t.vel[2] = dirZ * force;
    t.vel[1] = TUNING.punchLiftBase + force * TUNING.punchLiftScale;
    t.grounded = false;
    t.knockback += damage;
    m.stunMs = Math.max(m.stunMs, TUNING.stunBaseMs + force * TUNING.stunPerForceMs);
    m.pounding = false;
    m.diveMs = 0;
    if (byId) {
      m.lastHitBy = byId;
      m.lastHitCause = cause;
      m.lastHitAtMs = this.timeMs;
    }
    this.dropHeld(target, "hit");
  }

  private hitBlock(r: Rec, cell: Vec3, power: number, cause: HitCause): void {
    const deltas = this.world.hit(cell[0], cell[1], cell[2], power, cause);
    this.emit({ kind: "blockHit", playerId: r.id, pos: cell, cause, deltas });
  }

  /** First solid block along a ray (fine sampling; short rays only). */
  private raycastBlock(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): Vec3 | null {
    const stepLen = 0.05;
    const n = Math.ceil(maxDist / stepLen);
    let lx = NaN, ly = NaN, lz = NaN;
    for (let i = 0; i <= n; i++) {
      const t = Math.min(maxDist, i * stepLen);
      const x = Math.floor(ox + dx * t);
      const y = Math.floor(oy + dy * t);
      const z = Math.floor(oz + dz * t);
      if (x === lx && y === ly && z === lz) continue;
      lx = x;
      ly = y;
      lz = z;
      if (this.world.isSolid(x, y, z)) return [x, y, z];
    }
    return null;
  }

  private startPound(r: Rec): void {
    const s = r.state;
    r.meta.pounding = true;
    s.vel[0] = 0;
    s.vel[2] = 0;
    s.vel[1] = -PHYSICS.diveSpeed;
  }

  private poundImpact(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    m.pounding = false;
    m.punchCdMs = COMBAT.punchCooldownMs;
    this.setAction(m, "pound", TUNING.poundAnimMs);
    if (!this.authoritative) return;
    this.emit({ kind: "pound", playerId: r.id, pos: [s.pos[0], s.pos[1], s.pos[2]] });
    const R = COMBAT.groundPoundRadius;
    const y = Math.floor(s.pos[1] - 0.1);
    const x0 = Math.floor(s.pos[0] - R - 0.5), x1 = Math.floor(s.pos[0] + R + 0.5);
    const z0 = Math.floor(s.pos[2] - R - 0.5), z1 = Math.floor(s.pos[2] + R + 0.5);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.hypot(x + 0.5 - s.pos[0], z + 0.5 - s.pos[2]) > R + 1e-9) continue;
        if (this.world.getBlock(x, y, z) === BlockType.Air) continue;
        this.hitBlock(r, [x, y, z], COMBAT.groundPoundPower, { kind: "pound", playerId: r.id });
      }
    }
  }

  // ───────── internals: block placing (G-6) ─────────

  /**
   * Place one inventory block (rising edge of `input.place`, inventory > 0, off cooldown).
   * Airborne: the cell directly under the feet (pillar up). Grounded, first valid of:
   *   1. bridge: the cell one below the feet in the player's own column, then in the next column
   *      ahead, if it is air (extends the floor out over an edge);
   *   2. front: the first column ahead whose feet-level cell is clear of the player's body;
   *   3. stairs: the cell above that one.
   * "Ahead" is the dominant axis of the facing (yaw), so bridges and stairs run straight.
   * A cell is valid if it is air, inside no alive player's box and within TUNING.placeReach.
   * The non-authoritative sim runs the same rules and spends the same inventory, but never
   * writes the world; reconciliation corrects any misprediction.
   */
  private place(r: Rec): void {
    const cell = this.findPlaceCell(r);
    if (!cell) return;
    const m = r.meta;
    m.inventory--;
    m.placeCdMs = TUNING.placeCooldownMs;
    if (!this.authoritative) return;
    const blockType = m.inventoryType;
    this.world.setBlock(cell[0], cell[1], cell[2], blockType);
    // Rebuild the touched chunk's collider now, so nobody falls through the fresh block this tick.
    this.terrain.sync();
    this.emit({ kind: "placed", playerId: r.id, pos: cell, blockType });
  }

  private findPlaceCell(r: Rec): Vec3 | null {
    const s = r.state;
    const px = s.pos[0], py = s.pos[1], pz = s.pos[2];
    const cx = Math.floor(px), cz = Math.floor(pz);
    if (!s.grounded) {
      const c: Vec3 = [cx, Math.floor(py) - 1, cz];
      return this.canPlace(r, c) ? c : null;
    }
    const fy = Math.floor(py + 1e-3);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const ax = Math.abs(fx) >= Math.abs(fz);
    const dx = ax ? Math.sign(fx) || 1 : 0;
    const dz = ax ? 0 : Math.sign(fz) || 1;
    // 1. Bridge out over an edge.
    const own: Vec3 = [cx, fy - 1, cz];
    if (this.canPlace(r, own)) return own;
    const next: Vec3 = [cx + dx, fy - 1, cz + dz];
    if (this.canPlace(r, next)) return next;
    // 2. Front at feet level: the column after the one the body's front face is in.
    const R = PHYSICS.playerRadius;
    const faceX = Math.floor(px + dx * R), faceZ = Math.floor(pz + dz * R);
    const front: Vec3 = [faceX + dx, fy, faceZ + dz];
    if (this.canPlace(r, front)) return front;
    // 3. Stairs: on top of the front cell.
    const above: Vec3 = [front[0], fy + 1, front[2]];
    if (this.canPlace(r, above)) return above;
    return null;
  }

  private canPlace(r: Rec, c: Vec3): boolean {
    const [x, y, z] = c;
    if (this.world.getBlock(x, y, z) !== BlockType.Air) return false;
    // Reach: from feet + 0.5 to the nearest point of the cell.
    const s = r.state;
    const ox = s.pos[0], oy = s.pos[1] + 0.5, oz = s.pos[2];
    const nx = Math.max(x, Math.min(ox, x + 1)) - ox;
    const ny = Math.max(y, Math.min(oy, y + 1)) - oy;
    const nz = Math.max(z, Math.min(oz, z + 1)) - oz;
    if (Math.hypot(nx, ny, nz) > TUNING.placeReach) return false;
    const R = PHYSICS.playerRadius;
    const e = 1e-4;
    for (const o of this.order) {
      const t = o.state;
      if (t.status !== "alive") continue;
      if (t.pos[0] + R > x + e && t.pos[0] - R < x + 1 - e &&
          t.pos[2] + R > z + e && t.pos[2] - R < z + 1 - e &&
          t.pos[1] + PHYSICS.playerHeight > y + e && t.pos[1] < y + 1 - e) return false;
    }
    return true;
  }

  // ───────── internals: grab & throw ─────────

  private grab(r: Rec): void {
    const s = r.state;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    let bestD = Infinity;
    let bestPlayer: Rec | null = null;
    let bestCell: Vec3 | null = null;

    const pReach = COMBAT.grabRange + PHYSICS.playerRadius;
    for (const o of this.order) {
      if (o === r || !this.targetable(o)) continue;
      const t = o.state;
      if (Math.abs(t.pos[1] - s.pos[1]) > TUNING.hitHeight) continue;
      const d = Math.hypot(t.pos[0] - s.pos[0], t.pos[2] - s.pos[2]);
      if (d <= pReach && d < bestD) {
        bestD = d;
        bestPlayer = o;
      }
    }

    // Loose blocks: already hit (Cracked / Crumbling), breakable, roughly in front.
    const bReach = COMBAT.grabRange + 0.5;
    const cx = s.pos[0], cy = s.pos[1] + 0.5, cz = s.pos[2];
    const fy = Math.floor(s.pos[1]);
    for (let y = fy - 1; y <= fy + 1; y++) {
      for (let z = Math.floor(cz - bReach); z <= Math.floor(cz + bReach); z++) {
        for (let x = Math.floor(cx - bReach); x <= Math.floor(cx + bReach); x++) {
          const type = this.world.getBlock(x, y, z);
          if (!isBreakable(type) || this.world.getStage(x, y, z) === CrackStage.Solid) continue;
          const hx = x + 0.5 - cx, hz = z + 0.5 - cz;
          const d = Math.hypot(hx, y + 0.5 - cy, hz);
          if (d > bReach || d >= bestD) continue;
          const hl = Math.hypot(hx, hz);
          if (hl < 0.3 || (hx * fx + hz * fz) / hl < 0.3) continue;
          bestD = d;
          bestCell = [x, y, z];
          bestPlayer = null;
        }
      }
    }

    if (bestPlayer) {
      const o = bestPlayer;
      const t = o.state;
      const om = o.meta;
      if (t.holding.kind !== "none") this.dropHeld(o, "grabbed");
      t.heldBy = r.id;
      t.vel[0] = t.vel[1] = t.vel[2] = 0;
      t.grounded = false;
      om.escapePresses = 0;
      om.heldMs = 0;
      om.stunMs = 0;
      om.diveMs = 0;
      om.pounding = false;
      om.lastHitBy = r.id;
      om.lastHitCause = "thrown";
      om.lastHitAtMs = this.timeMs;
      s.holding = { kind: "player", playerId: o.id };
      this.setAction(r.meta, "grab", TUNING.grabAnimMs);
      this.emit({ kind: "grabbed", playerId: r.id, target: { kind: "player", playerId: o.id } });
    } else if (bestCell) {
      const [x, y, z] = bestCell;
      const blockType = this.world.getBlock(x, y, z);
      this.world.setBlock(x, y, z, BlockType.Air);
      s.holding = { kind: "block", blockType };
      this.setAction(r.meta, "grab", TUNING.grabAnimMs);
      this.emit({ kind: "grabbed", playerId: r.id, target: { kind: "block", blockType, pos: bestCell } });
    }
  }

  private throwHeld(r: Rec): void {
    const s = r.state;
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const vel: Vec3 = [fx * COMBAT.throwSpeed, COMBAT.throwSpeed * TUNING.throwLiftRatio, fz * COMBAT.throwSpeed];
    const h = s.holding;
    let target: GrabTarget;
    let pos: Vec3;
    let projectileId: number | undefined;
    if (h.kind === "player") {
      const o = this.recs.get(h.playerId);
      s.holding = { kind: "none" };
      if (!o) return;
      const t = o.state;
      delete t.heldBy;
      pos = [s.pos[0], s.pos[1] + TUNING.carryOffsetY, s.pos[2]];
      t.pos[0] = pos[0];
      t.pos[1] = pos[1];
      t.pos[2] = pos[2];
      t.vel[0] = vel[0];
      t.vel[1] = vel[1];
      t.vel[2] = vel[2];
      t.grounded = false;
      const om = o.meta;
      om.stunMs = TUNING.thrownStunMs;
      om.escapePresses = 0;
      om.heldMs = 0;
      om.jumps = 1;
      om.lastHitBy = r.id;
      om.lastHitCause = "thrown";
      om.lastHitAtMs = this.timeMs;
      target = { kind: "player", playerId: o.id };
    } else if (h.kind === "block") {
      const off = PHYSICS.playerRadius + TUNING.projectileRadius + 0.1;
      pos = [s.pos[0] + fx * off, s.pos[1] + 1.0, s.pos[2] + fz * off];
      projectileId = this.spawnProjectile(h.blockType, r.id, pos, vel);
      s.holding = { kind: "none" };
      target = { kind: "block", blockType: h.blockType, pos };
    } else return;
    this.setAction(r.meta, "throw", TUNING.throwAnimMs);
    const ev: SimEvent = { kind: "thrown", playerId: r.id, target, pos: [...pos], vel: [...vel] };
    if (projectileId !== undefined) ev.projectileId = projectileId;
    this.emit(ev);
  }

  private spawnProjectile(blockType: BlockType, throwerId: string, pos: Vec3, vel: Vec3): number {
    const id = this.nextProjId++;
    this.projs.push({ id, blockType, throwerId, pos: [pos[0], pos[1], pos[2]], vel: [vel[0], vel[1], vel[2]], ageMs: 0 });
    return id;
  }

  /** Let go of whatever `r` is holding (a held block drops as a projectile). */
  private dropHeld(r: Rec, reason: ReleaseReason): void {
    const s = r.state;
    const h = s.holding;
    if (h.kind === "none") return;
    s.holding = { kind: "none" };
    if (h.kind === "player") {
      const o = this.recs.get(h.playerId);
      if (o && o.state.heldBy === r.id) {
        delete o.state.heldBy;
        o.meta.escapePresses = 0;
        o.meta.heldMs = 0;
      }
      this.emit({ kind: "released", playerId: r.id, targetId: h.playerId, reason });
    } else if (this.authoritative) {
      this.spawnProjectile(h.blockType, r.id, [s.pos[0], s.pos[1] + 1.0, s.pos[2]], [0, 0, 0]);
    }
  }

  /** Free a carried player `r` from its carrier. */
  private releaseFrom(r: Rec, reason: ReleaseReason): void {
    const carrierId = r.state.heldBy;
    if (!carrierId) return;
    const c = this.recs.get(carrierId);
    if (c && c.state.holding.kind === "player" && c.state.holding.playerId === r.id) {
      this.dropHeld(c, reason);
    } else {
      delete r.state.heldBy;
    }
    if (reason === "escaped" || reason === "timeout") {
      r.state.vel[1] = TUNING.escapeHopVelocity;
      r.meta.jumps = 1;
    }
  }

  // ───────── internals: movement ─────────

  private computeSeparation(): void {
    const order = this.order;
    for (const r of order) {
      r.pushX = 0;
      r.pushZ = 0;
    }
    const minD = PHYSICS.playerRadius * 2;
    for (let i = 0; i < order.length; i++) {
      const a = order[i]!;
      if (!this.collides(a)) continue;
      for (let j = i + 1; j < order.length; j++) {
        const b = order[j]!;
        if (!this.collides(b)) continue;
        if (Math.abs(a.state.pos[1] - b.state.pos[1]) >= PHYSICS.playerHeight) continue;
        const dx = b.state.pos[0] - a.state.pos[0];
        const dz = b.state.pos[2] - a.state.pos[2];
        const d = Math.hypot(dx, dz);
        if (d >= minD) continue;
        // Exactly stacked: push apart along a fixed axis (deterministic).
        const nx = d > 1e-6 ? dx / d : 1;
        const nz = d > 1e-6 ? dz / d : 0;
        const push = (minD - d) * TUNING.separation * 0.5;
        a.pushX -= nx * push;
        a.pushZ -= nz * push;
        b.pushX += nx * push;
        b.pushZ += nz * push;
      }
    }
  }

  private collides(r: Rec): boolean {
    return r.state.status === "alive" && !r.state.heldBy;
  }

  private slipperyUnder(pos: Vec3): boolean {
    const y = Math.floor(pos[1] - 0.1);
    const o = PHYSICS.playerRadius * 0.7;
    const pts = [0, 0, o, o, -o, o, o, -o, -o, -o];
    for (let i = 0; i < pts.length; i += 2) {
      const t = this.world.getBlock(Math.floor(pos[0] + pts[i]!), y, Math.floor(pos[2] + pts[i + 1]!));
      if (BLOCK_DEFS[t].solid) return BLOCK_DEFS[t].slippery;
    }
    return false;
  }

  private move(r: Rec, dt: number, dtMs: number): void {
    const s = r.state;
    const m = r.meta;
    const vel = s.vel;
    if (s.status === "spectating") {
      vel[0] = vel[1] = vel[2] = 0;
      return;
    }
    if (s.status === "ghost") {
      const inp = r.input;
      vel[0] = inp.move[0] * TUNING.ghostSpeed;
      vel[2] = inp.move[1] * TUNING.ghostSpeed;
      vel[1] = (inp.jump ? TUNING.ghostSpeed : 0) - (inp.dive ? TUNING.ghostSpeed : 0);
      s.pos[0] += vel[0] * dt;
      s.pos[1] += vel[1] * dt;
      s.pos[2] += vel[2] * dt;
      s.grounded = false;
      return;
    }
    if (m.fallen && s.pos[1] < FALL_Y - TUNING.freezeBelow) {
      vel[0] = vel[1] = vel[2] = 0;
      return;
    }

    // Horizontal velocity.
    const base = TUNING.groundAccel * (s.grounded && this.slipperyUnder(s.pos) ? PHYSICS.glassFriction : 1);
    if (m.pounding) {
      vel[0] = 0;
      vel[2] = 0;
      vel[1] = -PHYSICS.diveSpeed;
    } else if (m.diveMs > 0) {
      // Committed lunge: no steering, no friction.
    } else if (m.stunMs > 0) {
      if (s.grounded) approach(vel, 0, 0, base * TUNING.stunFriction * dt);
    } else {
      const tx = r.input.move[0] * PHYSICS.moveSpeed;
      const tz = r.input.move[1] * PHYSICS.moveSpeed;
      if (s.grounded) approach(vel, tx, tz, base * dt);
      else if (tx !== 0 || tz !== 0) approach(vel, tx, tz, TUNING.groundAccel * PHYSICS.airControl * dt);
    }

    // Vertical: exact constant-acceleration integration (jump apex matches v²/2g).
    let dy: number;
    if (m.pounding) {
      dy = vel[1] * dt;
    } else {
      dy = vel[1] * dt + 0.5 * PHYSICS.gravity * dt * dt;
      vel[1] = Math.max(TUNING.terminalVelocity, vel[1] + PHYSICS.gravity * dt);
    }
    const wx = vel[0] * dt;
    const wz = vel[2] * dt;

    // Axis-separated move-and-slide (Y, then X, then Z) with Rapier shape casts against the terrain.
    const my = this.sweep(s.pos, 1, dy);
    s.pos[1] += my;
    const mx = this.sweep(s.pos, 0, wx + r.pushX);
    s.pos[0] += mx;
    const mz = this.sweep(s.pos, 2, wz + r.pushZ);
    s.pos[2] += mz;

    // Blocked horizontally → keep only the motion that happened.
    const rx = mx - r.pushX;
    const rz = mz - r.pushZ;
    if (Math.abs(wx) > 1e-6 && Math.abs(rx) < Math.abs(wx) - 1e-5) vel[0] = rx * wx > 0 ? rx / dt : 0;
    if (Math.abs(wz) > 1e-6 && Math.abs(rz) < Math.abs(wz) - 1e-5) vel[2] = rz * wz > 0 ? rz / dt : 0;
    const blockedY = Math.abs(my) < Math.abs(dy) - 1e-5;
    if (dy > 0 && blockedY) vel[1] = Math.min(vel[1], 0); // ceiling

    s.grounded = dy <= 0 && blockedY && vel[1] <= 0;
    if (s.grounded) {
      vel[1] = 0;
      m.jumps = 0;
      m.airMs = 0;
      if (m.pounding) this.poundImpact(r);
    } else {
      m.airMs += dtMs;
    }
  }

  /**
   * How far the player box at feet `pos` can move by `delta` along `axis` (0=x, 1=y, 2=z)
   * before coming within SKIN of terrain. Returns the allowed signed displacement.
   */
  private sweep(pos: Vec3, axis: 0 | 1 | 2, delta: number): number {
    if (delta === 0 || Math.abs(delta) < 1e-9) return 0;
    const c = this.v;
    c.x = pos[0];
    c.y = pos[1] + HALF_HEIGHT;
    c.z = pos[2];
    const d = this.dir;
    d.x = axis === 0 ? Math.sign(delta) : 0;
    d.y = axis === 1 ? Math.sign(delta) : 0;
    d.z = axis === 2 ? Math.sign(delta) : 0;
    const dist = Math.abs(delta);
    // targetDistance 0: surfaces we are merely resting against (gap ≈ SKIN) are not hits.
    const hit = this.physics.castShape(c, IDENTITY, d, this.box, 0, dist + SKIN, false);
    if (!hit) return delta;
    const allowed = Math.max(0, Math.min(dist, hit.time_of_impact - SKIN));
    return Math.sign(delta) * allowed;
  }

  private follow(r: Rec): void {
    const s = r.state;
    const c = s.heldBy ? this.recs.get(s.heldBy) : undefined;
    if (!c || c.state.holding.kind !== "player" || c.state.holding.playerId !== r.id) {
      delete s.heldBy;
      return;
    }
    const cs = c.state;
    s.pos[0] = cs.pos[0];
    s.pos[1] = cs.pos[1] + TUNING.carryOffsetY;
    s.pos[2] = cs.pos[2];
    s.vel[0] = cs.vel[0];
    s.vel[1] = cs.vel[1];
    s.vel[2] = cs.vel[2];
    s.yaw = cs.yaw;
    s.grounded = false;
    r.meta.jumps = 1;
  }

  // ───────── internals: projectiles ─────────

  private stepProjectiles(dt: number, dtMs: number): void {
    const g = PHYSICS.gravity;
    const keep: ProjRec[] = [];
    for (const p of this.projs) {
      p.ageMs += dtMs;
      const sx = p.pos[0], sy = p.pos[1], sz = p.pos[2];
      const ex = sx + p.vel[0] * dt;
      const ey = sy + p.vel[1] * dt + 0.5 * g * dt * dt;
      const ez = sz + p.vel[2] * dt;
      p.vel[1] += g * dt;
      const len = Math.hypot(ex - sx, ey - sy, ez - sz);
      const n = Math.max(1, Math.ceil(len / 0.1));
      let ended = false;
      for (let i = 1; i <= n && !ended; i++) {
        const f = i / n;
        const qx = sx + (ex - sx) * f, qy = sy + (ey - sy) * f, qz = sz + (ez - sz) * f;
        const victim = this.projectileVictim(p, qx, qy, qz);
        if (victim && this.catchable.has(p.blockType)) {
          this.dropHeld(victim, "replaced");
          victim.state.holding = { kind: "block", blockType: p.blockType };
          this.setAction(victim.meta, "grab", TUNING.grabAnimMs);
          this.emit({ kind: "caught", playerId: victim.id, throwerId: p.throwerId, blockType: p.blockType, projectileId: p.id });
          this.endProjectile(p, qx, qy, qz, true);
          ended = true;
          break;
        }
        if (victim) {
          const t = victim.state;
          const hv = Math.hypot(p.vel[0], p.vel[2]);
          const dirX = hv > 1e-6 ? p.vel[0] / hv : 0;
          const dirZ = hv > 1e-6 ? p.vel[2] / hv : 0;
          const force = COMBAT.punchBaseKnockback + t.knockback * COMBAT.knockbackScaling;
          this.knock(victim, dirX, dirZ, force, COMBAT.punchDamagePercent, p.throwerId, "thrown");
          this.emit({ kind: "punchHit", attackerId: p.throwerId, targetId: victim.id, source: "thrownBlock", force, knockback: t.knockback });
          this.endProjectile(p, qx, qy, qz);
          ended = true;
          break;
        }
        const bx = Math.floor(qx), by = Math.floor(qy), bz = Math.floor(qz);
        if (this.world.isSolid(bx, by, bz)) {
          const cause: HitCause = { kind: "thrown", playerId: p.throwerId };
          const deltas = this.world.hit(bx, by, bz, COMBAT.thrownBlockPower, cause);
          this.emit({ kind: "blockHit", playerId: p.throwerId, pos: [bx, by, bz], cause, deltas });
          this.endProjectile(p, qx, qy, qz);
          ended = true;
        }
      }
      if (ended) continue;
      p.pos[0] = ex;
      p.pos[1] = ey;
      p.pos[2] = ez;
      if (ey < FALL_Y || p.ageMs >= TUNING.projectileMaxMs) {
        this.endProjectile(p, ex, ey, ez);
        continue;
      }
      keep.push(p);
    }
    this.projs = keep;
  }

  private projectileVictim(p: ProjRec, x: number, y: number, z: number): Rec | null {
    const rr = PHYSICS.playerRadius + TUNING.projectileRadius;
    // Catchable blocks can come back to their thrower (after a moment); others never hit the thrower.
    const selfOk = p.ageMs > TUNING.selfCatchMs && this.catchable.has(p.blockType);
    for (const o of this.order) {
      if ((o.id === p.throwerId && !selfOk) || !this.targetable(o)) continue;
      const t = o.state;
      if (y < t.pos[1] - TUNING.projectileRadius || y > t.pos[1] + PHYSICS.playerHeight + TUNING.projectileRadius) continue;
      if (Math.hypot(x - t.pos[0], z - t.pos[2]) <= rr) return o;
    }
    return null;
  }

  private endProjectile(p: ProjRec, x: number, y: number, z: number, caught = false): void {
    this.emit({ kind: "projectileEnd", projectileId: p.id, pos: [x, y, z], blockType: p.blockType, throwerId: p.throwerId, caught });
  }

  // ───────── internals: falls & anim ─────────

  private checkFall(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    if (m.fallen) {
      if (s.pos[1] >= FALL_Y) m.fallen = false;
      return;
    }
    if (s.status !== "alive" || s.pos[1] >= FALL_Y) return;
    m.fallen = true;
    const credited = m.lastHitBy !== null && this.timeMs - m.lastHitAtMs <= TUNING.creditWindowMs;
    const ev: SimEvent = { kind: "fell", playerId: r.id, cause: credited ? m.lastHitCause : "fall" };
    if (credited) ev.byId = m.lastHitBy!;
    this.emit(ev);
  }

  private updateAnim(r: Rec): void {
    const s = r.state;
    const m = r.meta;
    if (s.status !== "alive") s.anim = "ghost";
    else if (s.heldBy || m.stunMs > 0) s.anim = "stunned";
    else if (m.pounding) s.anim = "pound";
    else if (m.diveMs > 0) s.anim = "dive";
    else if (m.actionMs > 0) s.anim = m.action;
    else if (s.holding.kind !== "none") s.anim = "carry";
    else if (!s.grounded) s.anim = s.vel[1] > 0 ? (m.jumps === 2 ? "doubleJump" : "jump") : "fall";
    else s.anim = Math.hypot(s.vel[0], s.vel[2]) > 0.5 ? "run" : "idle";
  }
}

/** Move (vel.x, vel.z) toward (tx, tz) by at most maxDelta. */
function approach(vel: Vec3, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - vel[0];
  const dz = tz - vel[2];
  const d = Math.hypot(dx, dz);
  if (d <= maxDelta || d === 0) {
    vel[0] = tx;
    vel[2] = tz;
  } else {
    vel[0] += (dx / d) * maxDelta;
    vel[2] += (dz / d) * maxDelta;
  }
}

/** Create a simulation over `world`. Requires `await initPhysics()` first. */
export function createSim(world: IWorld, opts: SimOptions = {}): Sim {
  return new Sim(world, opts);
}
