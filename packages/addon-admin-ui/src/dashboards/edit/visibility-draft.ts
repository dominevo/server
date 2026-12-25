/** The visibility rule of a widget while it is being chosen, and what a dashboard stores of it. Pure. */
import type { AutomationWhen } from '@dominevo/types'
import {
  type DashboardBreakpoint,
  DashboardBreakpointSchema,
  type DashboardWidgetPeople,
  type DashboardWidgetVisibility,
  widgetConditionProblem,
} from '@dominevo/types/client'
import { isEmptyCondition } from '../../pages/build/automation/ConditionEditor'

export const SCREENS: readonly DashboardBreakpoint[] = DashboardBreakpointSchema.options

export type Audience = 'all' | DashboardWidgetPeople['mode']

export interface VisibilityDraft {
  /** Never empty. */
  readonly screens: readonly DashboardBreakpoint[]
  readonly audience: Audience
  /** Kept while everybody sees it. */
  readonly userIds: readonly string[]
  readonly when: AutomationWhen | undefined
}

export const visibilityDraftOf = (
  visible: DashboardWidgetVisibility | undefined,
): VisibilityDraft => ({
  screens: visible?.screens ?? SCREENS,
  audience: visible?.people?.mode ?? 'all',
  userIds: visible?.people?.userIds ?? [],
  when: visible?.when,
})

/** In the order they are offered, whatever the order they were ticked in. */
export const withScreen = (
  draft: VisibilityDraft,
  screen: DashboardBreakpoint,
  on: boolean,
): VisibilityDraft => ({
  ...draft,
  screens: SCREENS.filter((one) => (one === screen ? on : draft.screens.includes(one))),
})

function storedPeople(
  old: DashboardWidgetPeople | undefined,
  { audience, userIds }: VisibilityDraft,
): DashboardWidgetPeople | undefined {
  if (audience === 'all' || (audience === 'except' && userIds.length === 0)) return undefined
  return { ...old, mode: audience, userIds: [...userIds] }
}

/** What limits nothing is not stored; what this version does not know stays. */
export function withVisibility(
  old: DashboardWidgetVisibility | undefined,
  draft: VisibilityDraft,
): DashboardWidgetVisibility | undefined {
  const { screens: _screens, people: oldPeople, when: _when, ...others } = old ?? {}
  const people = storedPeople(oldPeople, draft)
  const { screens, when } = draft
  const visible: DashboardWidgetVisibility = {
    ...others,
    ...(screens.length < SCREENS.length && { screens: [...screens] }),
    ...(people && { people }),
    ...(when !== undefined && !isEmptyCondition(when) && { when }),
  }
  return Object.keys(visible).length === 0 ? undefined : visible
}

export const showsToNobody = ({ audience, userIds }: VisibilityDraft): boolean =>
  audience === 'only' && userIds.length === 0

/** Set, and to be finished before it can be kept. */
export const isUnfinished = ({ when }: VisibilityDraft): boolean =>
  when !== undefined && !isEmptyCondition(when) && widgetConditionProblem(when) !== null
