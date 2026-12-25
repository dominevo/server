import type { MediaAgeLimits, MediaPersonAgeLimit, MediaTitleCounts } from '@dominevo/types'
import { type AgeLimitPatch, UNREADABLE_LIMIT } from './age-limits.js'
import type { LibraryBrowser } from './library-browser.js'
import type { IndexedTitle } from './library-index.js'
import type { LibraryStore } from './library-store.js'
import type { DominevoUserRef } from './plex-users.js'

/** The administrator's side of the age limits. */
export interface AgeLimitAdmin {
  list(): Promise<MediaAgeLimits>
  set(userId: string, patch: AgeLimitPatch): Promise<MediaPersonAgeLimit>
}

/** A title without a file is on nobody's shelves, so it is not counted as something they can see. */
function countsOf(titles: readonly IndexedTitle[]): MediaTitleCounts {
  const playable = titles.filter((title) => title.playable)
  return {
    movies: playable.filter((title) => title.kind === 'movie').length,
    series: playable.filter((title) => title.kind === 'series').length,
  }
}

export function createAgeLimitAdmin(
  store: LibraryStore,
  browser: LibraryBrowser,
  listUsers: () => Promise<readonly DominevoUserRef[]>,
): AgeLimitAdmin {
  /** How much `userId` can see, `null` when it cannot be counted: it only describes their limit. */
  const seenBy = async (userId: string): Promise<MediaTitleCounts | null> => {
    try {
      return countsOf(await browser.titlesFor(userId))
    } catch (error) {
      store.logger.warn('age limit answered without how much its person can see', {
        meta: { userId, error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }
  const personOf = async (user: DominevoUserRef): Promise<MediaPersonAgeLimit> => {
    const person = { userId: user.id, username: user.username }
    const limit = await store.ageLimits.stored(user.id)
    if (limit === UNREADABLE_LIMIT)
      return { ...person, maxAge: null, showUnrated: false, unreadable: true, sees: null }
    return { ...person, ...limit, unreadable: false, sees: await seenBy(user.id) }
  }
  return {
    list: async () => {
      const users = await listUsers()
      const people: MediaPersonAgeLimit[] = []
      for (const user of users) people.push(await personOf(user))
      const titles = await browser.allTitles()
      return {
        people: people.toSorted((a, b) => a.username.localeCompare(b.username)),
        unrated: countsOf(titles.filter((title) => title.age === null)),
      }
    },
    set: async (userId, patch) => {
      const user = (await listUsers()).find((entry) => entry.id === userId)
      if (user === undefined) throw new Error(`unknown-user: ${userId}`)
      const limit = await store.ageLimits.set(userId, patch)
      store.logger.info('age limit set', { meta: { userId, ...patch } })
      // Saving somebody's limit is also how a hidden-title row that shuts them out is removed. The limit
      // is stored by now: a removal that fails leaves them shut out, and `sees` says so.
      await store.clearUnreadableBlocks(userId).catch((error: unknown) => {
        store.logger.error('hidden-title rows that name no title could not be removed', {
          meta: { userId, error: error instanceof Error ? error.message : String(error) },
        })
      })
      // The write is what was asked and what is audited: it stands even when the count fails.
      return {
        userId: user.id,
        username: user.username,
        ...limit,
        unreadable: false,
        sees: await seenBy(user.id),
      }
    },
  }
}
