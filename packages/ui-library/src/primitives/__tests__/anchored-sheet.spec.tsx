// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MultiSelectDropdown } from '../../composites/multi-select'
import { type UiTextFn, UiTextProvider } from '../../contexts/ui-text'
import { DESKTOP, PHONE, setWindowSize } from '../../selector/web/__tests__/selector-test-utils'
import { Dialog, DialogContent, DialogTitle } from '../dialog'
import { Select } from '../select'

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
]

beforeEach(() => {
  setWindowSize(PHONE.width, PHONE.height)
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false
  }
})
afterEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

describe('AnchoredSheet returns focus to its control', () => {
  it('Escape on a Select sheet focuses the trigger', () => {
    render(<Select aria-label="Mode" value="a" onChange={() => {}} options={OPTIONS} />)
    const trigger = screen.getByRole('combobox')
    trigger.focus()
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('Done on a multi sheet focuses the trigger even when focus sat in the sheet', () => {
    render(
      <MultiSelectDropdown
        label="Types"
        options={[{ id: 'camera', label: 'Camera' }]}
        selected={[]}
        onChange={() => {}}
      />,
    )
    const trigger = screen.getByRole('button', { name: /Types/ })
    fireEvent.click(trigger)
    const done = screen.getByTestId('selector-done')
    done.focus()
    fireEvent.click(done)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})

describe('Escape inside a modal Dialog', () => {
  it('closes only the sheet: the keydown is prevented before the Dialog can cancel', () => {
    const onOpenChange = vi.fn()
    const dialogSaw = vi.fn()
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
          <Select aria-label="Mode" value="a" onChange={() => {}} options={OPTIONS} />
        </DialogContent>
      </Dialog>,
    )
    const host = document.querySelector('dialog')
    expect(host).not.toBeNull()
    host?.addEventListener('keydown', dialogSaw)
    const trigger = screen.getByRole('combobox')
    trigger.focus()
    fireEvent.click(trigger)
    expect(screen.getAllByRole('dialog').length).toBeGreaterThan(1)
    // The browser fires `cancel` on the modal dialog only as the default action
    // of an Escape keydown nobody prevented; fireEvent returns false when prevented.
    const notPrevented = fireEvent.keyDown(document.activeElement ?? trigger, { key: 'Escape' })
    expect(notPrevented).toBe(false)
    expect(dialogSaw).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(host?.open).toBe(true)
    expect(document.activeElement).toBe(trigger)
    // With no sheet open the same Escape is left alone (the Dialog may cancel).
    expect(fireEvent.keyDown(trigger, { key: 'Escape' })).toBe(true)
  })
})

describe('AnchoredSheet inside a sheet-shaped dialog', () => {
  // jsdom has no layout: this pins the class. What it prevents was measured in WebKit at 390x844,
  // where the sheet of a select ended one dialog height below the top of the screen.
  it('its surface is the containing block of the fixed scrim and sheet, not the dialog', () => {
    render(
      <Dialog open>
        <DialogContent placement="sheet-on-mobile">
          <DialogTitle>Edit</DialogTitle>
          <Select aria-label="Mode" value="a" onChange={() => {}} options={OPTIONS} />
        </DialogContent>
      </Dialog>,
    )
    fireEvent.click(screen.getByRole('combobox'))
    const surface = document.querySelector('dialog [aria-modal="true"]')?.parentElement
    expect(surface?.className.split(' ')).toEqual(
      expect.arrayContaining(['fixed', 'inset-0', 'h-dvh', 'contain-layout']),
    )
  })
})

describe('the sheet strings follow the UI text catalogue', () => {
  it('shows host-translated Done and search words', () => {
    const t: UiTextFn = (key, fallback) =>
      key === 'uiLibrary.selector.done' ? 'Fatto' : typeof fallback === 'string' ? fallback : ''
    render(
      <UiTextProvider t={t}>
        <MultiSelectDropdown
          label="Tipi"
          options={[{ id: 'camera', label: 'Camera' }]}
          selected={[]}
          onChange={() => {}}
        />
      </UiTextProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Tipi/ }))
    expect(screen.getByTestId('selector-done').textContent).toBe('Fatto')
  })
})

describe('Select arrows drive what the sheet shows', () => {
  it('ArrowDown moves the drawn active row and Enter commits it', () => {
    const onChange = vi.fn()
    render(
      <Select
        aria-label="Mode"
        value="a"
        onChange={(e) => onChange(e.target.value)}
        options={OPTIONS}
      />,
    )
    const trigger = screen.getByRole('combobox')
    trigger.focus()
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('b')
  })
})
