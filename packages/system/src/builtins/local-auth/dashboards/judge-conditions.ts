/**
 * Which widgets a person sees now (planning#765): each visibility condition judged on what that
 * person reaches on their own. A device they cannot see is not read and makes the whole condition
 * `unknown`, so no answer tells a state. `unknown` shows the widget, so nothing here ever throws.
 *
 * What a person may name of a device they do see is what it offers (`offeredState`): any other field
 * is `unknown` like one that does not exist, or a yes and a no would tell a password letter by letter.
 */
import {
  type AutomationWhen,
  conditionDevices,
  type DashboardCondition,
  type DashboardVerdict,
  errMsg,
  evaluateStepCondition,
  hasTimeLeaves,
  type IScopedLogger,
  type OfferedFields,
  offeredState,
  readWidgetCondition,
  type TimeSite,
} from '@dominevo/types'
import type { DeviceSight } from './device-reach.js'

/** What a condition is read from. */
export interface ConditionReads {
  readonly slice: (deviceId: number, cap: string) => Promise<unknown>
  /** What the device lets a person name. */
  readonly offered: (deviceId: number) => Promise<OfferedFields>
  /** The clock of the house. */
  readonly site: () => Promise<TimeSite>
}

export interface ConditionJudging {
  readonly conditions: readonly DashboardCondition[]
  /** What the person who looks sees on their own. */
  readonly sight: (deviceId: number) => DeviceSight
  readonly reads: ConditionReads
  readonly now: () => number
  readonly logger: IScopedLogger
}

type Verdict = DashboardVerdict['verdict']

function once<K, T>(read: (key: K) => T): (key: K) => T {
  const held = new Map<K, T>()
  return (key) => {
    const answer = held.get(key) ?? read(key)
    held.set(key, answer)
    return answer
  }
}

/** What a cap is called when it was a person who named the field, and not the code of a condition. */
const NAMED = 'named:'

/** Kept apart, so that a condition whose code reads a whole state opens none of it to the others. */
function withNamedReadings(when: AutomationWhen): AutomationWhen {
  switch (when.kind) {
    case 'all':
    case 'any':
      return { ...when, children: when.children.map(withNamedReadings) }
    case 'not':
      return { ...when, child: withNamedReadings(when.child) }
    case 'device-is':
      return { ...when, cap: `${NAMED}${when.cap}` }
    default:
      return when
  }
}

/** Each state, what each device offers and the site are read once, however many conditions ask. */
function readOnce(reads: ConditionReads) {
  const sliceOf = once((deviceId: number) => once((cap: string) => reads.slice(deviceId, cap)))
  const offered = once(reads.offered)
  const site = once((_: 'house') => reads.site())
  return {
    fetchSlice: async (deviceId: number, cap: string): Promise<unknown> => {
      const slice = sliceOf(deviceId)
      if (!cap.startsWith(NAMED)) return slice(cap)
      const named = cap.slice(NAMED.length)
      return offeredState(await slice(named), named, await offered(deviceId))
    },
    site: () => site('house'),
  }
}

/** The condition, or why it cannot be judged for this person. */
function legible(
  raw: unknown,
  sight: ConditionJudging['sight'],
): { readonly when: AutomationWhen } | { readonly reason: string } {
  const read = readWidgetCondition(raw)
  if (!read.ok) return { reason: read.problem }
  const { when } = read
  return [...conditionDevices(when)].every((id) => sight(id) === 'seen')
    ? { when }
    : { reason: 'it reads a device this person was not proven to see' }
}

export async function judgeConditions(judging: ConditionJudging): Promise<DashboardVerdict[]> {
  const { conditions, sight, now, logger } = judging
  const reads = readOnce(judging.reads)
  const judge = async ({ widgetId, when: raw }: DashboardCondition): Promise<Verdict> => {
    const read = legible(raw, sight)
    if ('reason' in read) {
      logger.debug('a visibility condition is not judged: the widget is shown', {
        meta: { widgetId, reason: read.reason },
      })
      return 'unknown'
    }
    const { when } = read
    const site = hasTimeLeaves(when) ? await reads.site() : undefined
    const { result } = await evaluateStepCondition(
      withNamedReadings(when),
      { fetchSlice: reads.fetchSlice, fetchStableIds: async () => new Map() },
      now,
      undefined,
      site,
    )
    return result === 'unknown' ? 'unknown' : result === 'true' ? 'shown' : 'hidden'
  }
  return Promise.all(
    conditions.map(async (condition) => {
      try {
        return { widgetId: condition.widgetId, verdict: await judge(condition) }
      } catch (error: unknown) {
        logger.warn('a visibility condition could not be judged: the widget is shown', {
          meta: { widgetId: condition.widgetId, error: errMsg(error) },
        })
        return { widgetId: condition.widgetId, verdict: 'unknown' as const }
      }
    }),
  )
}
