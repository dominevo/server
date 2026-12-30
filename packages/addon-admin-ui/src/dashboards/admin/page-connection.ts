/** The connection of this page to the hub, as the admin UI watches it. */
import { getConnectionHealthStore } from '../../lib/connection-health'
import type { HubConnection } from '../data/send-over'

export const pageConnection: HubConnection = {
  isConnected: () => getConnectionHealthStore().getSnapshot().kind === 'connected',
  subscribe: (changed) => getConnectionHealthStore().subscribe(changed),
}
