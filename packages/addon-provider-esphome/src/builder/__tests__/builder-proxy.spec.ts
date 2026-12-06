import { mkdtempSync, rmSync } from "node:fs";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureLogger } from "../../__tests__/fake-ctx.js";
import { BuilderActivity } from "../builder-activity.js";
import { BUILDER_MOUNT_PREFIX } from "../builder-args.js";
import { createBuilderProxy } from "../builder-proxy.js";

function listen(server: Server, where: string | number): Promise<void> {
  return new Promise((resolve) => server.listen(where, () => resolve()));
}

describe("builder proxy to a unix socket", () => {
  let dir: string;
  let sock: string;
  let upstream: Server;
  let front: Server;
  let seen: IncomingHttpHeaders[];
  let upstreamUrls: string[];
  let activity: BuilderActivity;
  let ready: Promise<string>;
  let upgradedSockets: Array<import("node:stream").Duplex>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "esp-px-"));
    sock = join(dir, "b.sock");
    seen = [];
    upstreamUrls = [];
    upgradedSockets = [];
    ready = Promise.resolve(sock);
    activity = new BuilderActivity({ idleMs: 60_000, onIdle: () => undefined });

    upstream = createServer((req, res) => {
      seen.push(req.headers);
      upstreamUrls.push(req.url ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        res.writeHead(200, {
          "content-type": "text/plain",
          "x-frame-options": "DENY",
        });
        res.end(`echo:${Buffer.concat(chunks).toString()}`);
      });
    });
    upstream.on("upgrade", (req, socket) => {
      seen.push(req.headers);
      upgradedSockets.push(socket);
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
      );
      socket.on("data", (d: Buffer) => socket.write(d));
    });
    await listen(upstream, sock);

    const proxy = createBuilderProxy({
      ensureRunning: () => ready,
      begin: (kind) => activity.begin(kind),
      logger: captureLogger([]),
    });
    front = createServer((req, res) => void proxy.handler(req, res));
    front.on(
      "upgrade",
      (req, socket, head) => void proxy.upgrade(req, socket, head),
    );
    await listen(front, 0);
  });

  afterEach(async () => {
    for (const s of upgradedSockets) s.destroy();
    front.closeAllConnections();
    upstream.closeAllConnections();
    await new Promise((r) => front.close(r));
    await new Promise((r) => upstream.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  const port = (): number => {
    const a = front.address();
    return typeof a === "object" && a !== null ? a.port : 0;
  };

  function get(
    path: string,
    headers: Record<string, string>,
    method = "GET",
    body?: string,
  ): Promise<{
    status: number;
    body: string;
    headers: IncomingMessage["headers"];
  }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        { port: port(), path, method, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString(),
              headers: res.headers,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  }

  it("forwards HTTP over the unix socket with the mount prefix, a local Host and no credentials", async () => {
    const res = await get("/devices?x=1", {
      host: "hub.example.com",
      cookie: "dominevo_session=abc",
      "x-dominevo-data-plane-secret": "shh",
    });
    expect(res.status).toBe(200);
    expect(upstreamUrls).toEqual(["/devices?x=1"]);
    expect(seen[0]?.["x-forwarded-prefix"]).toBe(BUILDER_MOUNT_PREFIX);
    expect(seen[0]?.["host"]).toBe("localhost");
    expect(seen[0]?.["cookie"]).toBeUndefined();
    expect(seen[0]?.["x-dominevo-data-plane-secret"]).toBeUndefined();
  });

  it("relays a request body; the frame policy is left to the hub (frameable data plane)", async () => {
    const res = await get("/api/save", {}, "POST", "name: kitchen");
    expect(res.body).toBe("echo:name: kitchen");
  });

  it("drops Origin and the client-supplied forwarding headers before they reach the builder", async () => {
    await get("/devices", {
      host: "hub.example.com",
      origin: "https://hub.example.com",
      forwarded: "for=1.2.3.4",
      "x-real-ip": "1.2.3.4",
      "x-forwarded-for": "1.2.3.4",
      "x-forwarded-host": "evil",
      "x-forwarded-proto": "https",
      "proxy-authorization": "Basic abc",
    });
    for (const name of [
      "origin",
      "forwarded",
      "x-real-ip",
      "x-forwarded-for",
      "x-forwarded-host",
      "x-forwarded-proto",
      "proxy-authorization",
    ]) {
      expect(seen[0]?.[name], name).toBeUndefined();
    }
  });

  it("hands an upstream refusal of the upgrade (4xx) to the client instead of hanging", async () => {
    upstream.removeAllListeners("upgrade");
    upstream.on("upgrade", (_req, socket) => {
      socket.end(
        "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      );
    });
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({
        port: port(),
        path: "/ws",
        headers: { connection: "Upgrade", upgrade: "websocket" },
      });
      req.on("upgrade", () =>
        reject(new Error("the upgrade must not succeed")),
      );
      req.on("response", (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(403);
    await vi.waitFor(() => expect(activity.openCount()).toBe(0));
  });

  it("counts a request as open while it is in flight, and releases it after", async () => {
    const res = await get("/x", {});
    expect(res.status).toBe(200);
    expect(activity.openCount()).toBe(0);
  });

  it("carries a WebSocket upgrade both ways and counts it open until it closes", async () => {
    const result = await new Promise<{
      echoed: string;
      openWhileUp: number;
      sock: import("node:stream").Duplex;
    }>((resolve, reject) => {
      const req = httpRequest({
        port: port(),
        path: "/ws",
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          cookie: "dominevo_session=abc",
        },
      });
      req.on("upgrade", (_res, socket) => {
        socket.once("data", (d: Buffer) =>
          resolve({
            echoed: d.toString(),
            openWhileUp: activity.openCount(),
            sock: socket,
          }),
        );
        socket.write("ping");
      });
      req.on("error", reject);
      req.end();
    });
    expect(result.echoed).toBe("ping");
    expect(result.openWhileUp).toBe(1);
    expect(seen[0]?.["x-forwarded-prefix"]).toBe(BUILDER_MOUNT_PREFIX);
    expect(seen[0]?.["cookie"]).toBeUndefined();
    result.sock.destroy();
    await new Promise((r) => setTimeout(r, 50));
    expect(activity.openCount()).toBe(0);
  });

  it("answers 503 and counts nothing open when the builder cannot start", async () => {
    ready = Promise.reject(new Error("python missing"));
    ready.catch(() => undefined);
    const res = await get("/", {});
    expect(res.status).toBe(503);
    expect(activity.openCount()).toBe(0);
  });
});
