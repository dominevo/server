/** The release notifications: the pieces wired together for Media's own notifications. */
import type {
  INotificationSourceProvider,
  IScopedLogger,
  Locale,
  NotificationSendDoor,
  RecordsAccess,
} from '@dominevo/types'
import type { AllTargetsRead } from '../all-targets.js'
import type { CollectionService } from '../../collection-service.js'
import type { FollowService } from '../../follow-service.js'
import type { LibraryHealthReader } from '../../library-health.js'
import type { LibraryStore } from '../../library-store.js'
import { isAdministrator, type MediaPerson } from '../people.js'
import { type PosterDeps, ReadyPosters } from '../posters.js'
import { releaseRecordKinds } from './record-kinds.js'
import { releaseSubjectRef, tellingRule, whoMaySeeReleases } from './release-audience.js'
import { ReleasePosters } from './release-posters.js'
import { ReleaseProducer } from './release-producer.js'
import { createReleaseRuleSource } from './release-source.js'
import { ReleaseSeeder } from './release-seed.js'
import { ReleaseRuleStore } from './release-store.js'
import { ReleaseWatch } from './release-watch.js'
import { RemindedTitles } from './reminded-titles.js'
import type { WaitingReads } from './waiting-titles.js'

const POSTER_OWNER_KIND = 'release-poster'

export interface ReleaseNotificationsDeps {
  readonly records: Pick<RecordsAccess, 'kind'>
  readonly store: Pick<LibraryStore, 'titleRuleFor' | 'accessVersion' | 'audienceOf'> & WaitingReads
  readonly follows: Pick<FollowService, 'heldCalendar' | 'copiesOf' | 'datedFollows'>
  readonly collections: Pick<CollectionService, 'joined'>
  readonly health: Pick<LibraryHealthReader, 'read'>
  /** The titles that person is never told about. */
  readonly stoppedBy: (userId: string) => Promise<readonly string[]>
  readonly posters: Omit<PosterDeps, 'ownerKind'>
  readonly people: () => Promise<readonly MediaPerson[]>
  readonly targets: () => Promise<AllTargetsRead>
  readonly door: NotificationSendDoor
  readonly language: () => Locale
  readonly logger: IScopedLogger
  readonly now: () => number
}

export interface ReleaseNotifications {
  readonly source: INotificationSourceProvider
  readonly producer: ReleaseProducer
  readonly seeder: ReleaseSeeder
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
      if (ref === null) {
        const { seen, unread, error } = await store.audienceOf([subjectId], [userId])
        if (unread.length > 0) throw error
        return seen.length > 0
      }
      return (await whoMaySeeReleases({ store, follows, logger }, [ref], [userId])).length > 0
    },
    accessVersion: () => store.accessVersion(),
    logger,
    now,
    wait: waitFor,
  })
  const reminded = new RemindedTitles(records.kind(releaseRecordKinds['release-reminded']), now)
  const producer = new ReleaseProducer({
    store: rules,
    follows,
    seesOf: async (userId) => tellingRule(await store.titleRuleFor(userId)),
    stoppedBy: deps.stoppedBy,
    watch: new ReleaseWatch({
      rows: records.kind(releaseRecordKinds['release-dates']),
      follows,
      logger,
      now,
    }),
    collections: deps.collections,
    library: store,
    health: deps.health,
    reminded,
    people,
    targets: deps.targets,
    door: deps.door,
    posters,
    language: deps.language,
    logger,
    now,
  })
  const seeder = new ReleaseSeeder({
    marks: records.kind(releaseRecordKinds['release-seeded']),
    store: rules,
    people,
    targets: deps.targets,
    health: () => deps.health.read(),
    logger,
    now,
  })
  const source = createReleaseRuleSource({
    store: rules,
    administrators: async () =>
      new Set((await people()).filter(isAdministrator).map(({ id }) => id)),
    chosen: (ref) => seeder.chosen(ref),
    forget: async (userId) => {
      await seeder.forget(userId)
      await reminded.forget(userId)
    },
    logger,
  })
  return { source, producer, seeder }
}
