// @vitest-environment jsdom
/**
 * Sliding on the letter index (planning#1800): the letter under the finger lights up and is drawn
 * large, and the list moves when the finger leaves or rests, not at every letter passed.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import { haptics } from '@dominevo/viewer-kit'
import { MediaLetterRail } from '../components/MediaLetterRail.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { measuredAt } from './host-stubs/react-native.js'
import { mountScreen } from './mount.js'

const LETTERS = ['A', 'B', 'C', 'D'].map((letter) => ({ letter, cursor: `c${letter}` }))
// A rail 400 high from y=100 with four letters of 28: they stand together in its middle, from 244.
const TOP = 100
const HEIGHT = 400
const yOf = (letter: string): number =>
  244 + 14 + 28 * LETTERS.findIndex((l) => l.letter === letter)

const taps = vi.spyOn(haptics, 'tap')

beforeEach(() => {
  taps.mockClear()
  vi.useFakeTimers()
  measuredAt.set('media-letter-rail', { pageY: TOP, height: HEIGHT })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  measuredAt.clear()
})

function mount() {
  const picked: string[] = []
  const view = mountScreen(
    createElement(MediaLetterRail, {
      letters: LETTERS,
      active: null,
      onPick: (entry) => picked.push(entry.letter),
    }),
  )
  const pan = () => fakeHost.panResponders.at(-1)
  const at = (pageY: number) => ({ nativeEvent: { locationX: 0, locationY: 0, pageY } })
  return {
    view,
    picked,
    pan,
    large: () => view.queryByTestId('media-letter-large')?.textContent ?? null,
    lit: () =>
      LETTERS.map((l) => view.getByTestId(`media-letter-${l.letter}`))
        .filter((e) => e.getAttribute('data-selected') === 'true')
        .map((e) => e.textContent),
    touch: (letter: string) => act(() => pan()?.onPanResponderGrant?.(at(yOf(letter)))),
    slide: (pageY: number) => act(() => pan()?.onPanResponderMove?.(at(pageY), { dx: 0, dy: 0 })),
    release: () => act(() => pan()?.onPanResponderRelease?.({}, { dx: 0, dy: 0 })),
    lose: () => act(() => pan()?.onPanResponderTerminate?.()),
    wait: (ms: number) => act(() => void vi.advanceTimersByTime(ms)),
  }
}

describe('sliding on the letter index', () => {
  it('takes the finger from the letters under it and does not give it up', () => {
    const { pan } = mount()
    expect(pan()?.onStartShouldSetPanResponderCapture?.()).toBe(true)
    expect(pan()?.onPanResponderTerminationRequest?.()).toBe(false)
  })

  it('lights the letter under the finger and draws it large, with a tap at each change', () => {
    const { touch, slide, large, lit, picked } = mount()
    expect(large()).toBeNull()
    touch('A')
    expect([large(), lit()]).toEqual(['A', ['A']])
    slide(yOf('A') + 3)
    expect(taps).toHaveBeenCalledTimes(1)
    slide(yOf('C'))
    expect([large(), lit()]).toEqual(['C', ['C']])
    expect(taps).toHaveBeenCalledTimes(2)
    expect(picked).toEqual([])
  })

  it('a finger past either end stays on the end letter', () => {
    const { touch, slide, large } = mount()
    touch('B')
    slide(TOP - 50)
    expect(large()).toBe('A')
    slide(TOP + HEIGHT + 50)
    expect(large()).toBe('D')
  })

  it('a touch on the empty rail above the letters is nothing', () => {
    const { pan, large, release, picked } = mount()
    act(() =>
      pan()?.onPanResponderGrant?.({
        nativeEvent: { locationX: 0, locationY: 0, pageY: TOP + 20 },
      }),
    )
    expect(large()).toBeNull()
    release()
    expect(picked).toEqual([])
  })

  it('moves the list when the finger rests on a letter, once', () => {
    const { touch, slide, wait, release, picked, large } = mount()
    touch('A')
    wait(100)
    slide(yOf('B'))
    wait(249)
    expect(picked).toEqual([])
    wait(1)
    expect(picked).toEqual(['B'])
    slide(yOf('B') + 2)
    wait(1_000)
    expect(large()).toBe('B')
    release()
    expect(picked).toEqual(['B'])
    expect(large()).toBeNull()
  })

  it('goes back to a letter it left and rests there again', () => {
    const { touch, slide, wait, picked } = mount()
    touch('A')
    wait(250)
    slide(yOf('B'))
    wait(250)
    slide(yOf('A'))
    wait(250)
    expect(picked).toEqual(['A', 'B', 'A'])
  })

  it('moves the list at the release, and not again when the rest would have ended', () => {
    const { touch, slide, release, wait, picked, large } = mount()
    touch('A')
    slide(yOf('D'))
    release()
    expect(picked).toEqual(['D'])
    expect(large()).toBeNull()
    wait(1_000)
    expect(picked).toEqual(['D'])
  })

  it('a finger the system took hides the large letter and picks nothing', () => {
    const { touch, slide, lose, wait, picked, large, lit } = mount()
    touch('A')
    slide(yOf('C'))
    lose()
    wait(1_000)
    expect([large(), lit(), picked]).toEqual([null, [], []])
  })

  it('a rail that leaves the page under a resting finger picks nothing', () => {
    const { view, touch, wait, picked } = mount()
    touch('C')
    view.unmount()
    wait(1_000)
    expect(picked).toEqual([])
  })

  it('a single tap picks its letter, each time', () => {
    const { touch, release, wait, picked } = mount()
    touch('C')
    release()
    wait(1_000)
    touch('C')
    release()
    expect(picked).toEqual(['C', 'C'])
  })

  it('a screen reader presses a letter as before', () => {
    const { view, picked } = mount()
    fireEvent.click(view.getByLabelText('Jump to B'))
    expect(picked).toEqual(['B'])
  })

  it('a browser click that follows the release does not pick a second time', () => {
    const { view, touch, release, wait, picked } = mount()
    touch('B')
    release()
    fireEvent.click(view.getByLabelText('Jump to B'))
    expect(picked).toEqual(['B'])
    wait(10)
    fireEvent.click(view.getByLabelText('Jump to B'))
    expect(picked).toEqual(['B', 'B'])
  })

  it('the large letter takes no touches', () => {
    const { view, touch } = mount()
    touch('A')
    const large = view.getByTestId('media-letter-large')
    expect(large.getAttribute('data-pointer-events')).toBe('none')
  })
})
