/**
 * What the `notification-send` door reads from the hub, as the centre is handed it (planning#1504).
 */
import type { Alert, ArtifactRow } from '@dominevo/types'
import type { NcAddonRosterEntry } from './addon-state.js'

export interface NcRaiseCentreDeps {
  /** The row of one hub artifact; `null` for an id the store does not hold. Throws when unread. */
  readonly describeArtifact: (artifactId: string) => Promise<ArtifactRow | null>
  /** The hub's addon roster: who is installed, under which name. */
  readonly listAddons: () => Promise<readonly NcAddonRosterEntry[]>
  /** Raise an administrator alert (an addon over its allowance). */
  readonly alert?: (alert: Alert) => Promise<void>
}
