/** The release notifications: the pieces wired together for Media's own notifications. */
import type {
  INotificationSourceProvider,
  IScopedLogger,
  Locale,
  NotificationSendDoor,
  NotificationTargetsRead,
  RecordsAccess,
} from '@dominevo/types'
import type { FollowService } from '../../follow-service.js'
import type { LibraryStore } from '../../library-store.js'
import type { MediaPerson } from '../people.js'
import { type PosterDeps, ReadyPosters } from '../posters.js'
import { releaseRecordKinds } from './record-kinds.js'
import { releaseSubjectRef, whoMaySeeReleases } from './release-audience.js'
import { ReleasePosters } from './release-posters.js'
import { ReleaseProducer } from './release-producer.js'
import { createReleaseRuleSource } from './release-source.js'
import { ReleaseRuleStore } from './release-store.js'

const POSTER_OWNER_KIND = 'release-poster'

export interface ReleaseNotificationsDeps {
  readonly records: Pick<RecordsAccess, 'kind'>
  readonly store: Pick<LibraryStore, 'titleRuleFor' | 'accessVersion'>
  readonly follows: Pick<FollowService, 'heldCalendar' | 'copiesOf'>
  /** The titles that person is never told about. */
  readonly stoppedBy: (userId: string) => Promise<readonly string[]>
  readonly posters: Omit<PosterDeps, 'ownerKind'>
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly door: NotificationSendDoor
  readonly language: () => Locale
  readonly logger: IScopedLogger
  readonly now: () => number
}

export interface ReleaseNotifications {
  readonly source: INotificationSourceProvider
  readonly producer: ReleaseProducer
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref()
  })
}

export function createReleaseNotifications(deps: ReleaseNotificationsDeps): ReleaseNotifications {
  const { records, store, follows, people, logger, now } = deps
  const rules = new ReleaseRuleStore(records.kind(releaseRecordKinds['release-rules']), now)
  const posters = new ReleasePosters({
    rows: records.kind(releaseRecordKinds['release-posters']),
    files: new ReadyPosters({ ...deps.posters, ownerKind: POSTER_OWNER_KIND }),
    people,
    maySee: async (subjectId, userId) => {
      const ref = releaseSubjectRef(subjectId)
      if (ref === null) return false
      return (await whoMaySeeReleases({ store, follows, logger }, [ref], [userId])).length > 0
    },
    accessVersion: () => store.accessVersion(),
    logger,
    now,
    wait: waitFor,
  })
  const producer = new ReleaseProducer({
    store: rules,
    follows,
    seesOf: (userId) => store.titleRuleFor(userId),
    stoppedBy: deps.stoppedBy,
    people,
    targets: deps.targets,
    door: deps.door,
    posters,
    language: deps.language,
    logger,
    now,
  })
  return { source: createReleaseRuleSource({ store: rules, logger }), producer }
}
