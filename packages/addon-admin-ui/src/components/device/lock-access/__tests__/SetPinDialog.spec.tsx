/**
 * The PIN is a secret (planning#1234): gone from the component's state the moment it is
 * handed to the call, never echoed, and a bad PIN never reaches the call.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SetPinDialog } from '../SetPinDialog'

afterEach(cleanup)

function input(): HTMLInputElement {
  return screen.getByTestId('lock-pin-input') as HTMLInputElement
}

describe('SetPinDialog', () => {
  it('clears the PIN from state before the call settles, and hands it over exactly once', async () => {
    let finish: () => void = () => undefined
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const onClose = vi.fn()
    render(<SetPinDialog userName="Anna" onSubmit={onSubmit} onClose={onClose} />)

    fireEvent.change(input(), { target: { value: '482910' } })
    expect(input().value).toBe('482910')
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))

    // The call is still in flight: the field is already empty and nothing shows the PIN.
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith('482910')
    expect(input().value).toBe('')
    expect(document.body.textContent).not.toContain('482910')

    finish()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(document.body.textContent).not.toContain('482910')
  })

  it('clears the PIN even when the call fails', async () => {
    const onSubmit = vi.fn(() => Promise.reject(new Error('boom')))
    const onClose = vi.fn()
    render(<SetPinDialog userName="Anna" onSubmit={onSubmit} onClose={onClose} />)
    fireEvent.change(input(), { target: { value: '1234' } })
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))
    expect(input().value).toBe('')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('refuses a PIN that is not 4 to 10 digits, naming the problem and never the value', () => {
    const onSubmit = vi.fn(() => Promise.resolve())
    render(<SetPinDialog userName="Anna" onSubmit={onSubmit} onClose={vi.fn()} />)

    fireEvent.change(input(), { target: { value: '12a4' } })
    expect(screen.getByText('Digits only.')).toBeTruthy()
    expect((screen.getByTestId('lock-pin-confirm') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(input(), { target: { value: '123' } })
    expect(screen.getByText('Use 4 to 10 digits.')).toBeTruthy()
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('Cancel leaves no PIN behind and never calls the lock', () => {
    const onSubmit = vi.fn(() => Promise.resolve())
    const onClose = vi.fn()
    render(<SetPinDialog userName="Anna" onSubmit={onSubmit} onClose={onClose} />)
    fireEvent.change(input(), { target: { value: '482910' } })
    fireEvent.click(screen.getByText('Cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
    cleanup()
    // A reopened dialog starts empty and the old value is nowhere in the page.
    render(<SetPinDialog userName="Anna" onSubmit={onSubmit} onClose={onClose} />)
    expect(input().value).toBe('')
    expect(document.body.textContent).not.toContain('482910')
  })

  it('Escape closes the dialog and leaves no PIN behind', () => {
    const onClose = vi.fn()
    render(<SetPinDialog userName="Anna" onSubmit={vi.fn()} onClose={onClose} />)
    fireEvent.change(input(), { target: { value: '482910' } })
    // The library dialog is a native <dialog>: Escape is its `cancel` then `close` event.
    fireEvent(screen.getByTestId('lock-pin-dialog'), new Event('close'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('482910')
  })
})
