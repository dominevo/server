/**
 * The hub's tunnels forward to it on 127.0.0.1 (D1276). A hub bound to one
 * address of the machine does not answer there, so its tunnels reach nothing.
 */
import { createCidrMatcher } from '@dominevo/server/system'

const NAMES_THAT_ANSWER: ReadonlySet<string> = new Set(['', '*', 'localhost'])
const ADDRESSES_THAT_ANSWER = createCidrMatcher(['0.0.0.0/32', '::/128', '127.0.0.0/8', '::1/128'])

/** What to log for this bind host; `null` for a wildcard or loopback one. */
export function tunnelBindNotice(host: string): string | null {
  if (NAMES_THAT_ANSWER.has(host) || ADDRESSES_THAT_ANSWER.contains(host)) return null
  return (
    `The hub listens only on ${host}, and its tunnels reach it on 127.0.0.1, where this bind ` +
    'address does not answer: remote access through a tunnel does not work. Unset DOMINEVO_HOST ' +
    'to listen on every address.'
  )
}
