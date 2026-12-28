import { isReadChangeStamp, levelChangeStamp } from '@dominevo/types'
import type { MatterEndpointCap } from './matter-cluster-mapping.js'

/**
 * The change stamp of the level caps this addon writes. A Matter attribute carries no change
 * time, so a value that was READ (the priming report of a subscription, a refresh, the values
 * matter.js kept) keeps the stamp of an equal value and otherwise has an unknown one; only a
 * value the node PUSHED is a change that happens now. The rule itself is `levelChangeStamp`.
 */

interface LevelFields {
  readonly level: string
  readonly stamp: string
}

const LEVEL_FIELDS: ReadonlyMap<MatterEndpointCap, LevelFields> = new Map([
  ['lock-control', { level: 'state', stamp: 'lastChangedAt' }],
  ['contact', { level: 'entryOpen', stamp: 'lastChangedAt' }],
  ['flood', { level: 'flooded', stamp: 'lastChangedAt' }],
  ['smoke', { level: 'detected', stamp: 'lastChangedAt' }],
  ['carbon-monoxide', { level: 'detected', stamp: 'lastChangedAt' }],
  ['valve', { level: 'state', stamp: 'lastChangedAt' }],
  ['switch', { level: 'on', stamp: 'lastChangedAt' }],
  ['brightness', { level: 'level', stamp: 'lastChangedAt' }],
  // The last RISE: a clear carries no stamp and keeps the one before it.
  ['motion', { level: 'detected', stamp: 'lastDetectedAt' }],
])

type Slice = Readonly<Record<string, unknown>>

function stampOf(slice: Slice | undefined, fields: LevelFields): number {
  const stamp = slice?.[fields.stamp]
  return typeof stamp === 'number' && isReadChangeStamp(stamp) ? stamp : 0
}

export class MatterChangeStamps {
  /**
   * What a restart restored, until the first level of that cap arrives. Registering a cap
   * writes its placeholder over the restored slice, so it has to be remembered here.
   */
  private readonly restored = new Map<MatterEndpointCap, Slice>()

  constructor(private readonly sliceOf: (cap: MatterEndpointCap) => Slice | undefined) {}

  /** Call before the cap is registered. */
  remember(cap: MatterEndpointCap): void {
    const fields = LEVEL_FIELDS.get(cap)
    const slice = this.sliceOf(cap)
    if (fields === undefined || slice === undefined || stampOf(slice, fields) === 0) return
    this.restored.set(cap, slice)
  }

  /** The patch with its change stamp decided. `changedAt` is `null` for a value merely read. */
  stamp(
    cap: MatterEndpointCap,
    patch: Readonly<Record<string, unknown>>,
    changedAt: number | null,
  ): Readonly<Record<string, unknown>> {
    const fields = LEVEL_FIELDS.get(cap)
    if (fields === undefined || !(fields.level in patch)) return patch
    const prior = this.takePrior(cap, fields)
    if (!(fields.stamp in patch)) return patch
    const { at } = levelChangeStamp({
      sameLevel: prior?.[fields.level] === patch[fields.level],
      priorChangedAt: stampOf(prior, fields),
      changedAt,
    })
    return { ...patch, [fields.stamp]: at }
  }

  private takePrior(cap: MatterEndpointCap, fields: LevelFields): Slice | undefined {
    const current = this.sliceOf(cap)
    const restored = this.restored.get(cap)
    this.restored.delete(cap)
    // A command sent before the first reading is newer than what was restored.
    return restored !== undefined && stampOf(restored, fields) >= stampOf(current, fields)
      ? restored
      : current
  }
}
