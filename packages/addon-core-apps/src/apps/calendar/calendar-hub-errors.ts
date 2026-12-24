/**
 * calendar-hub-errors — what a failed hub call says about itself, read from the error's own code. The words of an error are
 * for a person: nothing here looks at them.
 */

/** The code the hub's API gives a path it does not have: an older hub, without the capability the app asks for. */
const UNKNOWN_PROCEDURE = 'NOT_FOUND'

function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined
}

/** The code of a refused call. The client carries it on `data`, or on the error's `shape` when the answer was not unpacked. */
function hubErrorCode(error: unknown): string | null {
  const code =
    field(field(error, 'data'), 'code') ?? field(field(field(error, 'shape'), 'data'), 'code')
  return typeof code === 'string' ? code : null
}

/** Whether the hub answered that it has no such procedure. A capability whose provider is down has another code. */
export function isUnknownProcedure(error: unknown): boolean {
  return hubErrorCode(error) === UNKNOWN_PROCEDURE
}
