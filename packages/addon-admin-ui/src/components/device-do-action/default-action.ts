/**
 * The action a new link starts with, chosen from what the target offers. It lives with the
 * action block because it reads the vocabulary offers; the Link dialog only receives the pick.
 */
import type { ResolvedVocabAction, TemplateActionValue } from '@dominevo/types'

const TOGGLE_ACTION_ID = 'switch.toggle'
const TURN_ON_ACTION_ID = 'switch.on'

/** An action with no arg the operator must fill: it can be stored as picked. */
function needsNoArgs(action: ResolvedVocabAction): boolean {
  return action.openArgs.every((arg) => arg.optional === true)
}

/**
 * A switch is toggled (or turned on, for a state source), anything else starts from its
 * first action that asks for nothing. Null when it offers none.
 */
export function defaultActionOf(
  offered: readonly ResolvedVocabAction[],
  eventSource: boolean,
): TemplateActionValue | null {
  const ids = offered.filter(needsNoArgs).map((a) => a.id)
  const preferred = eventSource ? TOGGLE_ACTION_ID : TURN_ON_ACTION_ID
  const id = ids.includes(preferred) ? preferred : ids[0]
  return id === undefined ? null : { actionId: id }
}
