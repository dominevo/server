// @vitest-environment jsdom
/**
 * A stored select value the options no longer offer (an operator pin on a device
 * the node stopped listing, D1137) renders as a visible "pinned, not offered"
 * entry and stays selected — never a blank control.
 */
import type { ConfigField } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FormField } from '../config-form-field'

const DEVICE_FIELD: ConfigField = {
  type: 'select',
  key: 'device',
  label: 'Device',
  required: true,
  options: [
    { value: 'auto', label: 'Auto' },
    { value: 'gpu', label: 'GPU' },
  ],
}

describe('FormField — select with a stored value the options do not offer', () => {
  it('keeps the stored value visible and selected, marked as not offered', () => {
    render(<FormField field={DEVICE_FIELD} values={{ device: 'cpu' }} onChange={vi.fn()} />)
    const select = screen.getByRole<HTMLSelectElement>('combobox')
    expect(select.value).toBe('cpu')
    expect(screen.getByText('cpu (pinned, not offered)')).toBeDefined()
  })

  it('adds nothing when the stored value is offered', () => {
    render(<FormField field={DEVICE_FIELD} values={{ device: 'gpu' }} onChange={vi.fn()} />)
    expect(screen.queryByText(/not offered/)).toBeNull()
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('gpu')
  })

  it('claims nothing while the options are still empty (not yet delivered)', () => {
    render(
      <FormField
        field={{ ...DEVICE_FIELD, options: [] }}
        values={{ device: 'cpu' }}
        onChange={vi.fn()}
      />,
    )
    expect(screen.queryByText(/not offered/)).toBeNull()
    expect(screen.getByText('cpu')).toBeDefined()
  })
})
