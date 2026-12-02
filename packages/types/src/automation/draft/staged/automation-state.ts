/**
 * The state a staged automation draft accumulates, one stage at a time.
 * Every slot starts absent; a stage's `accept` returns a NEW state with its
 * slot filled, never a mutation.
 */
import type { DraftSite, SliceDevice } from '../draft-types.js'

export const TRIGGER_FAMILIES = [
  'device-becomes',
  'device-event',
  'device-is',
  'detection',
  'schedule',
  'interval',
  'manual',
] as const
export type TriggerFamily = (typeof TRIGGER_FAMILIES)[number]

export const CONDITION_FAMILIES = ['none', 'time-window', 'device-state'] as const
export type ConditionFamily = (typeof CONDITION_FAMILIES)[number]

export type JsonObject = Readonly<Record<string, unknown>>

export interface AutomationState {
  readonly site: DraftSite
  readonly description: string
  readonly shortlist: readonly SliceDevice[]
  readonly family?: TriggerFamily
  readonly conditionFamily?: ConditionFamily
  readonly triggerDeviceId?: number
  readonly conditionDeviceId?: number
  readonly targetDeviceIds?: readonly number[]
  readonly targetDomain?: string
  readonly trigger?: JsonObject
  readonly condition?: JsonObject
  readonly actions?: readonly JsonObject[]
}

/** The stage ids, in the order they run. */
export const AUTOMATION_STAGE_IDS = [
  'intent',
  'devices',
  'trigger',
  'condition',
  'actions',
] as const
export type AutomationStageId = (typeof AUTOMATION_STAGE_IDS)[number]

export function deviceOfState(
  state: AutomationState,
  id: number | undefined,
): SliceDevice | undefined {
  return id === undefined ? undefined : state.shortlist.find((d) => d.id === id)
}
