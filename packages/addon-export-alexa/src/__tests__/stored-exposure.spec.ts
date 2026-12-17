import { describe, expect, it } from "vitest";
import { makeInMemoryRecords } from "@dominevo/types";
import {
  movedStoredDevice,
  rewriteStoredExposure,
  withoutStoredDevice,
} from "../stored-exposure.js";
import { alexaSkillExportsKind, SKILL_EXPORTS_KIND_NAME } from "../skill-records.js";

const entry = (deviceId: number) => ({ deviceId, exposedAt: 1 });

describe("stored exposure of a skill that is not running", () => {
  it("moves the device onto the new id and keeps the rest", () => {
    const out = movedStoredDevice([entry(1), entry(2)], 1, 9);
    expect(out.merged).toBe(false);
    expect(out.devices.map((d) => d.deviceId)).toEqual([9, 2]);
  });

  it("a skill already exposing the target just drops the source", () => {
    const out = movedStoredDevice([entry(1), entry(9)], 1, 9);
    expect(out.merged).toBe(true);
    expect(out.devices.map((d) => d.deviceId)).toEqual([9]);
  });

  it("drops one device", () => {
    expect(
      withoutStoredDevice([entry(1), entry(2)], 1).map((d) => d.deviceId),
    ).toEqual([2]);
  });

  async function world() {
    const records = makeInMemoryRecords("export-alexa");
    await records.records.declare({ [SKILL_EXPORTS_KIND_NAME]: alexaSkillExportsKind });
    const handle = records.records.kind(alexaSkillExportsKind);
    await handle.put({
      id: "skill-a",
      data: { name: "Home", devices: [entry(1), entry(2)], actions: [] },
    });
    return handle;
  }

  it("reads the stored row, writes the moved membership and keeps the rest of the row", async () => {
    const handle = await world();
    await rewriteStoredExposure(
      handle,
      "skill-a",
      (d) => movedStoredDevice(d, 1, 9).devices,
    );
    const row = await handle.get("skill-a");
    expect(row?.data.devices.map((d) => d.deviceId)).toEqual([9, 2]);
    expect(row?.data.name).toBe("Home");
  });

  it("refuses a write whose row changed after it was read, and keeps the other edit", async () => {
    const handle = await world();
    const racing = {
      get: handle.get.bind(handle),
      put: async (...args: Parameters<typeof handle.put>) => {
        // The operator adds device 3 between this rewrite's read and its write.
        await handle.put({
          id: "skill-a",
          data: {
            name: "Home",
            devices: [entry(1), entry(2), entry(3)],
            actions: [],
          },
        });
        return handle.put(...args);
      },
    };
    await expect(
      rewriteStoredExposure(racing, "skill-a", (d) =>
        withoutStoredDevice(d, 1),
      ),
    ).rejects.toThrow(/changed while it was being rewritten/);
    expect(
      (await handle.get("skill-a"))?.data.devices.map((d) => d.deviceId),
    ).toEqual([1, 2, 3]);
  });

  it("a skill with no stored row is said, not created", async () => {
    const handle = await world();
    await expect(
      rewriteStoredExposure(handle, "nope", (d) => d),
    ).rejects.toThrow(/no stored exposure/);
  });
});
