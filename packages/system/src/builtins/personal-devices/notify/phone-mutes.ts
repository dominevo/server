import { type IScopedLogger, type MuteInput, type MuteReading, muteAt } from '@dominevo/types'
import { z } from 'zod'

/** The per-device settings key of a phone's mutes (D865): removed with the device, no hook needed. */
export const GROUP_MUTES_KEY = 'groupMutes'

/** What one muted scope stores: until when (epoch ms), or null for forever. Absent = not muted. */
const StoredMuteSchema = z.object({ until: z.number().nullable() })
const GroupMutesSchema = z.record(z.string(), StoredMuteSchema)

/** A phone's mutes by scope id; a Map, so a scope id is only ever a key (never a prototype member). */
type GroupMutes = ReadonlyMap<string, { readonly until: number | null }>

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
 * mirror only, so a failed read never drops a push (D49); the mirror is filled at boot (one retry)
 * and after every write that landed. A load never overwrites a device a `set` already wrote, and
 * writes of one phone run one after the other.
 */
export class PhoneMuteStore implements PhoneMutes {
  private readonly byDevice = new Map<number, GroupMutes>()
  /** Devices written by `set` since this store was made: a load that lands later does not replace them. */
  private readonly written = new Set<number>()
  private readonly chains = new Map<number, Promise<unknown>>()

  constructor(private readonly deps: PhoneMuteStoreDeps) {}

  /** Fill the mirror; one retry after a failure, each failure logged. */
  async load(): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await this.loadOnce()
        return
      } catch (err: unknown) {
        this.deps.logger.warn(
          attempt === 1
            ? 'phone mutes not loaded: retrying once'
            : 'phone mutes not loaded: keeping the ones in memory',
          {
            meta: {
              attempt,
              error: err instanceof Error ? err.message : String(err),
              kept: this.byDevice.size,
            },
          },
        )
      }
    }
  }

  private async loadOnce(): Promise<void> {
    const ids = await this.deps.settings.listDeviceStoreIds()
    const blobs = await this.deps.settings.readDeviceStoreBatch(ids)
    for (const [deviceId, blob] of blobs) {
      if (this.written.has(deviceId)) continue
      const stored = blob[GROUP_MUTES_KEY]
      if (stored === undefined || stored === null) {
        this.byDevice.delete(deviceId)
        continue
      }
      const parsed = GroupMutesSchema.safeParse(stored)
      if (parsed.success) {
        this.byDevice.set(deviceId, new Map(Object.entries(parsed.data)))
      } else {
        this.deps.logger.warn('phone mutes unreadable: this phone is treated as not muted', {
          tags: { deviceId },
          meta: { error: parsed.error.message },
        })
      }
    }
  }

  readAt(deviceId: number, scopeId: string): MuteReading {
    const entry = this.byDevice.get(deviceId)?.get(scopeId)
    if (entry === undefined) return { muted: false, until: null }
    return muteAt({ muted: true, mutedUntil: entry.until }, this.deps.now())
  }

  /** Mute, snooze or unmute one scope; the mirror follows only a write that landed. */
  set(deviceId: number, scopeId: string, input: MuteInput): Promise<MuteReading> {
    const previous = this.chains.get(deviceId) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(() => this.setNow(deviceId, scopeId, input))
    this.chains.set(deviceId, run)
    return run
  }

  private async setNow(deviceId: number, scopeId: string, input: MuteInput): Promise<MuteReading> {
    const now = this.deps.now()
    const kept = new Map<string, { readonly until: number | null }>()
    // Entries whose time has passed are dropped as the record is written.
    for (const [id, entry] of this.byDevice.get(deviceId) ?? []) {
      if (id !== scopeId && muteAt({ muted: true, mutedUntil: entry.until }, now).muted) {
        kept.set(id, entry)
      }
    }
    if (input.mode === 'forever') kept.set(scopeId, { until: null })
    if (input.mode === 'until') kept.set(scopeId, { until: input.until })
    await this.deps.settings.writeDeviceStore(deviceId, {
      [GROUP_MUTES_KEY]: Object.fromEntries(kept),
    })
    this.byDevice.set(deviceId, kept)
    this.written.add(deviceId)
    return this.readAt(deviceId, scopeId)
  }
}
