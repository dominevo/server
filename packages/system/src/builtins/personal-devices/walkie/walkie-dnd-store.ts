import type { IScopedLogger } from '@dominevo/types'
import { z } from 'zod'
import type { PhoneMuteSettingsBackend } from '../notify/phone-mutes.js'

/** The per-device settings key (D865): it goes with the device, no removal hook needed. */
export const WALKIE_DND_KEY = 'walkieDnd'

export interface WalkieDndStoreDeps {
  readonly settings: PhoneMuteSettingsBackend
  readonly logger: IScopedLogger
}

/**
 * Each device's walkie do-not-disturb. A wake reads the in-memory mirror only (D49): a failed
 * read changes nothing, and the load says so. The mirror follows only a write that landed.
 */
export class WalkieDndStore {
  private readonly byDevice = new Map<number, boolean>()
  private readonly written = new Set<number>()
  /** True once a load ANSWERED: before that an empty mirror is not known, and is not "no do-not-disturb" (D49). */
  private loaded = false

  constructor(private readonly deps: WalkieDndStoreDeps) {}

  async load(): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const ids = await this.deps.settings.listDeviceStoreIds()
        const blobs = await this.deps.settings.readDeviceStoreBatch(ids)
        for (const [deviceId, blob] of blobs) {
          if (this.written.has(deviceId)) continue
          const parsed = z.boolean().safeParse(blob[WALKIE_DND_KEY])
          if (parsed.success) this.byDevice.set(deviceId, parsed.data)
        }
        this.loaded = true
        return
      } catch (err: unknown) {
        this.deps.logger.warn('walkie dnd not loaded', {
          meta: { attempt, error: err instanceof Error ? err.message : String(err) },
        })
      }
    }
  }

  /** The device was removed: its mirror goes (its stored blob goes with the device, D865). */
  forget(deviceId: number): void {
    this.byDevice.delete(deviceId)
    this.written.delete(deviceId)
  }

  hasOwn(deviceId: number): boolean {
    return this.byDevice.has(deviceId)
  }

  isDnd(deviceId: number): boolean {
    return this.byDevice.get(deviceId) ?? false
  }

  async set(deviceId: number, dnd: boolean): Promise<void> {
    await this.deps.settings.writeDeviceStore(deviceId, { [WALKIE_DND_KEY]: dnd })
    this.byDevice.set(deviceId, dnd)
    this.written.add(deviceId)
  }

  /**
   * A duplicate phone is folded into the survivor (planning#1301): its do-not-disturb moves when the
   * survivor has none of its own (the survivor's choice wins otherwise), and the duplicate keeps
   * none. A dry run only says what would happen.
   */
  async moveTo(
    from: number,
    to: number,
    dryRun: boolean,
  ): Promise<'none' | 'repointed' | 'merged'> {
    // Not known is not none: an unloaded mirror would let the duplicate's setting go with it.
    // The boot load is fire-and-forget and gives up, so the fold asks once more.
    if (!this.loaded) await this.load()
    if (!this.loaded) throw new Error('the walkie do-not-disturb mirror is not loaded yet')
    if (!this.byDevice.has(from)) return 'none'
    const outcome = this.byDevice.has(to) ? 'merged' : 'repointed'
    if (dryRun) return outcome
    if (outcome === 'repointed') await this.set(to, this.isDnd(from))
    await this.deps.settings.writeDeviceStore(from, { [WALKIE_DND_KEY]: undefined })
    this.forget(from)
    return outcome
  }
}
