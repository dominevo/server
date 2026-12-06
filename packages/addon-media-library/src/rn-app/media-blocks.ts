/**
 * media-blocks — the pure half of "blocked for": the answers of the admin-only item-block actions,
 * the picker's draft, and the difference between "nothing is blocked" and "not answered yet".
 */
import { z } from 'zod'

export const MEDIA_ADDON_ID = 'media-library'

export const BlockUserSchema = z.object({ id: z.string(), username: z.string() })
export const ItemBlockSchema = z.object({
  itemId: z.string(),
  title: z.string(),
  kind: z.enum(['series', 'movie', 'episode']),
  users: z.array(BlockUserSchema),
})
export const ItemBlockListSchema = z.array(ItemBlockSchema)
export const BlockUserListSchema = z.array(BlockUserSchema)

export type BlockUser = z.infer<typeof BlockUserSchema>
export type ItemBlock = z.infer<typeof ItemBlockSchema>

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
