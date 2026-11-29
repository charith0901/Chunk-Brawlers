/** Test helper: an @colyseus/sdk client that records every server message in arrival order. */
import { Client, type Room } from "@colyseus/sdk";
import { ROOM_NAME, isWireSnapshot, unpackSnapshot, type ClientMsg, type ServerMsg, type ServerMsgOf } from "@cb/shared";

export interface Received {
  at: number;
  msg: ServerMsg;
}

export class TestClient {
  readonly received: Received[] = [];
  private constructor(readonly room: Room) {
    room.onMessage("*", (_type: string | number, payload: unknown) => {
      // Snapshots travel packed (N-5); store the decoded logical message.
      const msg = isWireSnapshot(payload) ? unpackSnapshot(payload) : (payload as ServerMsg);
      this.received.push({ at: performance.now(), msg });
    });
  }

  static async create(endpoint: string, options: Record<string, unknown> = {}): Promise<TestClient> {
    return new TestClient(await new Client(endpoint).create(ROOM_NAME, options));
  }

  static async join(endpoint: string, code: string): Promise<TestClient> {
    return new TestClient(await new Client(endpoint).join(ROOM_NAME, { code }));
  }

  send(msg: ClientMsg): void {
    this.room.send(msg.t, msg);
  }

  /** Send arbitrary (possibly malformed) data under any type. */
  sendRaw(type: string, payload: unknown): void {
    this.room.send(type, payload);
  }

  of<T extends ServerMsg["t"]>(t: T): Array<ServerMsgOf<T>> {
    return this.received.filter((r) => r.msg.t === t).map((r) => r.msg as ServerMsgOf<T>);
  }

  types(): string[] {
    return this.received.map((r) => r.msg.t);
  }

  /** Resolve once `pred` returns a value (polled), or reject after `timeoutMs`. */
  async waitFor<T>(pred: () => T | undefined | false, timeoutMs = 3000): Promise<T> {
    return waitFor(pred, timeoutMs);
  }

  async joinGame(name: string): Promise<ServerMsgOf<"welcome">> {
    this.send({ t: "join", name });
    return this.waitFor(() => this.of("welcome")[0]);
  }

  async leave(): Promise<void> {
    if (this.room.connection.isOpen) await this.room.leave(true);
  }
}

export async function waitFor<T>(pred: () => T | undefined | false, timeoutMs = 3000): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const v = pred();
    if (v) return v;
    if (performance.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}
