/**
 * The hub's one SharingStore, as a process slot (planning#946), and the
 * registration point for a kind's owner authority.
 *
 * local-auth creates the store and publishes it here; the code that OWNS a
 * resource kind (the device manager for `device`, the notification center for
 * `notification-target`) registers its `ownerOf` resolver through
 * {@link registerShareOwnerResolver}, and the enforcement points read grants
 * through {@link getSharingStore}. Registration works before or after the store
 * exists. A read when local-auth is not running is `null`: fail closed.
 */
import type { ShareResourceKind } from '@dominevo/types'
import type { ShareOwnerResolver, SharingStore } from './sharing-store.js'

let slot: SharingStore | null = null
const resolvers = new Map<ShareResourceKind, ShareOwnerResolver>()

export function publishSharingStore(store: SharingStore): void {
  slot = store
  for (const [kind, resolver] of resolvers) store.setOwnerResolver(kind, resolver)
}

export function clearSharingStore(store: SharingStore): void {
  if (slot === store) slot = null
}

/** The hub's SharingStore, or `null` when local-auth is not running. */
export function getSharingStore(): SharingStore | null {
  return slot
}

/** Register the owner authority of `kind`; a later registration replaces an earlier one. */
export function registerShareOwnerResolver(
  kind: ShareResourceKind,
  resolver: ShareOwnerResolver,
): void {
  resolvers.set(kind, resolver)
  slot?.setOwnerResolver(kind, resolver)
}
