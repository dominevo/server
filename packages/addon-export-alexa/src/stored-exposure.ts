/**
 * The exposure a skill STORES, edited without its runtime: a disabled skill has
 * no runtime but still names devices, so a re-point or a removal reaches the
 * stored row (its next start reconciles Alexa with it).
 */
import { type RecordKindHandle, RevConflictError } from "@dominevo/types";
import type { SkillExportsBody } from "./skill-records.js";

export type StoredDevices = SkillExportsBody["devices"];

/** The exposure without `deviceId`. */
export function withoutStoredDevice(
  devices: StoredDevices,
  deviceId: number,
): StoredDevices {
  return devices.filter((entry) => entry.deviceId !== deviceId);
}

/**
 * `from` becomes `to`. A skill already exposing `to` just drops `from`
 * (`merged`), so a device is never exposed twice.
 */
export function movedStoredDevice(
  devices: StoredDevices,
  from: number,
  to: number,
): { readonly devices: StoredDevices; readonly merged: boolean } {
  const merged = devices.some((entry) => entry.deviceId === to);
  return {
    merged,
    devices: merged
      ? withoutStoredDevice(devices, from)
      : devices.map((entry) =>
          entry.deviceId === from ? { ...entry, deviceId: to } : entry,
        ),
  };
}

/**
 * Rewrite one skill's stored exposure. The write carries the revision it read, so an edit that
 * landed in between is refused (never overwritten) and said by name: the caller reports it and the
 * operator (or the deletion retry) runs it again (D49).
 */
export async function rewriteStoredExposure(
  handle: Pick<RecordKindHandle<SkillExportsBody>, "get" | "put">,
  instanceId: string,
  change: (devices: StoredDevices) => StoredDevices,
): Promise<void> {
  const row = await handle.get(instanceId);
  if (row === null)
    throw new Error(`skill ${instanceId} has no stored exposure`);
  try {
    await handle.put(
      {
        id: instanceId,
        data: { ...row.data, devices: change(row.data.devices) },
      },
      { ifRev: row.rev },
    );
  } catch (err: unknown) {
    if (err instanceof RevConflictError) {
      throw new Error(
        `the exposure of skill ${instanceId} changed while it was being rewritten — run it again`,
      );
    }
    throw err;
  }
}
