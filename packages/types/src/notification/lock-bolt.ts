/**
 * THE BOLT'S OWN WORD (D1308, planning#1702).
 *
 * A linked door contact replaces a lock's `state` with `door-open` (D984): a fact about the door,
 * which says nothing about the bolt. While it does, the hub serves the native word as `boltState`.
 *
 * `undefined` is never guessed (D393): the door reads open and nobody said how the bolt is, or the
 * two fields disagree. They disagree only between the native write and the composer's answer to
 * it, and the slice after that one settles it.
 *
 * Pure, RN-safe.
 */

const DOOR_OPEN = 'door-open'

function wordOf(slice: Readonly<Record<string, unknown>>, field: string): string | undefined {
  const raw = Object.entries(slice).find(([key]) => key === field)?.[1]
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined
}

/** What the bolt of a lock says in this `lock-control` slice, or `undefined` when it is not known. */
export function lockBoltWordOf(
  slice: Readonly<Record<string, unknown>> | null,
): string | undefined {
  if (slice === null) return undefined
  const state = wordOf(slice, 'state')
  const bolt = wordOf(slice, 'boltState')
  if (state === DOOR_OPEN) return bolt === DOOR_OPEN ? undefined : bolt
  return bolt === undefined || bolt === state ? state : undefined
}
