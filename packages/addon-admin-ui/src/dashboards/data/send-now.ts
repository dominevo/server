/** A command sent over the connection of this page: `send-over.ts` says what "now" promises. */
import { getConnectionHealthStore } from '../../lib/connection-health'
import { type HubConnection, type SendNow, sendOver } from './send-over'

const PAGE: HubConnection = {
  isConnected: () => getConnectionHealthStore().getSnapshot().kind === 'connected',
  subscribe: (changed) => getConnectionHealthStore().subscribe(changed),
}

export const sendNow: SendNow = (send, deadlineMs) => sendOver(PAGE, send, deadlineMs)
