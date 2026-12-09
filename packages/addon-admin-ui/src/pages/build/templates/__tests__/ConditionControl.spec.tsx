/**
 * A template's `condition` input is the automation editor's own condition tree;
 * an empty tree limits nothing, so it leaves the input without a value.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../automation/ConditionEditor', async (importActual) => ({
  ...(await importActual<typeof import('../../automation/ConditionEditor')>()),
  ConditionEditor: (p: { value: unknown; onChange: (next: unknown) => void }) => (
    <div>
      <span data-testid="shown">{JSON.stringify(p.value)}</span>
      <button type="button" onClick={() => p.onChange({ kind: 'time-is', preset: 'night' })}>
        add
      </button>
      <button type="button" onClick={() => p.onChange({ kind: 'all', children: [] })}>
        empty
      </button>
    </div>
  ),
}))

import { ConditionControl } from '../TemplateInputsForm'

const TREE = { kind: 'time-is', days: ['sat'] } as const

describe('ConditionControl', () => {
  it('shows the stored tree, and an empty one when there is no value', () => {
    const { rerender } = render(
      <ConditionControl testId="c" value={TREE} disabled={false} devices={[]} onChange={vi.fn()} />,
    )
    expect(JSON.parse(screen.getByTestId('shown').textContent ?? '')).toEqual(TREE)
    rerender(
      <ConditionControl
        testId="c"
        value={undefined}
        disabled={false}
        devices={[]}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('shown').textContent).toBe('{"kind":"all","children":[]}')
  })

  it('writes the edited tree, and no value for an empty one', () => {
    const onChange = vi.fn()
    render(
      <ConditionControl
        testId="c"
        value={undefined}
        disabled={false}
        devices={[]}
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'add' }))
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'time-is', preset: 'night' })
    fireEvent.click(screen.getByRole('button', { name: 'empty' }))
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })
})
