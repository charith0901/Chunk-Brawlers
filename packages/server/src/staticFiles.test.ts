/**
 * Production hosting: the built client and the Colyseus server share one port.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isColyseusRoute, resolveStaticPath } from "./staticFiles.js";
import { startBrawlServer, type BrawlServer } from "./server.js";
import { StubWorld } from "./testing/StubWorld.js";
import { TestClient } from "./testing/netClient.js";

describe("static path helpers", () => {
  it("routes only matchmaking and healthcheck to Colyseus", () => {
    expect(isColyseusRoute("/matchmake/create/brawl")).toBe(true);
    expect(isColyseusRoute("/__healthcheck")).toBe(true);
    expect(isColyseusRoute("/")).toBe(false);
    expect(isColyseusRoute("/assets/index-abc.js?x=1")).toBe(false);
  });

  it("keeps resolved paths inside the root", () => {
    const root = join(tmpdir(), "cb-root");
    expect(resolveStaticPath(root, "/assets/a.js")).toBe(join(root, "assets", "a.js"));
    expect(resolveStaticPath(root, "/../../etc/passwd")).toBe(join(root, "etc", "passwd"));
    expect(resolveStaticPath(root, "/%2e%2e/%2e%2e/secret")).toBe(join(root, "secret"));
    expect(resolveStaticPath(root, "/%E0%A4%A")).toBeNull();
  });
});

describe("server with staticDir", () => {
  let dir: string;
  let srv: BrawlServer;
  let base: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "cb-static-"));
    await writeFile(join(dir, "index.html"), "<!doctype html><title>cb</title>");
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "assets", "app.js"), "console.log(1)");
    srv = await startBrawlServer({
      port: 0,
      host: "127.0.0.1",
      codeSeed: 7,
      staticDir: dir,
      createWorld: () => new StubWorld(),
    });
    base = `127.0.0.1:${srv.port}`;
  });

  afterAll(async () => {
    await srv.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("serves index.html at / and for unknown paths", async () => {
    for (const path of ["/", "/some/route"]) {
      const res = await fetch(`http://${base}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toContain("<title>cb</title>");
    }
  });

  it("serves hashed assets with long-lived caching", async () => {
    const res = await fetch(`http://${base}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(await res.text()).toBe("console.log(1)");
  });

  it("gzips text assets when the client accepts it", async () => {
    const { request } = await import("node:http");
    const { gunzipSync } = await import("node:zlib");
    const [port] = base.split(":").slice(1);
    const { headers, body } = await new Promise<{ headers: Record<string, unknown>; body: Buffer }>((ok, fail) => {
      request({ host: "127.0.0.1", port: Number(port), path: "/assets/app.js", headers: { "accept-encoding": "gzip" } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => ok({ headers: res.headers, body: Buffer.concat(chunks) }));
      }).on("error", fail).end();
    });
    expect(headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(body).toString()).toBe("console.log(1)");
  });

  it("still answers the Colyseus healthcheck", async () => {
    const res = await fetch(`http://${base}/__healthcheck`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("OK");
  });

  it("matchmakes and joins a room over WebSocket on the same port", async () => {
    const c = await TestClient.create(`ws://${base}`);
    try {
      expect(c.room.roomId).toBeTruthy();
    } finally {
      await c.room.leave();
    }
  });
});
