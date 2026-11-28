/**
 * 4-letter room codes. Letters only, without the ambiguous I, L and O
 * (they read as 1/0 on screens and are easy to mishear).
 */
import { createRng } from "@cb/shared";

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ";
export const ROOM_CODE_LENGTH = 4;

const CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function isValidRoomCode(code: unknown): code is string {
  return typeof code === "string" && CODE_RE.test(code);
}

/**
 * Hands out unique room codes from a seeded RNG and tracks which are in use.
 * One registry per server process (codes only need to be unique per server).
 */
export class RoomCodeRegistry {
  private readonly rng: () => number;
  private readonly active = new Set<string>();

  constructor(seed: number) {
    this.rng = createRng(seed);
  }

  /** Generate a fresh, unused code (does not claim it). */
  generate(): string {
    // 23^4 ≈ 280k codes, so this loop only spins when the server is nearly full.
    for (let attempt = 0; attempt < 1000; attempt++) {
      let code = "";
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(this.rng() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.active.has(code)) return code;
    }
    throw new Error("Room code space exhausted");
  }

  /**
   * Claim `requested` (when given) or a freshly generated code.
   * Throws if the requested code is malformed or already in use.
   */
  claim(requested?: unknown): string {
    if (requested === undefined || requested === null || requested === "") {
      const code = this.generate();
      this.active.add(code);
      return code;
    }
    if (!isValidRoomCode(requested)) throw new Error("Invalid room code");
    if (this.active.has(requested)) throw new Error(`Room code ${requested} is already in use`);
    this.active.add(requested);
    return requested;
  }

  release(code: string): void {
    this.active.delete(code);
  }

  has(code: string): boolean {
    return this.active.has(code);
  }
}
