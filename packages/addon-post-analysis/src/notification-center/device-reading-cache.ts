/**
 * The device slices the `deviceReading` rule gate reads (planning#1145 slice 6).
 *
 * Same contract as {@link NcDeviceStateCache}, for the same reasons: the gate
 * runs on the persist hook, per event, so it cannot do I/O. It reads this cache
 * with no await; the cache is refreshed on the 30 s reload tick, and `note()`
 * takes the dwell watch's own fresh read.
 *
 *  - A COLD cache answers `null` ("could not read") and `null` never passes.
 *  - A device whose read FAILED keeps its previous slices, but they age out past
 *    {@link MAX_AGE_MS}: one transient error must not un-gate everything, and a
 *    sustained one must not keep the gate open.
 *  - The answer itself is `readingGateOf`'s: a missing or null field, or a slice
 *    whose own `lastFetchedAt` is older than the stale window, is `null` too.
 */

import {
  type IScopedLogger,
  type NcDeviceReadingCondition,
  type NcReadingSlices,
  readingGateOf,
  readingValueOf,
} from '@dominevo/types'
import { MAX_AGE_MS } from './device-state-cache.js'

export interface NcDeviceReadingCacheDeps {
  readonly logger: IScopedLogger
  /** A device's runtime slices; `null` = the read FAILED (D393). Absent = never readable here. */
  readonly readSlices?: (deviceId: number) => Promise<NcReadingSlices | null>
  readonly now?: () => number
}

interface Entry {
  readonly slices: NcReadingSlices
  readonly at: number
}

/** What the cache can say about a gate with no I/O: the verdict and the number behind it. */
export interface NcReadingPeek {
  /** `null` = cannot say (cold, aged out, unreadable field) — never `false` (D393). */
  readonly verdict: boolean | null
  readonly value: number | null
}

export class NcDeviceReadingCache {
  private readonly entries = new Map<number, Entry>()
  private ids: readonly number[] = []
  private readonly now: () => number

  constructor(private readonly deps: NcDeviceReadingCacheDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  setWatched(ids: readonly number[]): void {
    this.ids = [...new Set(ids)].sort((a, b) => a - b)
    for (const id of [...this.entries.keys()]) if (!this.ids.includes(id)) this.entries.delete(id)
  }

  watched(): readonly number[] {
    return this.ids
  }

  /** A fresh read taken elsewhere in this process (the dwell watch's). */
  note(deviceId: number, slices: NcReadingSlices): void {
    this.entries.set(deviceId, { slices, at: this.now() })
  }

  /** Hot-path read. No I/O. `null` = cannot say. */
  gateOf(condition: NcDeviceReadingCondition): boolean | null {
    const now = this.now()
    const entry = this.entries.get(condition.deviceId)
    if (entry === undefined || now - entry.at > MAX_AGE_MS) return null
    return readingGateOf(condition, entry.slices, now)
  }

  /**
   * The cached verdict AND value of a gate, for a status line. No I/O, moves nothing:
   * same age rule as {@link gateOf}. Cold or aged out = both `null`.
   */
  peek(condition: NcDeviceReadingCondition): NcReadingPeek {
    const now = this.now()
    const entry = this.entries.get(condition.deviceId)
    if (entry === undefined || now - entry.at > MAX_AGE_MS) return { verdict: null, value: null }
    return {
      verdict: readingGateOf(condition, entry.slices, now),
      value: readingValueOf(condition, entry.slices, now),
    }
  }

  /**
   * ONE fresh read of the gate, for the rule tester: the verdict the engine
   * would reach right now. `null` = could not judge (read failed, thrown,
   * unwired, stale or missing field) — never `false` (D393). The read is
   * handed to the cache so the engine's verdict on the test event agrees.
   */
  async readFresh(condition: NcDeviceReadingCondition): Promise<boolean | null> {
    const read = this.deps.readSlices
    if (read === undefined) return null
    try {
      const slices = await read(condition.deviceId)
      if (slices === null) return null
      this.note(condition.deviceId, slices)
      return readingGateOf(condition, slices, this.now())
    } catch (err: unknown) {
      this.deps.logger.warn('device-reading gate: the fresh read threw', {
        tags: { deviceId: condition.deviceId },
        meta: { error: String(err) },
      })
      return null
    }
  }

  /** Re-read every watched device. Never throws. */
  async refresh(): Promise<void> {
    const read = this.deps.readSlices
    if (read === undefined || this.ids.length === 0) return
    await Promise.all(
      this.ids.map(async (id) => {
        try {
          const slices = await read(id)
          if (slices === null) {
            this.deps.logger.info('device-reading gate: the read failed, keeping the last one', {
              tags: { deviceId: id },
            })
            return
          }
          this.note(id, slices)
        } catch (err: unknown) {
          this.deps.logger.warn('device-reading refresh failed', {
            tags: { deviceId: id },
            meta: { error: String(err) },
          })
        }
      }),
    )
  }
}
