/** A video the web view did not start gets a press that starts it. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlayWhenBlocked } from '../PlayWhenBlocked'

const LONG_MS = 5000

function openVideo({ paused, stream }: { readonly paused: boolean; readonly stream: boolean }) {
  render(
    <PlayWhenBlocked>
      <video data-testid="video" />
    </PlayWhenBlocked>,
  )
  const video = screen.getByTestId('video')
  const play = vi.fn(async () => {
    Object.defineProperty(video, 'paused', { value: false, configurable: true })
  })
  Object.defineProperty(video, 'paused', { value: paused, configurable: true })
  Object.defineProperty(video, 'srcObject', { value: stream ? {} : null, configurable: true })
  Object.defineProperty(video, 'play', { value: play })
  return play
}

const later = (): void => act(() => void vi.advanceTimersByTime(LONG_MS))
const button = (): HTMLElement | null =>
  screen.queryByRole('button', { name: 'Play the live view' })

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('offers the press while the video stays paused, and goes once it plays', async () => {
  const play = openVideo({ paused: true, stream: true })
  expect(button()).toBeNull()
  later()
  const shown = button()
  if (!shown) throw new Error('no button')
  await act(async () => void fireEvent.click(shown))
  expect(play).toHaveBeenCalledOnce()
  expect(button()).toBeNull()
})

it.each([
  ['the video plays', { paused: false, stream: true }],
  ['no picture arrived yet', { paused: true, stream: false }],
])('offers nothing when %s', (_, video) => {
  openVideo(video)
  later()
  expect(button()).toBeNull()
})
