/**
 * What a parent refuses of any call its child makes, whichever provider would answer it.
 *
 * - A capability only its door on the hub asks ({@link doorOnlyRefusal}).
 * - A `caller`, whatever the capability: WHO is asking is stated by the hub tRPC router, from the
 *   session, and an addon holds none. No method takes one from its callers
 *   (`no-wire-caller.spec.ts`), so no table of capabilities is asked, and one the hub does not know
 *   is treated the same.
 *
 * The mesh does the same for a call of another node (`stripForgedIdentity`, `$hub-cap-fwd`).
 */
import { doorOnlyRefusal } from '@dominevo/types/addon'

/** The named refusal; `reason` tells the two apart. */
export class ChildCallRefusedError extends Error {
  constructor(
    readonly reason: 'door-only' | 'caller-stated',
    message: string,
  ) {
    super(message)
    this.name = 'ChildCallRefusedError'
  }
}

const CALLER = 'caller'

/**
 * Asked of the DECODED arguments, always: they are what a provider reads. The bytes that travel on to a sibling are decoded there by the same codec.
 */
function statesCaller(input: unknown): boolean {
  return input !== null && typeof input === 'object' && Object.hasOwn(input, CALLER)
}

/** `args` answers the decoded arguments; it is asked for every call no door refuses. */
export function childCallRefusal(
  capName: string,
  method: string,
  args: () => unknown,
): ChildCallRefusedError | null {
  const doorOnly = doorOnlyRefusal(capName, method)
  if (doorOnly !== null) return new ChildCallRefusedError('door-only', doorOnly)
  if (!statesCaller(args())) return null
  return new ChildCallRefusedError(
    'caller-stated',
    `"${capName}.${method}": an addon does not say who is asking, only a signed-in session does`,
  )
}
