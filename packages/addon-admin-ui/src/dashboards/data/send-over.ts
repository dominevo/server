/**
 * Sends a command to the hub now, or not at all.
 *
 * An "unlock" pressed while the hub is away must not run minutes later. The SDK gives up what it
 * cannot send within its limit; a person who can already see that the hub is away is told at once,
 * and a command whose connection goes, or that nobody answers in time, is aborted. The SDK then
 * says which it was: `isHubNotConnectedError` never ran, `isCommandOutcomeUnknownError` may have.
 */
import { HubNotConnectedError } from '@dominevo/sdk'

const COMMAND_DEADLINE_MS = 10_000

/** Whether the hub is there, as the app that sends knows it. */
export interface HubConnection {
  readonly isConnected: () => boolean
  /** Told at every change; answers how to stop. */
  readonly subscribe: (changed: () => void) => () => void
}

/** `send` must hand the signal to the call: aborting it is how the SDK is told to give up. */
export type SendNow = <T>(
  send: (signal: AbortSignal) => Promise<T>,
  deadlineMs?: number,
) => Promise<T>

export async function sendOver<T>(
  hub: HubConnection,
  send: (signal: AbortSignal) => Promise<T>,
  deadlineMs = COMMAND_DEADLINE_MS,
): Promise<T> {
  if (!hub.isConnected()) throw new HubNotConnectedError()
  const giving = new AbortController()
  const deadline = setTimeout(() => giving.abort(), deadlineMs)
  const unsubscribe = hub.subscribe(() => {
    if (!hub.isConnected()) giving.abort()
  })
  try {
    return await send(giving.signal)
  } finally {
    clearTimeout(deadline)
    unsubscribe()
  }
}
