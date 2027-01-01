/**
 * What the release notifications keep: a rule per person and kind, the posters they sent, the dates of
 * the followed titles as last compared, which titles a person was reminded of, and which kinds were given
 * to an administrator.
 *
 * @durable class=config owner=media-library
 *   write="a save, a switch or a delete of a release rule through `app-rules`; the send pass notes what
 *     each target took and when"
 *   retention="a row goes when its rule is deleted or its owner is removed"
 * @durable class=ledger owner=media-library
 *   write="the send pass stores the poster of a message about one release"
 *   retention="a row goes with its poster, 7 days after the send or when its reader may not see the
 *     title any more; the daily sweep deletes what is older than 30 days"
 * @durable class=ledger owner=media-library
 *   write="the pass after a followed title was refreshed stores its dates and what changed in them"
 *   retention="changes 14 days; the row of a title nobody follows any more goes 60 days after its
 *     last refresh"
 * @durable class=ledger owner=media-library
 *   write="a phone took a reminder: the titles it named are added to the row of that person"
 *   retention="a title 30 days; the row goes with its person, or 45 days after the last reminder"
 * @durable class=config owner=media-library
 *   write="an administrator is given a kind of release notification, or is found to have chosen; a
 *     release rule is deleted"
 *   retention="a row goes when its person is removed: without it a rule they deleted would come back"
 */
import {
  NcScheduleSchema,
  scheduleForSendTimes,
  sendTimesOfSchedule,
  StoredRuleDeliverySchema,
} from '@dominevo/types'
import { defineRecordKinds } from '@dominevo/types/addon'
import { z } from 'zod'
import { TitlesBlockSchema, ToldProblemSchema } from '../../library-problems.js'
import { StoredPosterSchema, TARGETS_MAX } from '../record-kinds.js'

const DAY_MS = 86_400_000
const RELEASE_POSTER_TTL_MS = 30 * DAY_MS
/** A followed title is written again every day: this only clears what is not followed any more. */
const RELEASE_DATES_TTL_MS = 60 * DAY_MS
const REMINDED_TTL_MS = 45 * DAY_MS
const EVENING_MINUTE = 19 * 60
const SUNDAY = 0
const EVERY_DAY: readonly number[] = [0, 1, 2, 3, 4, 5, 6]

const FRIDAY = 5

/**
 * `tomorrow`: what comes out the day after. `week`: what comes out in the seven days after. `news`: the
 * dates that changed since the last message.
 * `announced`: a followed series has a new season. `dated`: an announced one got its date. `unwatched`: what its owner left waiting. `missing`: what is
 * out for some days and has no file. `problems`: a source, a folder or a disk that needs a person.
 */
export const RELEASE_KINDS = [
  'tomorrow',
  'week',
  'news',
  'announced',
  'dated',
  'unwatched',
  'missing',
  'problems',
] as const
export type ReleaseKind = (typeof RELEASE_KINDS)[number]

/** Only for administrators, asked again at every save and every send. */
export function isAdminKind(kind: ReleaseKind): boolean {
  return kind === 'missing' || kind === 'problems'
}

/** After how many days a title counts as left waiting; a form offers words, not numbers. */
export const IDLE_DAYS = ['7', '14', '30'] as const
const IDLE_DAYS_DEFAULT = '14'

export function idleDaysOf({ idleDays }: ReleaseConfig): number {
  return Number(idleDays ?? IDLE_DAYS_DEFAULT)
}

/** After how many days without a file a release counts as missing. */
export const MISSING_DAYS = ['1', '3', '7'] as const
const MISSING_DAYS_DEFAULT = '3'

export function missingDaysOf({ missingDays }: ReleaseConfig): number {
  return Number(missingDays ?? MISSING_DAYS_DEFAULT)
}

/** A disk with less than this free, in percent, is nearly full. */
export const FREE_PERCENTS = ['5', '10', '20'] as const
const FREE_PERCENT_DEFAULT = '10'

export function freePercentOf({ freePercent }: ReleaseConfig): number {
  return Number(freePercent ?? FREE_PERCENT_DEFAULT)
}

/** A key this version does not know is kept: a newer one stored it. */
export const ReleaseConfigSchema = z.looseObject({
  schedule: NcScheduleSchema,
  /** Empty: nothing is sent. */
  targetIds: z.array(z.string().min(1)).max(TARGETS_MAX),
  /** `unwatched` only: how many days a title waits before it is named. */
  idleDays: z.enum(IDLE_DAYS).optional(),
  /** `missing` only. */
  missingDays: z.enum(MISSING_DAYS).optional(),
  /** `problems` only. */
  freePercent: z.enum(FREE_PERCENTS).optional(),
})
export type ReleaseConfig = z.infer<typeof ReleaseConfigSchema>

