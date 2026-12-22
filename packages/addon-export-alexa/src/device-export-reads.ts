/**
 * The READ half of `device-export` across skills: an absent `instanceId` is the whole addon
 * (linked if any skill is, distinct devices, the default skill's setup), a named one is that
 * skill, and a named id nobody serves is the typed refusal. No skill, no id: unlinked and empty.
 * A WRITE never comes through here: it names its skill.
 */
import {
  deviceExportStatusInstanceOf,
  ExportInstanceUnknownError,
  type ExposedEntity,
  type IDeviceExportProvider,
} from '@dominevo/types'

type ExportSetup = NonNullable<
  NonNullable<Awaited<ReturnType<IDeviceExportProvider['getStatus']>>>['setup']
>

/** What a read needs from one running skill. */
export interface ReadableSkill {
  readonly instanceId: string
  readonly exposedDevices: readonly { readonly deviceId: number }[]
  isLinked(): boolean
  pushStatus(): 'ok' | 'paused'
  buildSetupBlock(): Promise<ExportSetup>
  exposedNameOf(deviceId: number): Promise<string | null>
  reconcileScenes(): Promise<void>
  listScenes(): readonly ExposedEntity[]
}

/** The skills a read names: the one asked for, or all of them (the default first). */
export function skillsForRead<R extends { readonly instanceId: string }>(
  addon: string,
  ordered: readonly R[],
  instanceId: string | undefined,
): readonly R[] {
  if (instanceId === undefined) return ordered
  const own = ordered.find((r) => r.instanceId === instanceId)
  if (own === undefined) throw new ExportInstanceUnknownError(addon, instanceId)
  return [own]
}

export type DeviceExportReads = Required<
  Pick<
    IDeviceExportProvider,
    'getStatus' | 'listSupportedDeviceKinds' | 'listExposedDevices' | 'listExposedEntities'
  >
>

/**
 * The read methods of the provider. `skills` is the RUNNING skills, the default first: a
 * disabled skill is not in it, so it is not part of an aggregate.
 */
export function createDeviceExportReads(
  addon: string,
  skills: () => readonly ReadableSkill[],
  supportedKinds: readonly string[],
): DeviceExportReads {
  return {
    getStatus: async (input) => {
      const named = skillsForRead(addon, skills(), deviceExportStatusInstanceOf(input))
      const first = named[0]
      if (first === undefined) return { linkState: 'unlinked', exposedDeviceCount: 0 }
      const devices = new Set(named.flatMap((s) => s.exposedDevices.map((e) => e.deviceId)))
      return {
        linkState: named.some((s) => s.isLinked()) ? 'linked' : 'unlinked',
        push: first.pushStatus(),
        exposedDeviceCount: devices.size,
        setup: await first.buildSetupBlock(),
      }
    },
    listSupportedDeviceKinds: async ({ instanceId }) => {
      skillsForRead(addon, skills(), instanceId)
      return [...supportedKinds]
    },
    // Distinct devices over the skills; the name is the first skill's that names the device.
    listExposedDevices: async ({ instanceId }) => {
      const seen = new Set<number>()
      const out = []
      for (const skill of skillsForRead(addon, skills(), instanceId)) {
        for (const entry of skill.exposedDevices) {
          if (seen.has(entry.deviceId)) continue
          seen.add(entry.deviceId)
          const exposedName = await skill.exposedNameOf(entry.deviceId)
          out.push({
            deviceId: String(entry.deviceId),
            ...(exposedName !== null ? { exposedName } : {}),
          })
        }
      }
      return out
    },
    listExposedEntities: async ({ instanceId }) => {
      const seen = new Set<string>()
      const out: ExposedEntity[] = []
      for (const skill of skillsForRead(addon, skills(), instanceId)) {
        await skill.reconcileScenes()
        const entities: readonly ExposedEntity[] = [
          ...skill.exposedDevices.map((e) => ({
            entity: { kind: 'device' as const, deviceId: String(e.deviceId) },
          })),
          ...skill.listScenes(),
        ]
        for (const entity of entities) {
          const key = JSON.stringify(entity.entity)
          if (seen.has(key)) continue
          seen.add(key)
          out.push(entity)
        }
      }
      return out
    },
  }
}
