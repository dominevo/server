// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DESKTOP, PHONE, setWindowSize } from '../../selector/web/__tests__/selector-test-utils'
import { OptionSelect } from './OptionSelect'

const OPTIONS = Array.from({ length: 10 }, (_, i) => ({
  value: `o${String(i)}`,
  label: `Option ${String(i)}`,
  ...(i === 3 ? { disabled: true } : {}),
}))

beforeEach(() => setWindowSize(PHONE.width, PHONE.height))
afterEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

describe('OptionSelect on a phone', () => {
  it('opens a sheet from a button field (no typing in the field) and picks a single value', () => {
    const onChange = vi.fn()
    render(
      <OptionSelect mode="single" label="Camera" options={OPTIONS} value="" onChange={onChange} />,
    )
    const field = screen.getByRole('combobox')
    expect(field.tagName).toBe('BUTTON')
    fireEvent.click(field)
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: /Option 5/ }))
    expect(onChange).toHaveBeenCalledWith('o5')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('searches inside the sheet, and a disabled option cannot be picked', () => {
    const onChange = vi.fn()
    render(<OptionSelect mode="single" options={OPTIONS} value="" onChange={onChange} />)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: /Option 3/ }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getByTestId('option-select-search'), { target: { value: 'Option 7' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
  })

  it('multi toggles stay open until Done; Escape closes only the sheet', () => {
    const onChange = vi.fn()
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    try {
      render(<OptionSelect mode="multi" options={OPTIONS} value={[]} onChange={onChange} />)
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(screen.getByRole('option', { name: /Option 1/ }))
      expect(onChange).toHaveBeenCalledWith(['o1'])
      expect(screen.getByRole('dialog')).toBeTruthy()
      outer.mockClear()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(outer).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', outer)
    }
  })
})
