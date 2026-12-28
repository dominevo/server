import { isReadChangeStamp, levelChangeStamp } from '@dominevo/types'
import type { MatterEndpointCap } from './matter-cluster-mapping.js'
import type { CachedAttribute } from './matter-gateway.js'

/**
 * The change stamp of the level caps this addon writes. A Matter attribute carries no change
 * time. The first value this process READS keeps the stamp of an equal restored one and
 * otherwise has an unknown one. A different value after that is a change this process saw, pushed
 * or read: its moment lies between two readings, and the stamp is the later one, so the alarm
 * hears it. The gateway decides which it is (`changedAt`); the rule itself is `levelChangeStamp`.
 *
 * What matter.js kept on disk is not a reading: it is shown with the placeholder stamp `0`, which
 * no consumer takes for a state, until the node confirms or replaces it.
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

  /** The patch with its change stamp decided, or `null` when the slice must not take it. */
  stamp(
    cap: MatterEndpointCap,
    patch: Readonly<Record<string, unknown>>,
    { changedAt, confirmed }: Pick<CachedAttribute, 'changedAt' | 'confirmed'>,
  ): Readonly<Record<string, unknown>> | null {
    const fields = LEVEL_FIELDS.get(cap)
    if (fields === undefined || !(fields.level in patch)) return patch
    if (!confirmed) return this.unconfirmed(cap, patch, fields)
    const prior = this.takePrior(cap, fields)
    if (!(fields.stamp in patch)) return patch
    const { at } = levelChangeStamp({
      sameLevel: prior?.[fields.level] === patch[fields.level],
      priorChangedAt: stampOf(prior, fields),
      changedAt,
    })
    return { ...patch, [fields.stamp]: at }
  }

  private unconfirmed(cap: MatterEndpointCap, patch: Slice, fields: LevelFields): Slice | null {
    // Motion's stamp is the last rise, not a sign that the level was read: it has no placeholder.
    if (fields.stamp !== 'lastChangedAt') return null
    if (stampOf(this.sliceOf(cap), fields) !== 0) return null
    return { ...patch, [fields.stamp]: 0 }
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
