/** Media's own notifications: the pieces wired together for the addon. */
import { randomUUID } from 'node:crypto'
import {
  type AddonPeerBytes,
  type ConfigOption,
  type INotificationAnswersProvider,
  type INotificationSourceProvider,
  type IScopedLogger,
  type Locale,
  type NotificationSendDoor,
  raiseAboutSubject,
  type RecordsAccess,
} from '@dominevo/types'
import type { CollectionService } from '../collection-service.js'
import type { FollowService } from '../follow-service.js'
import type { LibraryHealthReader } from '../library-health.js'
import type { LibraryStore } from '../library-store.js'
import type { AppearedFile } from '../scanner.js'
import { type RosterApi, readAllTargets } from './all-targets.js'
import { createReadyAnswers } from './answers.js'
import { ReadyArrivals } from './arrivals.js'
import { readReadyTitle } from './library-title.js'
import { ReadyOccurrences } from './occurrences.js'
import { type PeopleReads, readMediaPeople } from './people.js'
import { type PosterArtifactsApi, type PosterDeps, ReadyPosters } from './posters.js'
import { ReadySender } from './ready-sender.js'
import { readyRecordKinds } from './record-kinds.js'
import { createReleaseNotifications } from './releases/index.js'
import type { ReleaseProducer } from './releases/release-producer.js'
import type { ReleaseSeeder } from './releases/release-seed.js'
import type { WaitingReads } from './releases/waiting-titles.js'
import { createReadyRuleSource } from './rule-source.js'
import { mediaRuleSource } from './rule-sources.js'
import { personalRuleId, ReadyRuleStore } from './rule-store.js'
import { notifyText } from './texts.js'
import { titleKeyOf } from './title-key.js'
import { titleTokens } from './title-tokens.js'

export { readyRecordKinds } from './record-kinds.js'
export { releaseRecordKinds } from './releases/record-kinds.js'

export interface NotificationsDeps {
  readonly records: Pick<RecordsAccess, 'kind'>
  readonly store: Pick<
    LibraryStore,
    'queryItems' | 'queryFiles' | 'titleRuleFor' | 'audienceOf' | 'accessVersion'
  > &
    WaitingReads
  readonly follows: Pick<
    FollowService,
    'followedSubject' | 'listFollowed' | 'heldCalendar' | 'copiesOf' | 'datedFollows'
  >
  readonly collections: Pick<CollectionService, 'joined'>
  readonly health: Pick<LibraryHealthReader, 'read'>
  readonly loadPoster: PosterDeps['load']
  readonly peerBytes: Pick<AddonPeerBytes, 'offerBuffer'> | undefined
  readonly artifacts: PosterArtifactsApi
  readonly targetsApi: Parameters<typeof readAllTargets>[0] & RosterApi
  readonly people: PeopleReads
  readonly notificationSend: NotificationSendDoor
  /** What the titles in a rule are named by outside this addon; `null`: cannot be read now. */
  readonly titleSecret: () => Promise<string | null>
  readonly language: () => Locale
  readonly windowMin: () => number
  readonly logger: IScopedLogger
  readonly now: () => number
}

export interface MediaNotifications {
  readonly source: INotificationSourceProvider
  readonly answers: INotificationAnswersProvider
  readonly sender: ReadySender
  readonly releases: ReleaseProducer
  readonly seeder: ReleaseSeeder
  /** Before the scan stores the items of these files. */
  expect(files: readonly AppearedFile[]): Promise<void>
  note(files: readonly AppearedFile[]): Promise<void>
}

export function createMediaNotifications(deps: NotificationsDeps): MediaNotifications {
  const { logger, now } = deps
  const rules = new ReadyRuleStore(deps.records.kind(readyRecordKinds['ready-rules']), now)
  const occurrences = new ReadyOccurrences(
    deps.records.kind(readyRecordKinds['ready-occurrences']),
    now,
    (id) => logger.warn('ready notification row cannot be read', { meta: { id } }),
    deps.records.kind(readyRecordKinds['ready-announced']),
  )
  const titles = async (
    userId: string | undefined,
    locale: Locale,
  ): Promise<readonly ConfigOption[]> => {
    const sees = userId === undefined ? undefined : await deps.store.titleRuleFor(userId)
    return (await deps.follows.listFollowed(sees)).map((followed) => ({
      value: titleKeyOf(followed.kind, followed.tmdbId),
      label: notifyText(locale, `option.${followed.kind}`, { title: followed.title }),
    }))
  }
  const posters = { load: deps.loadPoster, peerBytes: deps.peerBytes, api: deps.artifacts }
  const people = (): ReturnType<typeof readMediaPeople> =>
    readMediaPeople(deps.people, (error) =>
      logger.warn('who may use Media cannot be read; what is due for them stays owed', {
        meta: { error: String(error) },
      }),
    )
  const targets = (): ReturnType<typeof readAllTargets> => readAllTargets(deps.targetsApi)
  const releases = createReleaseNotifications({
    records: deps.records,
    store: deps.store,
    follows: deps.follows,
    collections: deps.collections,
    health: deps.health,
    // "Never tell me about" is said once, on the ready rule, and counts here too.
    stoppedBy: async (userId) =>
      (await rules.get(personalRuleId(userId)))?.config.exceptTitles ?? [],
    posters,
    people,
    targets,
    door: deps.notificationSend,
    language: deps.language,
    logger,
    now,
  })
  const sender = new ReadySender({
    arrivals: new ReadyArrivals(deps.records.kind(readyRecordKinds['ready-arrivals']), now, logger),
    occurrences,
    rules,
    posters: new ReadyPosters(posters),
    subjectOf: (file) => deps.follows.followedSubject(file),
    itemOf: async (id) => (await deps.store.queryItems({ whereIn: { id: [id] }, limit: 1 }))[0],
    readTitle: (occurrence) => readReadyTitle(deps.store, occurrence),
    audienceOf: (ids, userIds) => deps.store.audienceOf(ids, userIds),
    accessVersion: () => deps.store.accessVersion(),
    people,
    targets,
    raise: (input) => raiseAboutSubject(deps.notificationSend, input),
    language: deps.language,
    windowMin: deps.windowMin,
    logger,
    now,
  })
  return {
    source: mediaRuleSource(
      createReadyRuleSource({
        store: rules,
        titles,
        tokens: () => titleTokens(deps.titleSecret),
        logger,
        newId: randomUUID,
      }),
      releases.source,
    ),
    answers: createReadyAnswers({ store: rules, occurrences, logger }),
    sender,
    releases: releases.producer,
    seeder: releases.seeder,
    expect: (files) => sender.expect(files),
    note: (files) => sender.note(files),
  }
}
