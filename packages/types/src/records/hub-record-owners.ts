/**
 * The record owners that are the hub itself, not an addon (planning#1668).
 *
 * The hub can open records only for an owner of this list (`AddonRegistryService.hubRecords` takes
 * nothing else), and the stale-data audit reads the same list: no addon list ever names these
 * owners, so without it their kinds would look like what a removed package left behind.
 */
export const HUB_RECORD_OWNERS = [
  'integration-registry',
  'cluster-agent',
  'device-tiles',
  'core-auth',
] as const

export type HubRecordOwner = (typeof HUB_RECORD_OWNERS)[number]

export interface HubRecordKindRef {
  readonly owner: HubRecordOwner
  readonly kind: string
}

/**
 * The one exception: kinds of the hub that it neither declares nor reads any more, whose rows stay
 * until an operator drops them. Named one by one, on purpose.
 */
export const HUB_RETIRED_RECORD_KINDS: readonly HubRecordKindRef[] = [
  // The share links from before the unified token (D895): a share link is a `credential-tokens` row.
  { owner: 'core-auth', kind: 'share-view-tokens' },
]

export function isHubRecordOwner(owner: string): owner is HubRecordOwner {
  return HUB_RECORD_OWNERS.some((known) => known === owner)
}

/** A kind of the hub that is never flagged as left behind and never dropped. */
export function isHubProtectedKind(ref: {
  readonly owner: string
  readonly kind: string
}): boolean {
  return (
    isHubRecordOwner(ref.owner) &&
    !HUB_RETIRED_RECORD_KINDS.some(({ owner, kind }) => owner === ref.owner && kind === ref.kind)
  )
}
