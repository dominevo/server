import type {
  MediaAgeLimits,
  MediaAgeStep,
  MediaPersonAgeLimit,
  MediaTitleCounts,
} from '@dominevo/types'
import { UNREADABLE_LIMIT } from './age-limits.js'
import type { LibraryBrowser } from './library-browser.js'
import type { IndexedTitle } from './library-index.js'
import type { LibraryStore } from './library-store.js'
import type { DominevoUserRef } from './plex-users.js'

/** The administrator's side of the age limits. */
export interface AgeLimitAdmin {
  list(): Promise<MediaAgeLimits>
  set(userId: string, maxAge: MediaAgeStep | null): Promise<MediaPersonAgeLimit>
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
  const personOf = async (user: DominevoUserRef): Promise<MediaPersonAgeLimit> => {
    const person = { userId: user.id, username: user.username }
    const maxAge = await store.ageLimits.stored(user.id)
    if (maxAge === UNREADABLE_LIMIT)
      return { ...person, maxAge: null, unreadable: true, sees: null }
    const sees = countsOf(await browser.titlesFor(user.id))
    return { ...person, maxAge, unreadable: false, sees }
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
    set: async (userId, maxAge) => {
      const user = (await listUsers()).find((entry) => entry.id === userId)
      if (user === undefined) throw new Error(`unknown-user: ${userId}`)
      await store.ageLimits.set(userId, maxAge)
      store.logger.info('age limit set', { meta: { userId, maxAge } })
      return personOf(user)
    },
  }
}
