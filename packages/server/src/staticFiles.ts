/**
 * Production hosting: serve the built client (packages/client/app/dist) from the same HTTP server
 * Colyseus listens on, so one origin (one Fly.io app) carries both the page and the WebSocket.
 *
 * Colyseus owns /matchmake/* and /__healthcheck; every other GET/HEAD is a static file, with
 * unknown paths falling back to index.html.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, posix, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
};

const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".wasm", ".svg", ".txt"]);
/** Gzipped bodies by file path. The built client never changes while the server runs. */
const gzipCache = new Map<string, Buffer>();

/** True when the request belongs to Colyseus rather than the static site. */
export function isColyseusRoute(url: string): boolean {
  const path = url.split("?")[0] ?? "/";
  return path.startsWith("/matchmake/") || path === "/__healthcheck";
}

/** Resolve a URL path to a file inside `root`, or null if it escapes the root. */
export function resolveStaticPath(root: string, url: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent((url.split("?")[0] ?? "/").split("#")[0] ?? "/");
  } catch {
    return null;
  }
  const rootAbs = resolve(root);
  // posix.normalize on a rooted path drops every leading "..", on any OS.
  const file = resolve(rootAbs, "." + posix.normalize("/" + path.replace(/\\/g, "/")));
  if (file !== rootAbs && !file.startsWith(rootAbs + sep)) return null;
  return file;
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const resolved = resolveStaticPath(root, req.url ?? "/");
  if (!resolved) {
    res.writeHead(400).end();
    return;
  }
  let file = resolved;
  if (!(await isFile(file))) file = join(resolved, "index.html");
  if (!(await isFile(file))) file = join(resolve(root), "index.html"); // SPA fallback
  if (!(await isFile(file))) {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  const ext = extname(file).toLowerCase();
  let body: Buffer = await readFile(file);
  const headers: Record<string, string | number> = { vary: "accept-encoding" };
  if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
    let gz = gzipCache.get(file);
    if (!gz) gzipCache.set(file, (gz = gzipSync(body)));
    body = gz;
    headers["content-encoding"] = "gzip";
  }
  // Vite puts content-hashed files under /assets/, so they can be cached forever.
  const cache = (req.url ?? "").startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, {
    ...headers,
    "content-type": MIME[ext] ?? "application/octet-stream",
    "content-length": body.length,
    "cache-control": cache,
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/**
 * An http.Server that answers static GET/HEAD requests itself and passes everything else
 * (matchmaking, healthcheck, WebSocket upgrades) on to the listeners Colyseus attaches.
 */
export function createStaticHttpServer(root: string): Server {
  const server = createServer();
  const emit = server.emit.bind(server) as (event: string, ...args: unknown[]) => boolean;
  server.emit = function (this: Server, event: string, ...args: unknown[]): boolean {
    if (event === "request") {
      const [req, res] = args as [IncomingMessage, ServerResponse];
      const method = req.method ?? "GET";
      if ((method === "GET" || method === "HEAD") && !isColyseusRoute(req.url ?? "/")) {
        serveStatic(root, req, res).catch(() => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        return true;
      }
    }
    return emit(event, ...args);
  } as Server["emit"];
  return server;
}
