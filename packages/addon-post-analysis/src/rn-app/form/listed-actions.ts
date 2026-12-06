/**
 * An Action as `actions.list` serves it, cut to what a rule editor needs: the
 * id, the name the operator picks, and the steps the alarm and snooze
 * questions read. Anything else on the entry is the Actions page's.
 */
import type { ActionStep } from '@dominevo/types'

export interface NcListedAction {
  readonly id: string
  readonly name: string
  readonly steps: readonly ActionStep[]
}

/** An Action's steps by id — `undefined` for one the list does not carry. */
export function actionStepsResolver(
  actions: readonly NcListedAction[],
): (actionId: string) => readonly ActionStep[] | undefined {
  const byId = new Map(actions.map((action) => [action.id, action.steps]))
  return (actionId) => byId.get(actionId)
}
