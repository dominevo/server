/**
 * How a `consumables` item reaches its band, whatever its form (D934): a wear part is judged at a
 * threshold, a supply or waste item on the provider's own verdict (or, for a supply that reports only
 * a level, on that level). One place for the system notifications and for every surface that lists
 * what is low, so the two can never disagree. Pure. No clock, no I/O.
 */
import { deriveConsumableBand, type NcConsumableReading } from './consumable-band.js'
import { deriveSupplyBand, type NcSupplyReading, supplyStatusFromLevel } from './supply-band.js'

/** What of an item the verdict is read from. `status` and `kind` are the slice's own words. */
export interface ConsumableFacts {
  readonly key: string
  readonly label?: string
  readonly level: number | null
  readonly status?: string | null
  readonly kind?: string | undefined
}

/** An item with no kind is a wear part: the only form there was before D915. */
export function isWearItem(item: Pick<ConsumableFacts, 'kind'>): boolean {
  return item.kind === undefined || item.kind === 'wear'
}

/** A wear part's verdict, narrowed to the two the wear band knows. */
export function wearStatusOf(status: string | null | undefined): NcConsumableReading['status'] {
  switch (status) {
    case 'replace':
    case 'low':
    case 'empty':
      return 'replace'
    case 'ok':
      return 'ok'
    default:
      return null
  }
}

/** A supply / waste item as the supply band reads it. An unknown word stays `null`. */
export function supplyReadingOf(item: ConsumableFacts): NcSupplyReading {
  const base: NcSupplyReading = {
    key: item.key,
    ...(item.label !== undefined ? { label: item.label } : {}),
    level: item.level,
    status: null,
  }
  const status = item.status ?? null
  if (item.kind === 'supply') {
    switch (status) {
      case 'low':
      case 'empty':
      case 'replace':
        return { ...base, status: 'low' }
      case 'ok':
      case 'full':
        return { ...base, status: 'ok' }
      case null: {
        const verdict = supplyStatusFromLevel(item.level)
        if (verdict === null) return base
        return { ...base, status: verdict === 'ok' ? 'ok' : 'low' }
      }
      default:
        return base
    }
  }
  if (item.kind === 'waste') {
    switch (status) {
      case 'full':
      case 'replace':
        return { ...base, status: 'full' }
      case 'ok':
      case 'low':
      case 'empty':
        return { ...base, status: 'ok' }
      default:
        return base
    }
  }
  return base
}

export interface ConsumableVerdictInput {
  readonly item: ConsumableFacts
  /** For wear parts only: a supply or waste item carries its own verdict. */
  readonly thresholdPercent: number
  /** The band an open episode at this threshold holds, for hysteresis. */
  readonly previous?: 'low' | 'normal' | undefined
}

/** The band of one item of any form; `null` = it told nothing, which is not `normal`. */
export function consumableVerdict({
  item,
  thresholdPercent,
  previous,
}: ConsumableVerdictInput): 'low' | 'full' | 'normal' | null {
  if (!isWearItem(item)) return deriveSupplyBand(supplyReadingOf(item))
  return deriveConsumableBand({
    reading: { level: item.level, status: wearStatusOf(item.status) },
    thresholdPercent,
    previous,
  })
}
