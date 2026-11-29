/**
 * How a mesh node's availability reads. `online` is `null` when the provider does not know:
 * that is "unknown" everywhere (table, map, detail), never offline and never online.
 */
import type { StatusBadgeStatus } from '@dominevo/ui-library'

export type MeshNodeAvailability = 'online' | 'offline' | 'unknown'

export function availabilityOf(online: boolean | null): MeshNodeAvailability {
  if (online === null) return 'unknown'
  return online ? 'online' : 'offline'
}

export function statusOf(online: boolean | null): StatusBadgeStatus {
  return availabilityOf(online)
}
