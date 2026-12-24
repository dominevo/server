/**
 * The choices of a raised notification (planning#1504), with no I/O: the buttons a person's own
 * app is sent for them, and the code each one posts back.
 *
 * A choice button carries a CODE and no link. The code is the choice id behind a prefix; the
 * action route judges it against the choices frozen on the row, so nothing is minted for it and a
 * tap still works after a hub restart.
 */
import {
  NOTIFICATION_CHOICE_CODE_PREFIX,
  type NotificationAction,
  type NotificationRaiseChoice,
} from '@dominevo/types'

/** The first id two choices share, or `undefined` when every id is its own. */
export function repeatedChoiceId(choices: readonly NotificationRaiseChoice[]): string | undefined {
  const seen = new Set<string>()
  for (const choice of choices) {
    if (seen.has(choice.id)) return choice.id
    seen.add(choice.id)
  }
  return undefined
}

/** One button per choice, in the addon's order: answered in place, never opening anything. */
export function raisedChoiceActions(
  choices: readonly NotificationRaiseChoice[],
): readonly NotificationAction[] {
  return choices.map((choice) => ({
    id: `choice-${choice.id}`,
    label: choice.label,
    ...(choice.icon !== undefined ? { icon: choice.icon } : {}),
    code: `${NOTIFICATION_CHOICE_CODE_PREFIX}${choice.id}`,
    mode: 'background',
  }))
}

/** The choice id a posted code names, or `null` for a code that is not a choice's. */
export function choiceIdOfCode(code: string): string | null {
  if (!code.startsWith(NOTIFICATION_CHOICE_CODE_PREFIX)) return null
  return code.slice(NOTIFICATION_CHOICE_CODE_PREFIX.length)
}
