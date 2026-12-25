import type { INotificationAudienceProvider } from '@dominevo/types'
import { isNotificationAudienceCaller } from '@dominevo/types'
import type { LibraryStore } from './library-store.js'

/**
 * Who may be told about a film, a series or an episode (planning#1589): the library's own rule,
 * asked by the notification centre before every send. No other caller gets an answer, because it
 * tells what is hidden from whom.
 */
export function createAudienceProvider(
  store: Pick<LibraryStore, 'whoMaySeeAll'>,
): INotificationAudienceProvider {
  return {
    whoMaySee: async (input) => {
      if (!isNotificationAudienceCaller(input)) {
        throw new Error('whoMaySee: only the notification centre may ask')
      }
      return { userIds: [...(await store.whoMaySeeAll(input.ids, input.userIds))] }
    },
  }
}
