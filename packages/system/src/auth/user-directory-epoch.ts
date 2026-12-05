/**
 * A counter that moves on every write to the user directory (create, update, disable, delete,
 * password reset). The credential verifier memoizes the user list and each user's live scopes for
 * seconds; an entry remembers the epoch it was read at and is dropped when the epoch has moved, so
 * a disabled or demoted user is refused on the NEXT request, not when the memo expires.
 *
 * Process-global (`Symbol.for`) like the hub-internal door: the writer (local-auth) and the reader
 * (the backend verifier) live in one hub process but may be bundled as separate copies of this
 * module. A writer in another process cannot move it; every user write happens in the hub.
 */
const KEY: unique symbol = Symbol.for('dominevo.user-directory.epoch')

interface EpochCell {
  value: number
}

function isCell(v: unknown): v is EpochCell {
  return typeof v === 'object' && v !== null && typeof Reflect.get(v, 'value') === 'number'
}

function cell(): EpochCell {
  const existing: unknown = Reflect.get(globalThis, KEY)
  if (isCell(existing)) return existing
  const created: EpochCell = { value: 0 }
  Reflect.set(globalThis, KEY, created)
  return created
}

/** The current epoch: compare it with the one a memo entry was read at. */
export function userDirectoryEpoch(): number {
  return cell().value
}

/** Record that the user directory changed: every memo read before now is stale. */
export function bumpUserDirectoryEpoch(): void {
  cell().value += 1
}
