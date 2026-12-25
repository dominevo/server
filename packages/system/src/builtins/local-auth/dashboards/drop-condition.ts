/**
 * Take devices out of the condition of a widget (planning#765) without changing when it hides. A
 * condition on a device that cannot be read never hides (`judge-conditions`), so each one that goes
 * counts as whatever shows the widget: true where it is asked for, false under a `not`.
 */
import { type AutomationWhen, conditionDevices } from '@dominevo/types'

/** What is left, or the answer when nothing is left to ask. */
function left(
  node: AutomationWhen,
  gone: ReadonlySet<number>,
  shows: boolean,
): AutomationWhen | boolean {
  if (node.kind === 'not') {
    const child = left(node.child, gone, !shows)
    return typeof child === 'boolean' ? !child : { ...node, child }
  }
  if (node.kind !== 'all' && node.kind !== 'any') {
    return [...conditionDevices(node)].some((id) => gone.has(id)) ? shows : node
  }
  // One `false` settles an `all`, one `true` an `any`; the other answer adds nothing.
  const settles = node.kind === 'any'
  const answers = node.children.map((child) => left(child, gone, shows))
  if (answers.includes(settles)) return settles
  const children = answers.filter((answer) => typeof answer !== 'boolean')
  return children.length === 0 ? !settles : { ...node, children }
}

/** `null` = nothing is left that could hide the widget. */
export function dropFromCondition(
  when: AutomationWhen,
  gone: ReadonlySet<number>,
): AutomationWhen | null {
  const rest = left(when, gone, true)
  return typeof rest === 'boolean' ? null : rest
}
