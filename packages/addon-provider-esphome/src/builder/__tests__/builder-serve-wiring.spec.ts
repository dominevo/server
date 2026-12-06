/**
 * What the addon asks the hub's data plane for, driven through the real `initialize` with a fake
 * `ctx.dataPlane`: a wrong `access`, a stray `share`, or a missing `websocket` would expose or
 * break the builder, and nothing else in the addon's specs would notice.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AddonContext,
  type AddonDataPlane,
  type AddonDataPlaneServeOptions,
  makeInMemoryRecords,
} from "@dominevo/types";
import { fakeAddonContext } from "@dominevo/types/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ESPHomeProviderAddon } from "../../addon.js";

const ADDON = "provider-esphome";

describe("the builder data plane the addon registers", () => {
  let dataDir: string;
  let served: AddonDataPlaneServeOptions[];

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "esp-wire-"));
    served = [];
  });
  afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

  async function boot(): Promise<ESPHomeProviderAddon> {
    const dataPlane: AddonDataPlane = {
      serve: async (options) => {
        served.push(options);
        return {
          baseUrl: "http://127.0.0.1:1",
          prefix: options.prefix,
          dispose: async () => undefined,
        };
      },
      proxy: async () => {
        throw new Error("the builder is served, not proxied to a URL");
      },
    };
    const base = fakeAddonContext({
      id: ADDON,
      settings: { listDeviceStoreIds: async () => [] },
    });
    const ctx: AddonContext = {
      ...base,
      dataDir,
      dataPlane,
      records: makeInMemoryRecords(ADDON).records,
    };
    const addon = new ESPHomeProviderAddon();
    await addon.initialize(ctx);
    return addon;
  }

  it("serves the builder to admins only, with WebSocket upgrades, frameable, and no share link", async () => {
    await boot();
    const options = served.find((s) => s.prefix === "builder");
    expect(options).toBeDefined();
    expect(options?.access).toBe("admin");
    expect(options?.share).toBeUndefined();
    expect(options?.frameable).toBe(true);
    expect(options?.websocket).toBe(true);
    expect(typeof options?.upgrade).toBe("function");
    expect(typeof options?.handler).toBe("function");
  });

  it("removes a secrets.yaml a crashed runner left behind, and keeps the config directory owner-only", async () => {
    const configDir = join(dataDir, "builder", "config");
    mkdirSync(configDir, { recursive: true, mode: 0o755 });
    writeFileSync(join(configDir, "secrets.yaml"), "wifi_password: stale\n");
    await boot();
    expect(existsSync(join(configDir, "secrets.yaml"))).toBe(false);
    expect(statSync(configDir).mode & 0o777).toBe(0o700);
  });
});
