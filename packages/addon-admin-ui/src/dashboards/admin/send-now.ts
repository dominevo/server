/** A command sent over the connection of this page: `send-over.ts` says what "now" promises. */
import { type SendNow, sendOver } from '../data/send-over'
import { pageConnection } from './page-connection'

export const sendNow: SendNow = (send, deadlineMs) => sendOver(pageConnection, send, deadlineMs)
