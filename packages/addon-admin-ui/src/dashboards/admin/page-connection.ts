/** The connection of this page to the hub, as the admin UI watches it. */
import { getConnectionHealthStore } from '../../lib/connection-health'
import type { DashboardConnection } from '../data/host'

interface Seen {
  readonly connected: boolean
  readonly since: number | null
}

let seen: Seen | null = null

const isConnected = (): boolean => getConnectionHealthStore().getSnapshot().kind === 'connected'

function look(): Seen {
  const connected = isConnected()
  if (seen === null) seen = { connected, since: null }
  else if (seen.connected !== connected) seen = { connected, since: Date.now() }
  return seen
}

export const pageConnection: DashboardConnection = {
  isConnected,
  subscribe: (changed) => {
    look()
    return getConnectionHealthStore().subscribe(() => {
      look()
      changed()
    })
  },
  since: () => look().since,
}
