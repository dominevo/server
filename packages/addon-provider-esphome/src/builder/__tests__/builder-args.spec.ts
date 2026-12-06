import { describe, expect, it } from "vitest";
import {
  BUILDER_MOUNT_PREFIX,
  buildBuilderArgs,
  buildBuilderEnv,
  buildUpstreamHeaders,
} from "../builder-args.js";

describe("buildBuilderArgs", () => {
  const args = buildBuilderArgs({
    configDir: "/d/config",
    socketPath: "/d/run/b.sock",
  });

  it("listens on a unix socket, with the config directory first", () => {
    expect(args[0]).toBe("/d/config");
    const at = args.indexOf("--socket");
    expect(at).toBeGreaterThan(0);
    expect(args[at + 1]).toBe("/d/run/b.sock");
  });

  it("never opens a TCP listener or a second site", () => {
    for (const forbidden of [
      "--address",
      "--port",
      "--host",
      "--ingress-port",
      "--ingress-host",
    ]) {
      expect(args).not.toContain(forbidden);
    }
    expect(args).not.toContain("--remote-build-port");
  });

  it("never opts out of the host check with a wildcard", () => {
    expect(args.join(" ")).not.toContain("*");
  });

  it("never puts a credential on the command line", () => {
    expect(args).not.toContain("--password");
    expect(args).not.toContain("--username");
  });
});

describe("buildUpstreamHeaders", () => {
  const headers = buildUpstreamHeaders({
    host: "hub.example.com:4443",
    cookie: "dominevo_session=abc",
    authorization: "Bearer abc",
    "x-dominevo-data-plane-secret": "listener-secret",
    "x-dominevo-principal": "admin",
    "x-forwarded-prefix": "/evil",
    "x-ingress-path": "/evil",
    origin: "https://hub.example.com",
    forwarded: "for=1.2.3.4",
    "x-real-ip": "1.2.3.4",
    "x-forwarded-for": "1.2.3.4",
    "proxy-authorization": "Basic abc",
    accept: "text/html",
    upgrade: "websocket",
  });

  it("tells the builder where it is mounted so the SPA base resolves under the mount", () => {
    expect(headers["x-forwarded-prefix"]).toBe(BUILDER_MOUNT_PREFIX);
    expect(BUILDER_MOUNT_PREFIX).toBe("/addon/provider-esphome/builder");
  });

  it("does not let a client choose the base: the ingress header is dropped", () => {
    expect(headers["x-ingress-path"]).toBeUndefined();
  });

  it("sends a Host the builder accepts", () => {
    expect(headers["host"]).toBe("localhost");
  });

  it("keeps the hub session and listener secret away from the child", () => {
    expect(headers["cookie"]).toBeUndefined();
    expect(headers["authorization"]).toBeUndefined();
    expect(
      Object.keys(headers).filter((k) => k.startsWith("x-dominevo-")),
    ).toEqual([]);
  });

  it("drops Origin: upstream refuses an Origin that is not its own Host, and the hub checked it", () => {
    expect(headers["origin"]).toBeUndefined();
  });

  it("drops every client-supplied forwarding and proxy credential header", () => {
    for (const name of [
      "forwarded",
      "x-real-ip",
      "x-forwarded-for",
      "proxy-authorization",
    ]) {
      expect(headers[name], name).toBeUndefined();
    }
  });

  it("keeps what the exchange needs", () => {
    expect(headers["accept"]).toBe("text/html");
    expect(headers["upgrade"]).toBe("websocket");
  });
});

describe("buildBuilderEnv", () => {
  const env = buildBuilderEnv(
    {
      PATH: "/usr/bin:/bin",
      HOME: "/home/x",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      TZ: "UTC",
      DOMINEVO_SECRET_KEY: "nope",
      AWS_SECRET_ACCESS_KEY: "nope",
      NODE_OPTIONS: "--inspect",
      PLATFORMIO_CORE_DIR: "/elsewhere",
    },
    { binDir: "/envs/1/bin", platformioDir: "/d/platformio" },
  );

  it("keeps what a toolchain needs", () => {
    expect(env["HOME"]).toBe("/home/x");
    expect(env["LANG"]).toBe("en_US.UTF-8");
    expect(env["LC_ALL"]).toBe("C");
    expect(env["TZ"]).toBe("UTC");
  });

  it("passes no other hub variable to the child", () => {
    expect(env["DOMINEVO_SECRET_KEY"]).toBeUndefined();
    expect(env["AWS_SECRET_ACCESS_KEY"]).toBeUndefined();
    expect(env["NODE_OPTIONS"]).toBeUndefined();
  });

  it("puts the venv first on PATH and pins the platformio directory", () => {
    expect(env["PATH"]?.startsWith("/envs/1/bin")).toBe(true);
    expect(env["PATH"]).toContain("/usr/bin");
    expect(env["PLATFORMIO_CORE_DIR"]).toBe("/d/platformio");
    expect(env["PYTHONUNBUFFERED"]).toBe("1");
  });
});
