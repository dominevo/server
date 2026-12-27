import type { INotificationAudienceProvider } from '@dominevo/types'
import { isNotificationAudienceCaller } from '@dominevo/types'
import type { LibraryStore } from './library-store.js'
import {
  type ReleaseAudienceDeps,
  releaseSubjectRef,
  whoMaySeeReleases,
} from './notifications/releases/release-audience.js'

/**
 * Who may be told about a film, a series, an episode (planning#1589) or a title that is followed and
 * may not be in the library yet (planning#1661): the library's own rule, asked by the notification
 * centre before every send. No other caller gets an answer, because it
 * tells what is hidden from whom.
 */
export interface AudienceProviderDeps extends ReleaseAudienceDeps {
  readonly store: Pick<LibraryStore, 'whoMaySeeAll' | 'titleRuleFor'>
}

export function createAudienceProvider(deps: AudienceProviderDeps): INotificationAudienceProvider {
  return {
    whoMaySee: async (input) => {
      if (!isNotificationAudienceCaller(input)) {
        throw new Error('whoMaySee: only the notification centre may ask')
      }
      const followed = input.ids.flatMap((id) => releaseSubjectRef(id) ?? [])
      const held = input.ids.filter((id) => releaseSubjectRef(id) === null)
      const ofHeld =
        held.length === 0 ? input.userIds : await deps.store.whoMaySeeAll(held, input.userIds)
      if (followed.length === 0 || ofHeld.length === 0) return { userIds: [...ofHeld] }
      return { userIds: [...(await whoMaySeeReleases(deps, followed, ofHeld))] }
    },
  }
}
