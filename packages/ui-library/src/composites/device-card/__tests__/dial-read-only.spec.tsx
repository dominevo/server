/** A dial that is only drawn, on a page that scrolls. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Dial } from '../parts/Dial'

afterEach(cleanup)

it('shows its value and its band, and no finger or key moves it', () => {
  const send = vi.fn()
  render(
    <Dial
      readOnly
      value={21}
      min={5}
      max={30}
      step={0.5}
      tone="heat"
      ariaLabel="Target"
      onInput={send}
      onCommit={send}
      gauge={{ marker: null, band: { from: 19.5, to: 21, waits: false } }}
      testId="dial"
    />,
  )
  const dial = screen.getByRole('meter', { name: 'Target' })
  expect(dial.getAttribute('aria-valuenow')).toBe('21')
  // `dc-dial` takes the touch from the page.
  expect(dial.classList.contains('dc-dial')).toBe(false)
  expect(screen.getByTestId('dial-band').getAttribute('fill')).toBe('none')
  fireEvent.pointerDown(dial, { pointerId: 1, clientX: 50, clientY: 10 })
  fireEvent.pointerMove(dial, { pointerId: 1, clientX: 90, clientY: 10 })
  fireEvent.pointerUp(dial, { pointerId: 1 })
  fireEvent.keyDown(dial, { key: 'ArrowUp' })
  expect(send).not.toHaveBeenCalled()
})
