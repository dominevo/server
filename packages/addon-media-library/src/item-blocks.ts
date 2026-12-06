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
      const byItem = new Map<string, string[]>()
      for (const row of await store.listBlocks()) {
        byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), row.userId])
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
      const applied = await store.setItemBlocks(itemId, userIds)
      return { itemId, userIds: [...applied] }
    },
  }
}
