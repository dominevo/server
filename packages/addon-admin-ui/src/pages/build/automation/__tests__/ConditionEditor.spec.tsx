/**
 * The bare condition editor: the one `WhenTree` over a tree with no automation
 * around it (a trigger's limit, a template's `condition` input, a step's `if`).
 */
import type { AutomationRecipe, AutomationWhen } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../WhenTree', () => ({
  WhenTree: (p: {
    recipe: AutomationRecipe
    context?: string
    hideRule?: boolean
    onChange: (next: AutomationRecipe) => void
  }) => (
    <div data-testid="when-tree-stub" data-context={p.context} data-hide-rule={String(p.hideRule)}>
      <span data-testid="tree">{JSON.stringify(p.recipe.when)}</span>
      <button
        type="button"
        onClick={() => p.onChange({ ...p.recipe, when: { kind: 'time-is', preset: 'night' } })}
      >
        edit
      </button>
    </div>
  ),
}))

import {
  ConditionEditor,
  EMPTY_CONDITION,
  guardProblem,
  isEmptyCondition,
} from '../ConditionEditor'

describe('ConditionEditor', () => {
  it('edits the tree it is given with the shared tree editor, as states only', () => {
    const onChange = vi.fn()
    const tree: AutomationWhen = { kind: 'time-is', days: ['sat'] }
    render(<ConditionEditor value={tree} devices={[]} onChange={onChange} />)
    expect(screen.getByTestId('tree').textContent).toBe(JSON.stringify(tree))
    const stub = screen.getByTestId('when-tree-stub')
    expect(stub.getAttribute('data-context')).toBe('guard')
    expect(stub.getAttribute('data-hide-rule')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    expect(onChange).toHaveBeenCalledWith({ kind: 'time-is', preset: 'night' })
  })

  it('says nothing about the empty seed', () => {
    expect(guardProblem(EMPTY_CONDITION)).toBeNull()
    expect(isEmptyCondition(EMPTY_CONDITION)).toBe(true)
    expect(isEmptyCondition({ kind: 'any', children: [] })).toBe(true)
    expect(
      isEmptyCondition({ kind: 'all', children: [{ kind: 'all', children: [] }, EMPTY_CONDITION] }),
    ).toBe(true)
    expect(isEmptyCondition({ kind: 'time-is', preset: 'day' })).toBe(false)
    expect(isEmptyCondition({ kind: 'not', child: { kind: 'time-is', preset: 'day' } })).toBe(false)
  })
})
