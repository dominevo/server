// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectOption } from '../../testing/select-option'
import { DESKTOP, PHONE, setWindowSize } from '../../selector/web/__tests__/selector-test-utils'
import { Select } from '../select'
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from '../dropdown'
import { KebabMenu } from '../../composites/kebab-menu'
import { MultiSelectDropdown } from '../../composites/multi-select'

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma', disabled: true },
]

beforeEach(() => setWindowSize(PHONE.width, PHONE.height))
afterEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

describe('Select on a phone opens a bottom sheet', () => {
  it('opens a modal sheet titled by the field, with the rows and the current check', () => {
    render(<Select aria-label="Mode" value="a" onChange={() => {}} options={OPTIONS} />)
    const trigger = screen.getByRole('combobox')
    fireEvent.click(trigger)
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('Mode')).toBeTruthy()
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(screen.getByRole('option', { name: /Alpha/ }).getAttribute('aria-selected')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
  })

  it('a tap picks, commits, closes and returns focus to the trigger; the hidden input follows', () => {
    const onChange = vi.fn()
    const { container } = render(
      <Select
        name="f"
        defaultValue="a"
        options={OPTIONS}
        onChange={(e) => onChange(e.target.value)}
      />,
    )
    const trigger = screen.getByRole('combobox')
    selectOption(trigger, 'b')
    expect(onChange).toHaveBeenCalledWith('b')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(container.querySelector<HTMLInputElement>('input[type="hidden"][name="f"]')?.value).toBe(
      'b',
    )
  })

  it('a disabled option cannot be picked', () => {
    const onChange = vi.fn()
    render(<Select value="a" options={OPTIONS} onChange={(e) => onChange(e.target.value)} />)
    const trigger = screen.getByRole('combobox')
    expect(() => selectOption(trigger, 'c')).toThrow(/disabled/)
    fireEvent.click(screen.getByRole('option', { name: /Gamma/ }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('is keyboard operable: arrows skip the disabled row, Enter picks, Escape closes only the list', () => {
    const onChange = vi.fn()
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    try {
      render(<Select value="a" options={OPTIONS} onChange={(e) => onChange(e.target.value)} />)
      fireEvent.click(screen.getByRole('combobox'))
      const list = screen.getByRole('listbox')
      expect(document.activeElement).toBe(list)
      // Starts on Alpha; the next enabled row is Beta (Gamma is disabled).
      fireEvent.keyDown(list, { key: 'ArrowDown' })
      fireEvent.keyDown(list, { key: 'Enter' })
      expect(onChange).toHaveBeenCalledWith('b')
      fireEvent.click(screen.getByRole('combobox'))
      outer.mockClear()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(outer).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', outer)
    }
  })

  it('opened in a dialog the sheet mounts inside it, and a click in it does not reach the row around the select', () => {
    const rowClick = vi.fn()
    render(
      <dialog open>
        <table>
          <tbody>
            <tr onClick={rowClick}>
              <td>
                <Select value="a" options={OPTIONS} onChange={() => {}} />
              </td>
            </tr>
          </tbody>
        </table>
      </dialog>,
    )
    fireEvent.click(screen.getByRole('combobox'))
    rowClick.mockClear()
    const sheet = document.querySelector('[aria-modal="true"]')
    expect(sheet?.closest('dialog[open]')).not.toBeNull()
    fireEvent.click(screen.getByRole('option', { name: /Beta/, hidden: true }))
    expect(rowClick).not.toHaveBeenCalled()
  })

  it('bare keeps its chrome-less trigger and still opens the sheet', () => {
    render(<Select bare value="a" options={OPTIONS} onChange={() => {}} />)
    const trigger = screen.getByRole('combobox')
    expect(trigger.className).toContain('bg-transparent')
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('a long list searches and mounts only a window of rows', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      value: `v${String(i)}`,
      label: `Row ${String(i)}`,
    }))
    render(<Select value="v0" options={many} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.getAllByRole('option').length).toBeLessThan(100)
    fireEvent.change(screen.getByTestId('selector-search'), { target: { value: 'Row 399' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Row 399'])
  })

  it('on a desktop window the list stays a floating listbox', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    render(<Select value="a" options={OPTIONS} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('listbox').style.position).toBe('fixed')
  })
})

describe('Dropdown, KebabMenu and MultiSelectDropdown on a phone', () => {
  it('Dropdown items open in a sheet and run + close on tap', () => {
    const run = vi.fn()
    render(
      <Dropdown>
        <DropdownTrigger aria-label="Actions">Open</DropdownTrigger>
        <DropdownContent>
          <DropdownItem onClick={run}>Rename</DropdownItem>
        </DropdownContent>
      </Dropdown>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(run).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Dropdown Escape closes only the sheet', () => {
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    try {
      render(
        <Dropdown>
          <DropdownTrigger>Open</DropdownTrigger>
          <DropdownContent>
            <DropdownItem>One</DropdownItem>
          </DropdownContent>
        </Dropdown>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      outer.mockClear()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(outer).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', outer)
    }
  })

  it('KebabMenu opens a sheet titled "More actions" with touch-sized rows, disabled rows stay inert', () => {
    const run = vi.fn()
    const never = vi.fn()
    render(
      <KebabMenu
        items={[
          { id: 'a', label: 'Snapshot', onClick: run },
          { id: 'b', label: 'Reboot', onClick: never, disabled: true },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /More actions/ }))
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('More actions')).toBeTruthy()
    const reboot = within(sheet).getByRole('button', { name: 'Reboot' })
    fireEvent.click(reboot)
    expect(never).not.toHaveBeenCalled()
    const snapshot = within(sheet).getByRole('button', { name: 'Snapshot' })
    expect(snapshot.className).toContain('min-h-11')
    fireEvent.click(snapshot)
    expect(run).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('MultiSelectDropdown toggles live in the sheet and Done closes it', () => {
    const picked: string[][] = []
    function Host() {
      return (
        <MultiSelectDropdown
          label="Types"
          options={[
            { id: 'camera', label: 'Camera' },
            { id: 'sensor', label: 'Sensor' },
          ]}
          selected={[]}
          onChange={(n) => picked.push([...n])}
        />
      )
    }
    render(<Host />)
    fireEvent.click(screen.getByRole('button', { name: /Types/ }))
    fireEvent.click(screen.getByRole('option', { name: /Sensor/ }))
    expect(picked).toEqual([['sensor']])
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.mouseDown(screen.getByRole('option', { name: /Camera/ }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    act(() => {
      screen.getByTestId('selector-done').click()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
