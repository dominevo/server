// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Popover, PopoverTrigger, PopoverContent } from '../popover'
import { Select } from '../select'

describe('PopoverContent portal', () => {
  it('mounts content on document.body outside an overflow ancestor', () => {
    render(
      <div style={{ overflow: 'hidden', height: 20 }}>
        <Popover>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent>Menu body</PopoverContent>
        </Popover>
      </div>,
    )
    fireEvent.click(screen.getByText('Open'))
    const body = screen.getByText('Menu body')
    expect(document.body.contains(body)).toBe(true)
    expect(body.closest('[style*="overflow"]')).toBeNull()
  })

  it('mounts inside the enclosing <dialog> so a modal dialog does not hide or disable it', () => {
    const showPopover = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: showPopover,
    })
    render(
      <dialog open>
        <Popover>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent>Menu body</PopoverContent>
        </Popover>
      </dialog>,
    )
    fireEvent.click(screen.getByText('Open'))
    const body = screen.getByText('Menu body')
    expect(body.closest('dialog')).not.toBeNull()
    expect(body.closest('[popover="manual"]')).not.toBeNull()
    expect(showPopover).toHaveBeenCalled()
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
  })

  it('Escape closes the popover and is marked handled so a dialog around it stays open', () => {
    render(
      <dialog open>
        <Popover>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent>Menu body</PopoverContent>
        </Popover>
      </dialog>,
    )
    fireEvent.click(screen.getByText('Open'))
    const notPrevented = fireEvent.keyDown(document, { key: 'Escape' })
    expect(notPrevented).toBe(false)
    expect(screen.queryByText('Menu body')).toBeNull()
  })

  it('a press in a list opened from the content keeps the popover open; one outside closes it', () => {
    render(
      <Popover>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>
          <Select
            aria-label="Mode"
            value="a"
            onChange={() => undefined}
            options={[
              { value: 'a', label: 'First' },
              { value: 'b', label: 'Second' },
            ]}
          />
        </PopoverContent>
      </Popover>,
    )
    fireEvent.click(screen.getByText('Open'))
    fireEvent.click(screen.getByLabelText('Mode'))
    const option = screen.getByRole('option', { name: 'Second' })
    expect(screen.getByRole('dialog').contains(option)).toBe(false)
    fireEvent.mouseDown(option)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
