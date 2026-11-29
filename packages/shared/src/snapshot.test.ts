import { describe, expect, it } from "vitest";
import { BlockType } from "./blocks.js";
import type { PlayerState } from "./player.js";
import { ANIM_CODES, isWireSnapshot, packPlayer, packSnapshot, unpackPlayer, unpackSnapshot } from "./snapshot.js";

const base: PlayerState = {
  id: "p3", name: "Toast", pos: [12.3456, 6.0001, -4.5], vel: [-4.8, 9.81, 0.004], yaw: 7.5,
  status: "alive", knockback: 37, holding: { kind: "none" }, anim: "run", grounded: true, skin: "toast",
};
const meta = (id: string) => (id === "p3" ? { name: "Toast", skin: "toast" } : undefined);

describe("snapshot codec", () => {
  it("round-trips within quantisation error and restores name/skin from the lookup", () => {
    const s = unpackPlayer(packPlayer(base), meta);
    expect(s.id).toBe("p3");
    expect(s.name).toBe("Toast");
    expect(s.skin).toBe("toast");
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(s.pos[i]! - base.pos[i]!)).toBeLessThanOrEqual(0.0005);
      expect(Math.abs(s.vel[i]! - base.vel[i]!)).toBeLessThanOrEqual(0.005);
    }
    // Yaw is wrapped into (-π, π] but points the same way.
    expect(Math.abs(Math.sin(s.yaw) - Math.sin(base.yaw))).toBeLessThan(0.002);
    expect(Math.abs(Math.cos(s.yaw) - Math.cos(base.yaw))).toBeLessThan(0.002);
    expect(s).toMatchObject({ status: "alive", knockback: 37, anim: "run", grounded: true, holding: { kind: "none" } });
    expect(s.heldBy).toBeUndefined();
  });

  it("encodes every enum and holding variant", () => {
    for (const anim of ANIM_CODES) expect(unpackPlayer(packPlayer({ ...base, anim })).anim).toBe(anim);
    for (const status of ["alive", "ghost", "spectating"] as const) {
      expect(unpackPlayer(packPlayer({ ...base, status })).status).toBe(status);
    }
    expect(unpackPlayer(packPlayer({ ...base, holding: { kind: "player", playerId: "p9" } })).holding).toEqual({ kind: "player", playerId: "p9" });
    expect(unpackPlayer(packPlayer({ ...base, holding: { kind: "block", blockType: BlockType.Stone } })).holding).toEqual({ kind: "block", blockType: BlockType.Stone });
    expect(unpackPlayer(packPlayer({ ...base, heldBy: "p1" })).heldBy).toBe("p1");
  });

  it("packs only integers and strings (cheap in msgpack), and is much smaller as JSON", () => {
    const packed = packPlayer(base);
    for (const v of packed) expect(typeof v === "string" || Number.isInteger(v)).toBe(true);
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(base).length / 2.5);
  });

  it("whole snapshots round-trip", () => {
    const msg = { t: "snapshot" as const, tick: 9, ackSeq: 4, serverTime: 123, players: [base, { ...base, id: "p4" }] };
    const wire = packSnapshot(msg);
    expect(isWireSnapshot(wire)).toBe(true);
    const back = unpackSnapshot(wire, meta);
    expect(back).toMatchObject({ t: "snapshot", tick: 9, ackSeq: 4, serverTime: 123 });
    expect(back.players.map((p) => p.id)).toEqual(["p3", "p4"]);
    expect(back.players[1]!.name).toBe("p4"); // no meta → falls back to the id
  });
});
