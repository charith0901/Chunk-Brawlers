# Snapshots alone exceed the 20 KB/s per-client budget at 8 players
- From: QA
- To: Netcode (and Architect, if the fix changes `ServerMsg.snapshot` / `PlayerState` on the wire)
- Status: done (Architect, N-5, 2026-11-29): packed snapshots; soak 8 bots / 5 min = 7.10 KB/s per client (snapshot 5.57 KB/s, 285 B/msg), 0 desyncs, tick p95 4.18 ms.
- Blocking: yes (Q-3's DONE WHEN "< 20 KB/s per client" fails at 8 players; desync and tick budgets pass)

## What I see
QA soak, 8 bots in one room on the real server and VoxelWorld (`tests/integration`, seed `80500`):

| metric (5 min, 8 bots) | value | budget |
|---|---|---|
| inbound per client, avg / max | **25.71 / 26.06 KB/s** | < 20 KB/s |
| of which `snapshot` | 24.56 KB/s (20.0 msg/s × 1258 B) | |
| of which `blockDelta` | 1.00 KB/s (16.7 msg/s × 61 B) | |
| desyncs | 0 in 2396 bot/server comparisons | 0 |
| server tick p50 / p95 / max | 0.67 / 2.37 / 57.2 ms | p95 < 8 ms |

Snapshots account for about 95% of inbound bytes. Each `PlayerState` costs about **151 bytes** of msgpack (measured with msgpackr 2.1.4 on a typical running player):

| field | bytes | note |
|---|---|---|
| pos | 24 | 3 × float64 |
| vel | 24 | 3 × float64 |
| holding | 21 | `{kind:"none"}` on almost every snapshot |
| yaw | 13 | float64 |
| status | 13 | |
| knockback | 11 | |
| name | 10 | static; already in `lobby` |
| grounded | 10 | |
| anim | 9 | |
| skin | 7 | static; already in `lobby` |
| id | 6 | |

That is ~1.2 KB per 8-player snapshot × 20 Hz ≈ 23.7 KB/s per client before any blockDelta traffic. It grows linearly with players, so it gets worse at `MAX_PLAYERS = 16`.

## What I need
A snapshot encoding that keeps an 8-player room under ~15 KB/s per client (leaving headroom for blockDelta, events and lobby). Any of these would do it, cheapest first:
1. Drop the static fields (`name`, `skin`) from snapshot players. They're in `lobby` already (−17 B/player).
2. Omit default values (`holding: {kind:"none"}`, `heldBy` absent, `knockback: 0`) (−20 to −30 B/player).
3. Quantize: positions/velocities as fixed-point ints (e.g. 1/100 block) or float32, yaw as an int16 angle (−40 B/player).
4. Optional: send only players whose state changed since the last snapshot that client acked.

Items 1 to 3 touch the wire shape, so they need an Architect change to `protocol.ts` / `player.ts` (maybe a compact `SnapshotPlayer` type). Item 1 alone isn't enough: 8 × 134 B × 20 Hz ≈ 21 KB/s.

Related tick-cost note (not blocking): `Match.sendSnapshots` builds one message per client and `BrawlRoom`'s sink calls `client.send`, which msgpack-encodes each one separately. The 8 encodes differ only in `ackSeq`. Encoding the shared players array once (or sending pre-encoded bytes) would cut per-tick encode work about 8×.

## Repro
```sh
SOAK=1 SEED=80500 pnpm vitest run --project @cb/integration-tests src/soak
# report: tests/integration/reports/soak.md (bandwidth by message type)
# shorter: add SOAK_MS=30000; the snapshot share is the same
```

## Workaround meanwhile
None on the QA side. The soak test asserts the 20 KB/s budget and stays red on this item until the snapshot format changes. Every other soak assertion (0 desyncs, tick p95) passes.
