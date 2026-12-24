/**
 * Sends a command to the hub now, or not at all.
 *
 * The socket keeps what is asked while the hub is away and delivers it when the hub is back: an
 * "unlock" confirmed offline would run minutes later. So a command is refused when there is no
 * connection, and taken back when the connection goes or when no answer came in time.
 */
import { getConnectionHealthStore } from '../../lib/connection-health'

const COMMAND_DEADLINE_MS = 10_000

/** The hub is away: the command never left the page. */
export class CommandNotSent extends Error {
  override readonly name = 'CommandNotSent'
}

/** `send` must hand the signal to the call: the SDK takes a command not yet delivered back with it. */
export async function sendNow<T>(
  send: (signal: AbortSignal) => Promise<T>,
  deadlineMs = COMMAND_DEADLINE_MS,
): Promise<T> {
  const health = getConnectionHealthStore()
  const connected = (): boolean => health.getSnapshot().kind === 'connected'
  if (!connected()) throw new CommandNotSent('the hub is not connected')
  const taking = new AbortController()
  const deadline = setTimeout(() => taking.abort(), deadlineMs)
  const unsubscribe = health.subscribe(() => {
    if (!connected()) taking.abort()
  })
  try {
    return await send(taking.signal)
  } finally {
    clearTimeout(deadline)
    unsubscribe()
  }
}
