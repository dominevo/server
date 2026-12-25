import type { LibraryStore } from './library-store.js'
import type { DominevoUserRef } from './plex-users.js'
import type { mediaLibraryActions } from './custom-actions.js'
import { resolveItemText } from './item-text.js'
import type { z } from 'zod'

type Actions = typeof mediaLibraryActions
type Input<K extends keyof Actions> = z.infer<Actions[K]['input']>
type Output<K extends keyof Actions> = z.infer<Actions[K]['output']>

export interface ItemBlockHandlers {
  listItemBlocks(): Promise<Output<'listItemBlocks'>>
  listBlockableUsers(): Promise<Output<'listBlockableUsers'>>
  setItemBlocks(input: Input<'setItemBlocks'>): Promise<Output<'setItemBlocks'>>
}

/** The admin side of item blocks: who is blocked from what, and the replace of one item's set. */
export function createItemBlockHandlers(
  store: LibraryStore,
  listUsers: () => Promise<readonly DominevoUserRef[]>,
  serverLanguage: () => string,
): ItemBlockHandlers {
  return {
    listBlockableUsers: async () =>
      (await listUsers()).map((user) => ({ id: user.id, username: user.username })),
    listItemBlocks: async () => {
      const usernames = new Map((await listUsers()).map((user) => [user.id, user.username]))
      // A title hidden by a row that does not say from whom is listed too, with whoever is known.
      const byItem = new Map<string, string[]>()
      for (const { itemId, userId } of await store.listBlocks()) {
        if (itemId === null) continue
        byItem.set(itemId, [...(byItem.get(itemId) ?? []), ...(userId === null ? [] : [userId])])
      }
      const out: Output<'listItemBlocks'> = []
      for (const [itemId, userIds] of byItem) {
        const [item] = await store.queryItems({ where: { id: itemId }, limit: 1 })
        out.push({
          itemId,
          // An item the library no longer holds is still listed, by id, so the admin can clear it.
          title:
            item === undefined ? itemId : resolveItemText(item, undefined, serverLanguage()).title,
          kind: item?.kind ?? 'series',
          users: userIds.toSorted().map((id) => ({ id, username: usernames.get(id) ?? id })),
        })
      }
      return out.toSorted((a, b) => a.title.localeCompare(b.title))
    },
    setItemBlocks: async ({ itemId, userIds }) => {
      const known = new Set((await listUsers()).map((user) => user.id))
      const unknown = userIds.filter((userId) => !known.has(userId))
      if (unknown.length > 0) {
        // The screen sends back everybody it was told, a person whose account is gone included.
        const stored = (await store.listBlocks()).filter((row) => row.itemId === itemId)
        for (const userId of unknown)
          if (!stored.some((row) => row.userId === userId))
            throw new Error(`unknown-user: ${userId}`)
      }
      const applied = await store.setItemBlocks(itemId, userIds)
      return { itemId, userIds: [...applied] }
    },
  }
}
