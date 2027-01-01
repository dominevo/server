/** Whether a condition tree limits nothing. Pure: it is asked where no editor is drawn too. */
import type { AutomationWhen } from '@dominevo/types'

/** True for the seed: an ALL / ANY with nothing in it, however nested, which limits nothing. */
export function isEmptyCondition(when: AutomationWhen): boolean {
  if (when.kind !== 'all' && when.kind !== 'any') return false
  return when.children.every(isEmptyCondition)
}
