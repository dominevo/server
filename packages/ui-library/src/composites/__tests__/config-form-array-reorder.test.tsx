// @vitest-environment jsdom
/**
 * `editable-array` opt-ins: `reorderable` (move-up / move-down per row) and
 * `fixedRows` (no Add / Remove). Both default off — the plain array keeps
 * Add and Remove and shows no move buttons.
 */
import type { ConfigField } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FormField } from '../config-form-field'

const base = {
  type: 'editable-array',
  key: 'providers',
  label: 'Providers',
  itemFields: [{ type: 'text', key: 'name', label: 'Name' }],
} as const

const ROWS = [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
  { id: 'c', name: 'C' },
]

const draw = (field: ConfigField, onChange = vi.fn()) => {
  render(<FormField field={field} values={{ providers: ROWS }} onChange={onChange} />)
  return onChange
}

describe('editable-array reorderable', () => {
  it('moves a row up and down by swapping, keeping each row object (id and secret view) intact', () => {
    const rows = [
      { id: 'a', name: 'A', token: { $secret: 'secret://x/providers[a].token', v: 1, set: true } },
      { id: 'b', name: 'B' },
    ]
    const onChange = vi.fn()
    render(
      <FormField
        field={{ ...base, reorderable: true }}
        values={{ providers: rows }}
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move down' }))
    expect(onChange).toHaveBeenLastCalledWith('providers', [rows[1], rows[0]])
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }))
    expect(onChange).toHaveBeenLastCalledWith('providers', [rows[1], rows[0]])
  })

  it('first row has no up, last has no down', () => {
    draw({ ...base, reorderable: true })
    expect(screen.getAllByRole('button', { name: 'Move up' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Move down' })).toHaveLength(2)
    const ups = screen.getAllByRole('button', { name: 'Move up' })
    fireEvent.click(ups[0] as HTMLElement)
  })

  it('moving the middle row up puts it first', () => {
    const onChange = draw({ ...base, reorderable: true })
    fireEvent.click(screen.getAllByRole('button', { name: 'Move up' })[0] as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith('providers', [ROWS[1], ROWS[0], ROWS[2]])
  })

  it('default array shows no move buttons and keeps Add / Remove', () => {
    draw(base)
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move down' })).toBeNull()
    expect(screen.getByRole('button', { name: /Add/ })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Remove/ })).toHaveLength(3)
  })
})

describe('editable-array fixedRows', () => {
  it('hides Add and Remove', () => {
    draw({ ...base, fixedRows: true, reorderable: true })
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Move down' })).toHaveLength(2)
  })
})
