// @vitest-environment jsdom
/** The pad alone: what empties it, so that no guard of the sheet above hides one of its own. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AlarmCodePad } from '../alarm/AlarmCodePad'
import { fireAppState } from './host-stubs/react-native'
import { change, resetHost } from './host-stubs/viewer-kit'

const sent = vi.fn<(code: string) => void>()
const pad = (disabled = false) => (
  <AlarmCodePad
    title="Code to disarm"
    submitLabel="Disarm"
    sending={false}
    disabled={disabled}
    onSubmit={sent}
    onCancel={() => {}}
  />
)
const key = (name: string) => screen.getByRole('button', { name })
const type = (code: string): void => {
  for (const digit of code) fireEvent.click(key(digit))
}
const dots = (): number => screen.queryAllByTestId('code-dot').length

beforeEach(() => {
  resetHost()
  sent.mockClear()
})
afterEach(() => cleanup())

describe('the code pad', () => {
  it('has no text field, and says no digit it holds', () => {
    render(pad())
    type('73')
    expect(document.querySelector('input, textarea')).toBeNull()
    expect(screen.getByTestId('code-dots').getAttribute('aria-label')).toBe('Code')
    expect(screen.getByTestId('code-dots').textContent).toBe('')
  })

  it('deletes the last digit, and is emptied by sending', () => {
    render(pad())
    type('738')
    fireEvent.click(key('Delete'))
    fireEvent.click(key('Disarm'))
    expect(sent.mock.calls).toEqual([['73']])
    expect(dots()).toBe(0)
    fireEvent.click(key('Disarm'))
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('is emptied when the app is left', () => {
    render(pad())
    type('73')
    act(() => change({ frameActive: false }))
    expect(dots()).toBe(0)
    act(() => change({ frameActive: true }))
    fireEvent.click(key('Disarm'))
    expect(sent).not.toHaveBeenCalled()
  })

  it('is emptied when nothing can be sent', () => {
    const shown = render(pad())
    type('73')
    shown.rerender(pad(true))
    expect(dots()).toBe(0)
    shown.rerender(pad())
    expect(dots()).toBe(0)
  })

  it('is emptied when the app switcher covers the app, before it is in the background', () => {
    render(pad())
    type('73')
    act(() => fireAppState('inactive'))
    expect(dots()).toBe(0)
    fireEvent.click(key('Disarm'))
    expect(sent).not.toHaveBeenCalled()
  })
})
