/**
 * Why a found device cannot be added, as the hub says it on a scan hit or a proposal: another
 * addon already added it, or the integration it would go to is switched off. The hub refuses both
 * anyway; the page says so instead of offering a button that fails.
 *
 * Both fields are optional here because a hub older than this page sends neither: nothing is then
 * known to block the device, and it is offered as before.
 */
import type { DiscoveryAddedAs, DiscoveryTarget } from '@dominevo/types'

export interface OfferVerdict {
  readonly addedAs?: DiscoveryAddedAs | null | undefined
  readonly target?: DiscoveryTarget | undefined
}

export interface AddedBlock {
  readonly kind: 'added'
  readonly deviceId: number
  readonly name: string
  /** The name of the integration that holds it; null when it has none. */
  readonly integration: string | null
}

export interface OffBlock {
  readonly kind: 'off'
  /** The name of the integration that is off. */
  readonly name: string
}

export type OfferBlock = AddedBlock | OffBlock

export function offerBlockOf({ addedAs, target }: OfferVerdict): OfferBlock | null {
  if (addedAs != null) return { kind: 'added', ...addedAs }
  if (target?.kind === 'integration' && !target.enabled) return { kind: 'off', name: target.name }
  return null
}
