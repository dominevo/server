import { type IScopedLogger, type MuteInput, type MuteReading, muteAt } from '@dominevo/types'
import { z } from 'zod'

/** The per-device settings key of a phone's mutes (D865): removed with the device, no hook needed. */
export const GROUP_MUTES_KEY = 'groupMutes'

/** What one muted scope stores: until when (epoch ms), or null for forever. Absent = not muted. */
const StoredMuteSchema = z.object({ until: z.number().nullable() })
const GroupMutesSchema = z.record(z.string(), StoredMuteSchema)
type GroupMutes = z.infer<typeof GroupMutesSchema>

/** The slice of `ctx.settings` the mutes persist through. */
export interface PhoneMuteSettingsBackend {
  readDeviceStoreBatch(
    deviceIds: readonly number[],
  ): Promise<ReadonlyMap<number, Record<string, unknown>>>
  listDeviceStoreIds(): Promise<readonly number[]>
  writeDeviceStore(deviceId: number, patch: Record<string, unknown>): Promise<void>
}

export interface PhoneMuteStoreDeps {
  readonly settings: PhoneMuteSettingsBackend
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** What a send reads of a phone's mutes: the reading of one scope, from memory. */
export interface PhoneMutes {
  readAt(deviceId: number, scopeId: string): MuteReading
}

/**
 * The mute of each phone, per scope (a group id or a category id). A send reads the in-memory
 * mirror only, so a failed read never drops a push (D49); the mirror is filled at boot and after
 * every write that landed, and a failed load keeps what is already there.
 */
export class PhoneMuteStore implements PhoneMutes {
  private readonly byDevice = new Map<number, GroupMutes>()

  constructor(private readonly deps: PhoneMuteStoreDeps) {}

  async load(): Promise<void> {
    try {
      const ids = await this.deps.settings.listDeviceStoreIds()
      const blobs = await this.deps.settings.readDeviceStoreBatch(ids)
      const next = new Map<number, GroupMutes>()
      for (const [deviceId, blob] of blobs) {
        const stored = blob[GROUP_MUTES_KEY]
        if (stored === undefined || stored === null) continue
        const parsed = GroupMutesSchema.safeParse(stored)
        if (parsed.success) next.set(deviceId, parsed.data)
        else {
          this.deps.logger.warn('phone mutes unreadable: this phone is treated as not muted', {
            tags: { deviceId },
            meta: { error: parsed.error.message },
          })
        }
      }
      this.byDevice.clear()
      for (const [deviceId, mutes] of next) this.byDevice.set(deviceId, mutes)
    } catch (err: unknown) {
      this.deps.logger.warn('phone mutes not loaded: keeping the ones in memory', {
        meta: { error: err instanceof Error ? err.message : String(err), kept: this.byDevice.size },
      })
    }
  }

  readAt(deviceId: number, scopeId: string): MuteReading {
    const entry = this.byDevice.get(deviceId)?.[scopeId]
    if (entry === undefined) return { muted: false, until: null }
    return muteAt({ muted: true, mutedUntil: entry.until }, this.deps.now())
  }

  /** Mute, snooze or unmute one scope; the mirror follows only a write that landed. */
  async set(deviceId: number, scopeId: string, input: MuteInput): Promise<MuteReading> {
    const now = this.deps.now()
    const kept: GroupMutes = {}
    for (const [id, entry] of Object.entries(this.byDevice.get(deviceId) ?? {})) {
      if (id !== scopeId && muteAt({ muted: true, mutedUntil: entry.until }, now).muted) {
        kept[id] = entry
      }
    }
    if (input.mode === 'forever') kept[scopeId] = { until: null }
    if (input.mode === 'until') kept[scopeId] = { until: input.until }
    await this.deps.settings.writeDeviceStore(deviceId, { [GROUP_MUTES_KEY]: kept })
    this.byDevice.set(deviceId, kept)
    return this.readAt(deviceId, scopeId)
  }
}
