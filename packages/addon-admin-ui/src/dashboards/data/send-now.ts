/**
 * Sends a command to the hub now, or not at all.
 *
 * An "unlock" pressed while the hub is away must not run minutes later. The SDK gives up what it
 * cannot send within its limit; a person who can already see that the hub is away is told at once,
 * and a command whose connection goes, or that nobody answers in time, is aborted. The SDK then
 * says which it was: `isHubNotConnectedError` never ran, `isCommandOutcomeUnknownError` may have.
 */
import { HubNotConnectedError } from '@dominevo/sdk'
import { getConnectionHealthStore } from '../../lib/connection-health'

const COMMAND_DEADLINE_MS = 10_000

/** `send` must hand the signal to the call: aborting it is how the SDK is told to give up. */
export async function sendNow<T>(
  send: (signal: AbortSignal) => Promise<T>,
  deadlineMs = COMMAND_DEADLINE_MS,
): Promise<T> {
  const health = getConnectionHealthStore()
  const connected = (): boolean => health.getSnapshot().kind === 'connected'
  if (!connected()) throw new HubNotConnectedError()
  const giving = new AbortController()
  const deadline = setTimeout(() => giving.abort(), deadlineMs)
  const unsubscribe = health.subscribe(() => {
    if (!connected()) giving.abort()
  })
  try {
    return await send(giving.signal)
  } finally {
    clearTimeout(deadline)
    unsubscribe()
  }
}
