/**
 * A bare condition tree (all / any / not over state leaves) edited with the
 * same `WhenTree` an automation's WHEN uses: a step's `if`, a trigger's
 * limit, a template's `condition` input. It owns no switch and no save: the
 * caller decides what "no condition" means.
 */
import {
  type AutomationRecipe,
  type AutomationWhen,
  isLeaf,
  validateWhenTree,
} from '@dominevo/types'
import { ErrorBox } from '@dominevo/ui-library'
import type { AutomationDevice } from './automation-data'
import { WhenTree } from './WhenTree'

/** The seed of a condition just switched on: an empty ALL. */
export const EMPTY_CONDITION: AutomationWhen = { kind: 'all', children: [] }

/**
 * Why this condition can never be read true, or null. The seed state (an
 * empty root just switched on) is not a mistake yet and says nothing.
 */
export function guardProblem(when: AutomationWhen): string | null {
  if (isEmptyCondition(when)) return null
  return validateWhenTree(when)
}

/** True for the seed: an ALL / ANY with nothing in it, however nested, which limits nothing. */
export function isEmptyCondition(when: AutomationWhen): boolean {
  if (isLeaf(when) || when.kind === 'not') return false
  return when.children.every(isEmptyCondition)
}

export interface ConditionEditorProps {
  readonly value: AutomationWhen
  readonly devices: readonly AutomationDevice[]
  readonly onChange: (next: AutomationWhen) => void
}

export function ConditionEditor({ value, devices, onChange }: ConditionEditorProps) {
  const recipe: AutomationRecipe = { when: value, actions: [] }
  const problem = guardProblem(value)
  return (
    <div className="space-y-2" data-testid="condition-editor">
      <WhenTree
        hideRule
        context="guard"
        recipe={recipe}
        devices={devices}
        onChange={(next) => onChange(next.when)}
      />
      {problem !== null && <ErrorBox variant="warning" message={problem} />}
    </div>
  )
}
