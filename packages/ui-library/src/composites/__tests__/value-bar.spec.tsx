/** The bar of a device value: what sends it, and what never does. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HOLD_MS, SCROLL_REST_MS } from '../../hooks/use-bar-gesture'
import { ValueBar, type ValueBarProps } from '../value-bar'

const send = vi.fn<(value: number) => Promise<boolean>>()

function bar(over: Partial<ValueBarProps> = {}) {
  return (
    <ValueBar
      ariaLabel="Brightness"
      value={40}
      min={0}
      max={100}
      step={1}
      valueText={(v) => `${v}%`}
      onCommit={send}
      {...over}
    />
  )
}
const slider = (): HTMLElement => screen.getByRole('slider', { name: 'Brightness' })
const shown = (): string | null => slider().getAttribute('aria-valuetext')

type Kind = 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel'
const touch = (kind: Kind, clientX: number, clientY: number): boolean =>
  fireEvent[kind](slider(), { pointerId: 1, pointerType: 'touch', button: 0, clientX, clientY })

beforeEach(() => {
  vi.useFakeTimers()
  vi.advanceTimersByTime(10_000)
  send.mockReset().mockResolvedValue(true)
  // 200 wide and 100 tall.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 200, 100),
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('sends a drag once, where it was let go', () => {
  render(bar())
  touch('pointerDown', 80, 50)
  touch('pointerMove', 100, 52)
  touch('pointerMove', 150, 52)
  expect(shown()).toBe('75%')
  expect(send).not.toHaveBeenCalled()
  touch('pointerUp', 160, 52)
  expect(send.mock.calls).toEqual([[80]])
})

it.each([
  'horizontal',
  'vertical',
] as const)('a scroll that starts on a %s bar changes nothing', (orientation) => {
  render(bar({ orientation }))
  touch('pointerDown', 80, 50)
  touch('pointerMove', 82, 62)
  // Sideways after that is still the same scroll.
  touch('pointerMove', 190, 90)
  touch('pointerUp', 190, 90)
  expect(shown()).toBe('40%')
  expect(send).not.toHaveBeenCalled()
})

it('a touch the browser takes back sends nothing', () => {
  render(bar())
  touch('pointerDown', 80, 50)
  touch('pointerMove', 150, 50)
  touch('pointerCancel', 150, 50)
  expect(shown()).toBe('40%')
  expect(send).not.toHaveBeenCalled()
})

it('a finger that rests on an upright bar takes it, and the page stays', () => {
  render(bar({ orientation: 'vertical' }))
  touch('pointerDown', 80, 50)
  expect(fireEvent.touchMove(slider())).toBe(true)
  act(() => void vi.advanceTimersByTime(HOLD_MS))
  expect(fireEvent.touchMove(slider())).toBe(false)
  touch('pointerMove', 80, 20)
  touch('pointerUp', 80, 20)
  expect(send.mock.calls).toEqual([[80]])
})

it('a tap sets the value, but not the one that stops the page', () => {
  render(bar())
  fireEvent.scroll(window)
  touch('pointerDown', 100, 50)
  touch('pointerUp', 100, 50)
  expect(send).not.toHaveBeenCalled()
  vi.advanceTimersByTime(SCROLL_REST_MS)
  touch('pointerDown', 100, 50)
  touch('pointerUp', 100, 50)
  expect(send.mock.calls).toEqual([[50]])
})

it('goes back when the command did not run, and to what the hub says when it did', async () => {
  send.mockResolvedValue(false)
  const { rerender } = render(bar())
  const tap = async (): Promise<void> => {
    touch('pointerDown', 100, 50)
    await act(async () => void touch('pointerUp', 100, 50))
  }
  await tap()
  expect(send).toHaveBeenCalledWith(50)
  expect(shown()).toBe('40%')
  send.mockResolvedValue(true)
  await tap()
  expect(shown()).toBe('50%')
  rerender(bar({ value: 48 }))
  expect(shown()).toBe('48%')
})

it('is a slider from the keyboard: the keys show, letting go sends', () => {
  render(bar({ step: 5 }))
  fireEvent.keyDown(slider(), { key: 'ArrowUp' })
  fireEvent.keyDown(slider(), { key: 'ArrowUp' })
  expect(shown()).toBe('50%')
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyUp(slider(), { key: 'ArrowUp' })
  expect(send.mock.calls).toEqual([[50]])
  fireEvent.keyDown(slider(), { key: 'Tab' })
  fireEvent.keyUp(slider(), { key: 'Tab' })
  expect(send).toHaveBeenCalledTimes(1)
})

it('takes nothing when it is disabled, and says that nobody reported a value', () => {
  render(bar({ disabled: true, value: null }))
  touch('pointerDown', 100, 50)
  touch('pointerUp', 100, 50)
  fireEvent.keyDown(slider(), { key: 'End' })
  fireEvent.keyUp(slider(), { key: 'End' })
  expect(send).not.toHaveBeenCalled()
  expect(shown()).toBe('—')
})

it('a blind fills from the top: the more open, the less is drawn', () => {
  const { container } = render(bar({ orientation: 'vertical', fillFrom: 'end', value: 70 }))
  const fill = container.querySelector<HTMLElement>('[data-fill]')
  expect(fill?.style.height).toMatch(/^30(\.0+\d)?%$/)
  expect(fill?.className).toContain('top-0')
})

it('in steps, a finger picks the one under it, and only the near end is none', () => {
  const { container } = render(bar({ segments: 4, step: 25, value: 50 }))
  expect(container.querySelectorAll('[data-segment="lit"]')).toHaveLength(2)
  expect(container.querySelectorAll('[data-segment]')).toHaveLength(4)
  touch('pointerDown', 5, 50)
  touch('pointerUp', 5, 50)
  touch('pointerDown', 110, 50)
  touch('pointerMove', 0, 50)
  touch('pointerUp', 0, 50)
  expect(send.mock.calls).toEqual([[25], [0]])
})

it('only shows a value nobody may drag, at full strength', () => {
  render(bar({ readOnly: true }))
  const meter = screen.getByRole('meter', { name: 'Brightness' })
  expect(meter.getAttribute('aria-valuetext')).toBe('40%')
  expect(meter.className).not.toContain('opacity-50')
  expect(meter.getAttribute('tabindex')).toBeNull()
  fireEvent.pointerDown(meter, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100 })
  fireEvent.pointerUp(meter, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100 })
  expect(send).not.toHaveBeenCalled()
})