const DEFAULT_DAYS: Readonly<Record<ReleaseKind, readonly number[]>> = {
  tomorrow: EVERY_DAY,
  news: EVERY_DAY,
  announced: EVERY_DAY,
  dated: EVERY_DAY,
  missing: EVERY_DAY,
  problems: EVERY_DAY,
  week: [SUNDAY],
  unwatched: [FRIDAY],
}

/** At 19:00: every day, or on the one day of a weekly message. */
export function defaultConfigOf(kind: ReleaseKind): ReleaseConfig {
  const days = DEFAULT_DAYS[kind]
  return {
    schedule: scheduleForSendTimes([{ days, minute: EVENING_MINUTE }]),
    targetIds: [],
    ...(kind === 'unwatched' ? { idleDays: IDLE_DAYS_DEFAULT } : {}),
    ...(kind === 'missing' ? { missingDays: MISSING_DAYS_DEFAULT } : {}),
    ...(kind === 'problems' ? { freePercent: FREE_PERCENT_DEFAULT } : {}),
  }
}

/** One message a week, so one day; the others leave at most once a day. */
const isWeekly = (kind: ReleaseKind): boolean => kind === 'week' || kind === 'unwatched'

export interface ReleaseSendTime {
  readonly days: readonly number[]
  readonly minute: number
}

/** Why a schedule cannot be used: one message per window needs one hour, and a weekly one one day. */
export type ScheduleProblem = 'one-time' | 'one-day'

export function sendTimeOf(
  kind: ReleaseKind,
  { schedule }: ReleaseConfig,
): ReleaseSendTime | ScheduleProblem {
  const times = schedule.modes === undefined ? sendTimesOfSchedule(schedule) : null
  const [first] = times ?? []
  if (times === null || first === undefined || times.some((time) => time.minute !== first.minute)) {
    return 'one-time'
  }
  const days = [...new Set(times.flatMap((time) => time.days))].toSorted((a, b) => a - b)
  return isWeekly(kind) && days.length !== 1 ? 'one-day' : { days, minute: first.minute }
}

export const ReleaseRuleBodySchema = z.object({
  ownerUserId: z.string().min(1),
  enabled: z.boolean(),
  delivery: StoredRuleDeliverySchema,
  config: ReleaseConfigSchema,
  /** Grows with every change a person makes; what the send pass notes does not move it. */
  rev: z.number().int().min(1),
  /** Since when it can send as it is: a time of day that passed before that is not made up for. */
  readySince: z.number().int(),
  /**
   * `news` and `missing`, by target: up to when it was told what changed, or up to which day of release
   * what is missing. It starts when the target is chosen or the rule is switched on, and moves when the
   * target took a message; for `missing` also when there was nothing to tell it.
   */
  newsUntil: z.record(z.string(), z.number().int()).optional(),
  /** `unwatched` that was given, not switched on by hand: a title that waited long enough by then is not named. */
  remindFrom: z.number().int().optional(),
  /** `problems`, by target: when each problem was last told to it. `missing`: when, that it cannot be checked. */
  problemsTold: z.record(z.string(), z.record(z.string(), z.number().int())).optional(),
  /** `problems` that was given: what was wrong already then. It is not told, until it was over once. */
  problemsKnown: z.array(z.string()).optional(),
  /** `missing` only: the last look at the folders of the titles. */
  missingLook: z
    .object({
      windowEndMs: z.number(),
      /** Since when it finds the same. */
      at: z.number().int(),
      /** `null`: what is missing is known. */
      block: TitlesBlockSchema.nullable(),
      /** What the messages of this window say; every try says the same. */
      says: z.enum(['list', 'block']).optional(),
    })
    .optional(),
  /** `problems` only: what the looks of one window saw, so that every try of it tells the same. */
  problemsLook: z
    .object({
      windowEndMs: z.number(),
      /** The first look. */
      at: z.number().int(),
      /** What could not be read then. */
      keys: z.array(z.string()),
      /** What the first message said; absent until it is made. */
      told: z.array(ToldProblemSchema).optional(),
    })
    .optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  generatedAt: z.number().optional(),
  progress: z
    .object({
      windowEndMs: z.number(),
      firstTriedMs: z.number(),
      settledTargetIds: z.array(z.string()),
    })
    .optional(),
  lastSentAt: z.number().int().optional(),
})
export type ReleaseRuleBody = z.infer<typeof ReleaseRuleBodySchema>

export const ReleasePosterBodySchema = z.object({
  ownerUserId: z.string().min(1),
  /** What of the library it shows, as the audience is asked about it. */
  subjectId: z.string().min(1),
  posters: z.array(StoredPosterSchema),
})
export type ReleasePosterBody = z.infer<typeof ReleasePosterBodySchema>

