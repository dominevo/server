/**
 * The conditions the phone can set for when a tile is shown: always, by day, at night. A condition is
 * the web's own (`visible.when`, judged by the hub); one that is anything else was made on the web
 * page, and is told apart here so that it is shown as such and never rewritten. Pure.
 */
import type { AutomationWhen } from '@dominevo/types'
import { isEmptyCondition } from '../../pages/build/automation/condition-empty'

export type WhenChoice = 'always' | 'day' | 'night'

export const WHEN_CHOICES: readonly WhenChoice[] = ['always', 'day', 'night']

/** What a leaf of the two sun windows holds, and nothing else: a window with days or hours is not one. */
const PLAIN_KEYS: ReadonlySet<string> = new Set(['kind', 'preset'])

function presetOf(node: AutomationWhen): 'day' | 'night' | null {
  if (node.kind !== 'time-is' || node.preset === undefined) return null
  return Object.keys(node).every((key) => PLAIN_KEYS.has(key)) ? node.preset : null
}

/** The choice a stored condition is; `null` for one this sheet cannot say. */
export function whenChoiceOf(when: AutomationWhen | undefined): WhenChoice | null {
  if (when === undefined || isEmptyCondition(when)) return 'always'
  if (when.kind !== 'all' && when.kind !== 'any') return presetOf(when)
  const [only, ...others] = when.children
  // Every other key of the group (one a later version added) makes it more than the phone says.
  const plain = Object.keys(when).every((key) => key === 'kind' || key === 'children')
  return only !== undefined && others.length === 0 && plain ? presetOf(only) : null
}

/** The condition of a choice, as the web editor holds one: a group with the one window in it. */
export const whenOfChoice = (choice: WhenChoice): AutomationWhen | undefined =>
  choice === 'always' ? undefined : { kind: 'all', children: [{ kind: 'time-is', preset: choice }] }
