/**
 * Which widgets a person sees now (planning#765): each visibility condition judged on what that
 * person reaches on their own. A device they cannot see is not read and makes the whole condition
 * `unknown`, so no answer tells a state. `unknown` shows the widget, so nothing here ever throws.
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
  readWidgetCondition,
  type TimeSite,
} from '@dominevo/types'
import type { DeviceSight } from './device-reach.js'

/** What a condition is read from. */
export interface ConditionReads {
  readonly slice: (deviceId: number, cap: string) => Promise<unknown>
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

/** Each slice and the site are read once, however many conditions ask for them. */
function readOnce(reads: ConditionReads): ConditionReads {
  const slices = new Map<string, Promise<unknown>>()
  let site: Promise<TimeSite> | null = null
  return {
    slice: (deviceId, cap) => {
      const key = `${deviceId}|${cap}`
      const held = slices.get(key) ?? reads.slice(deviceId, cap)
      slices.set(key, held)
      return held
    },
    site: () => (site ??= reads.site()),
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
      when,
      { fetchSlice: reads.slice, fetchStableIds: async () => new Map() },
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
