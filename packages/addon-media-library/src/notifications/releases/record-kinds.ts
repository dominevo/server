/**
 * What the two release notifications keep: a rule per person and kind, and the posters they sent.
 *
 * @durable class=config owner=media-library
 *   write="a save, a switch or a delete of a release rule through `app-rules`; the send pass notes what
 *     each target took and when"
 *   retention="a row goes when its rule is deleted or its owner is removed"
 * @durable class=ledger owner=media-library
 *   write="the send pass stores the poster of a message about one release"
 *   retention="a row goes with its poster, 7 days after the send or when its reader may not see the
 *     title any more; the daily sweep deletes what is older than 30 days"
 */
import { NcScheduleSchema, scheduleForSendTimes, sendTimesOfSchedule } from '@dominevo/types'
import { defineRecordKinds } from '@dominevo/types/addon'
import { z } from 'zod'
import { StoredPosterSchema, TARGETS_MAX } from '../record-kinds.js'

const RELEASE_POSTER_TTL_MS = 30 * 86_400_000
const EVENING_MINUTE = 19 * 60
const SUNDAY = 0
const EVERY_DAY: readonly number[] = [0, 1, 2, 3, 4, 5, 6]

/** `tomorrow`: what comes out the day after. `week`: what comes out in the seven days after. */
export const RELEASE_KINDS = ['tomorrow', 'week'] as const
export type ReleaseKind = (typeof RELEASE_KINDS)[number]

/** A key this version does not know is kept: a newer one stored it. */
export const ReleaseConfigSchema = z.looseObject({
  schedule: NcScheduleSchema,
  /** Empty: nothing is sent. */
  targetIds: z.array(z.string().min(1)).max(TARGETS_MAX),
})
export type ReleaseConfig = z.infer<typeof ReleaseConfigSchema>

/** Every day at 19:00, and Sunday at 19:00. */
export function defaultConfigOf(kind: ReleaseKind): ReleaseConfig {
  const days = kind === 'tomorrow' ? EVERY_DAY : [SUNDAY]
  return { schedule: scheduleForSendTimes([{ days, minute: EVENING_MINUTE }]), targetIds: [] }
}

export interface ReleaseSendTime {
  readonly days: readonly number[]
  readonly minute: number
}

/** Why a schedule cannot be used: one message per window needs one hour, and for the week one day. */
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
  return kind === 'week' && days.length !== 1 ? 'one-day' : { days, minute: first.minute }
}

export const ReleaseRuleBodySchema = z.object({
  ownerUserId: z.string().min(1),
  enabled: z.boolean(),
  config: ReleaseConfigSchema,
  /** Grows with every change a person makes; what the send pass notes does not move it. */
  rev: z.number().int().min(1),
  /** Since when it can send as it is: a time of day that passed before that is not made up for. */
  readySince: z.number().int(),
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
})
