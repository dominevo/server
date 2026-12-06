/**
 * media-blocks — the pure half of "blocked for": the answers of the admin-only item-block actions,
 * the picker's draft, and the difference between "nothing is blocked" and "not answered yet".
 */
export const MEDIA_ADDON_ID = 'media-library'

export interface BlockUser {
  readonly id: string
  readonly username: string
}
export interface ItemBlock {
  readonly itemId: string
  readonly title: string
  readonly kind: 'series' | 'movie' | 'episode'
  readonly users: readonly BlockUser[]
}

type Wire = Readonly<Record<string, unknown>>
const isWire = (v: unknown): v is Wire => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseUser(raw: unknown): BlockUser | null {
  if (!isWire(raw) || typeof raw.id !== 'string' || typeof raw.username !== 'string') return null
  return { id: raw.id, username: raw.username }
}

/** Every row must be well formed: `null` means a malformed answer (an error), never an empty list. */
function parseAll<T>(raw: unknown, one: (row: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(raw)) return null
  const out: T[] = []
  for (const row of raw) {
    const parsed = one(row)
    if (parsed === null) return null
    out.push(parsed)
  }
  return out
}

function parseBlock(raw: unknown): ItemBlock | null {
  if (!isWire(raw) || typeof raw.itemId !== 'string' || typeof raw.title !== 'string') return null
  const { kind } = raw
  if (kind !== 'series' && kind !== 'movie' && kind !== 'episode') return null
  const users = parseAll(raw.users, parseUser)
  return users === null ? null : { itemId: raw.itemId, title: raw.title, kind, users }
}

export const parseItemBlocks = (raw: unknown): readonly ItemBlock[] | null =>
  parseAll(raw, parseBlock)
export const parseBlockUsers = (raw: unknown): readonly BlockUser[] | null =>
  parseAll(raw, parseUser)

/** The write's echo: the item and the ids now blocked. */
export function parseSetAnswer(raw: unknown): true | null {
  return isWire(raw) && typeof raw.itemId === 'string' && Array.isArray(raw.userIds) ? true : null
}

/** The picker's draft: the ids ticked so far. A tap flips one; the order of ticking is not kept. */
export function toggleUser(selected: readonly string[], id: string): readonly string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
}

/** Whether the draft differs from what the hub holds (Save is offered only then). */
export function draftChanged(saved: readonly string[], draft: readonly string[]): boolean {
  if (saved.length !== draft.length) return true
  const set = new Set(saved)
  return draft.some((id) => !set.has(id))
}

/** The blocked usernames of one item, sorted for a stable label. */
export function blockedNames(users: readonly BlockUser[]): string {
  return users
    .map((u) => u.username)
    .sort((a, b) => a.localeCompare(b))
    .join(', ')
}

/** The ids of the users an item is blocked for, in a list of blocks (empty when it is not in it). */
export function blockedIdsOf(blocks: readonly ItemBlock[], itemId: string): readonly string[] {
  return blocks.find((b) => b.itemId === itemId)?.users.map((u) => u.id) ?? []
}

export interface BlocksQueryState {
  readonly data: readonly ItemBlock[] | undefined
  readonly isError: boolean
}

/** `loading` and `error` are never `empty`: an unanswered query says nothing about what is blocked. */
export type BlocksView = 'loading' | 'error' | 'empty' | 'list'

export function blocksView(q: BlocksQueryState): BlocksView {
  if (q.data !== undefined) return q.data.length === 0 ? 'empty' : 'list'
  return q.isError ? 'error' : 'loading'
}

/** A series or a movie may be blocked; an episode may not (the hub refuses it). */
export function isBlockableKind(kind: string): kind is 'series' | 'movie' {
  return kind === 'series' || kind === 'movie'
}