/** A date that is followed: an episode, or one of a movie (`season` and `episode` are `null`). */
const WatchedDateSchema = z.object({
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  /** A movie: in cinemas, not out. */
  isCinema: z.boolean().optional(),
  /** `YYYY-MM-DD`; `null`: it has none. */
  date: z.string().nullable(),
  /** The first episode of its season, or a movie. */
  opens: z.boolean(),
  /** The last answer had no date for it, and nobody was told: the next one confirms it. */
  missing: z.boolean().optional(),
})
export type WatchedDate = z.infer<typeof WatchedDateSchema>

const DateChangeSchema = z.object({
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  isCinema: z.boolean().optional(),
  opens: z.boolean(),
  /** A season nobody knew of. */
  announced: z.boolean(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  /** When it was seen, on the hub's clock. */
  at: z.number().int(),
})
export type DateChange = z.infer<typeof DateChangeSchema>

/** A season that was seen, announced or with episodes; `date`: the day it opens, once known. */
const WatchedSeasonSchema = z.object({
  season: z.number().int(),
  date: z.string().nullable(),
  /** The day is the season's own, no episode has one: its moves are told by the season notice. */
  seasonLevel: z.boolean().optional(),
  /** Numbered another way than the dates of the catalogue. */
  elsewhere: z.boolean().optional(),
  /** One answer lacked the day: the next one confirms it. */
  missing: z.boolean().optional(),
})
export type WatchedSeason = z.infer<typeof WatchedSeasonSchema>

const SeasonChangeSchema = z.object({
  season: z.number().int(),
  what: z.enum(['announced', 'dated']),
  /** `YYYY-MM-DD` or `YYYY`; `null`: neither is known. */
  date: z.string().nullable(),
  /** The day it had: set when the date moved, or was withdrawn (`date` is then no day). */
  from: z.string().optional(),
  /** When it was seen, on the hub's clock. */
  at: z.number().int(),
  /** Numbered another way than the dates of the catalogue. */
  elsewhere: z.boolean().optional(),
})
export type SeasonChange = z.infer<typeof SeasonChangeSchema>

export const ReleaseDatesBodySchema = z.object({
  /** Absent until the announced seasons were read once: then nothing of them is news. */
  seasons: z.array(WatchedSeasonSchema).optional(),
  seasonChanges: z.array(SeasonChangeSchema).optional(),
  followedAt: z.number().int(),
  checkedAt: z.number().int(),
  parts: z.array(WatchedDateSchema),
  changes: z.array(DateChangeSchema),
})
export type ReleaseDatesBody = z.infer<typeof ReleaseDatesBodySchema>

export const ReminderLedgerBodySchema = z.object({
  told: z.array(z.object({ key: z.string().min(1), windowEndMs: z.number().int() })),
})
export type ReminderLedgerBody = z.infer<typeof ReminderLedgerBodySchema>

/** The id is that of the rule: one person and one kind. */
export const SeedMarkBodySchema = z.object({
  /** `given`: the rule was written for them. `chosen`: they had made their own choice. */
  how: z.enum(['given', 'chosen']),
  at: z.number().int(),
})
export type SeedMarkBody = z.infer<typeof SeedMarkBodySchema>

export const releaseRecordKinds = defineRecordKinds({
  'release-rules': {
    schema: ReleaseRuleBodySchema,
    class: 'config',
    writeTrigger:
      'a save, a switch or a delete through `app-rules`; the send pass notes what each target took',
    device: 'none',
    at: 'none',
    retention: { none: 'a row goes when its rule is deleted or its owner is removed' },
  },
  'release-posters': {
    schema: ReleasePosterBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger: 'the send pass stores the poster of a message about one release',
    device: 'none',
    at: 'required',
    retention: { ttlMs: RELEASE_POSTER_TTL_MS, from: 'at' },
  },
  'release-dates': {
    schema: ReleaseDatesBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger:
      'the pass after the catalogue of a followed title was refreshed, one row per title',
    device: 'none',
    at: 'required',
    retention: { ttlMs: RELEASE_DATES_TTL_MS, from: 'at' },
  },
  'release-reminded': {
    schema: ReminderLedgerBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger: 'a phone took a reminder: one row per person, the titles it named',
    device: 'none',
    at: 'required',
    retention: { ttlMs: REMINDED_TTL_MS, from: 'at' },
  },
  'release-seeded': {
    schema: SeedMarkBodySchema,
    class: 'config',
    writeTrigger:
      'an administrator is given a kind, or is found to have chosen; a release rule is deleted',
    device: 'none',
    at: 'none',
    retention: { none: 'a row goes when its person is removed' },
  },
})
