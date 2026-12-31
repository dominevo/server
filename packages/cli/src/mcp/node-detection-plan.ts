/**
 * What switching a node's inference devices or its detection role does, worked out from what the
 * hub answered. Pure: `configure-node-detection.ts` reads and writes.
 *
 * The hub decides which device takes a camera and says why one does not (`exclusion`). This file
 * only carries that verdict over the asked change, and where the hub has given none (a device that
 * is off now) it says "not verified" instead of guessing.
 */
import { z } from 'zod'

export const DeviceRowSchema = z.looseObject({
  key: z.string(),
  backend: z.string(),
  device: z.string(),
  available: z.boolean(),
  enabled: z.boolean(),
  exclusion: z.string().nullable(),
  presence: z.string().optional(),
})
export type DeviceRow = z.infer<typeof DeviceRowSchema>

/** One stored device entry. Loose: the write replaces the whole map, so every field goes back. */
export const StoredDeviceSchema = z.looseObject({
  enabled: z.boolean(),
  steps: z.record(z.string(), z.looseObject({ jumpDeviceKey: z.string().optional() })).optional(),
})
export type StoredDevices = Readonly<Record<string, z.infer<typeof StoredDeviceSchema>>>

export type DeviceSwitches = Readonly<Record<string, boolean>>

/** Verdicts that hold whether or not the device is switched on. */
const CANNOT_DETECT: ReadonlySet<string> = new Set([
  'unavailable',
  'cannot-host-camera-root',
  'root-switched-off',
  'no-gpu-device',
])

/** A CPU pool only takes cameras while no accelerator of the node does (D215). */
export function isCpuClass(d: Pick<DeviceRow, 'backend' | 'device'>): boolean {
  return d.backend === 'cpu' || d.device === 'cpu'
}

export interface DetectingDevices {
  /** Devices the hub's own verdict says take cameras. */
  readonly certain: readonly string[]
  /** Switched on by this change: the hub only judges a device once it is on. */
  readonly unverified: readonly string[]
}

/** Which devices detect once `switches` is applied; with no switches, which detect now. */
export function detectingDevices(
  rows: readonly DeviceRow[],
  switches: DeviceSwitches = {},
): DetectingDevices {
  const on = rows.filter((d) => (switches[d.key] ?? d.enabled) && d.available)
  const judged = on.filter((d) => d.exclusion !== 'disabled')
  const able = judged.filter((d) => d.exclusion === null || !CANNOT_DETECT.has(d.exclusion))
  const accelerators = able.filter((d) => !isCpuClass(d))
  // An accelerator the hub would place a camera on, but whose pool is down, still holds the CPU back.
  const cpuHeldBack =
    accelerators.length > 0 || judged.some((d) => !isCpuClass(d) && d.exclusion === 'unavailable')
  return {
    certain: (cpuHeldBack ? accelerators : able).map((d) => d.key),
    unverified: on.filter((d) => d.exclusion === 'disabled').map((d) => d.key),
  }
}

/**
 * Whether a node whose role is on may be detecting, though no device of it is certain to: one that
 * is switched on but unusable or not reported can come back, and a node with every device off can
 * fall back on its CPU. An empty list says nothing about the node, so it may be detecting too.
 * Used only to refuse, never to count a node as detecting.
 */
export function mayDetect(rows: readonly DeviceRow[]): boolean {
  return rows.length === 0 || rows.some((d) => d.enabled || (isCpuClass(d) && d.available))
}

/** The whole map to store: what is stored now, with only the asked devices changed. */
export function mergedDevices(stored: StoredDevices, switches: DeviceSwitches): StoredDevices {
  const changed = Object.entries(switches).map(([key, enabled]) => [
    key,
    { ...stored[key], enabled },
  ])
  return { ...stored, ...Object.fromEntries(changed) }
}

/** A step sent by hand to a device this change switches off: the hub refuses that map. */
export function brokenStepTarget(stored: StoredDevices, switches: DeviceSwitches): string | null {
  for (const [key, entry] of Object.entries(mergedDevices(stored, switches))) {
    for (const [step, config] of Object.entries(entry.steps ?? {})) {
      const target = config.jumpDeviceKey
      if (target !== undefined && switches[target] === false) {
        return `the step "${step}" of ${key} is set to run on ${target}, so ${target} cannot be switched off; change that step in the admin UI first`
      }
    }
  }
  return null
}

/** Where a camera that leaves its node goes. */
export const OTHER_NODE = 'another node'

export interface NodeCamera {
  readonly deviceId: number
  readonly name: string
  /** Pinned to this node by hand: it waits rather than move. */
  readonly pinned: boolean
  /** The inference device it runs on now, or null when the hub did not say. */
  readonly deviceKey: string | null
}

export interface CameraEffect {
  readonly loseDetection: readonly { deviceId: number; name: string; why: string }[]
  readonly move: readonly { deviceId: number; name: string; to: string }[]
  readonly deviceUnknown: readonly { deviceId: number; name: string }[]
}

export interface EffectInput {
  readonly cameras: readonly NodeCamera[]
  readonly detectsBefore: boolean
  readonly after: DetectingDevices
  /** The detection role after the change. */
  readonly roleAfter: boolean
  /** Another node detects for certain. */
  readonly elsewhere: boolean
  readonly switchesDeviceOff: boolean
}

/** Which cameras of the node stop being detected, and which are served somewhere else. */
export function cameraEffect(input: EffectInput): CameraEffect {
  const none: CameraEffect = { loseDetection: [], move: [], deviceUnknown: [] }
  if (!input.detectsBefore) return none
  const ref = (c: NodeCamera) => ({ deviceId: c.deviceId, name: c.name })
  if (!input.roleAfter || input.after.certain.length === 0) {
    const stays = (c: NodeCamera) => c.pinned || !input.elsewhere
    return {
      ...none,
      loseDetection: input.cameras.filter(stays).map((c) => ({
        ...ref(c),
        why: !input.elsewhere
          ? 'no other node is known to detect'
          : 'it is pinned to this node, so it waits instead of moving',
      })),
      move: input.cameras.filter((c) => !stays(c)).map((c) => ({ ...ref(c), to: OTHER_NODE })),
    }
  }
  const held = new Set(input.after.certain)
  return {
    ...none,
    move: input.cameras
      .filter((c) => c.deviceKey !== null && !held.has(c.deviceKey))
      .map((c) => ({ ...ref(c), to: 'another inference device of this node' })),
    deviceUnknown: input.switchesDeviceOff
      ? input.cameras.filter((c) => c.deviceKey === null).map(ref)
      : [],
  }
}
