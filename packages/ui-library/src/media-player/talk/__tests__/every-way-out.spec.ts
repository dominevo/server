/**
 * However a talk ends, and whatever it was doing: the microphone is given back at once, the page is told one
 * end, nothing is left running here, and the speaker of the camera is given back: by the player, and not by the
 * hub after its 5 s of silence, except where `lateFor` says that nobody can.
 *
 * Disarm (each was run): no `microphone.close()` in `over` -> every row; `givesBack` without its
 * `talk.stop` -> "released while the hub opens it"; `fits` not called by `shows` -> "another stream",
 * "connection"; `hidden` -> "hidden page"; `leavesLive` without `fits` -> "recording".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flush } from '../../view/__tests__/view-rig'
import type { TalkEnd } from '../talk-news'
import { shown, talkRig, type TalkRig } from './talk-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** Each step takes a second, so that every phase can be met in its middle. */
const PHASES = [
  ['asking for the microphone', 500],
  ['asking for the session', 1_500],
  ['waiting for talk.started', 2_500],
  ['talking', 3_500],
] as const

type Phase = (typeof PHASES)[number][0]

interface Way {
  readonly name: string
  readonly reason: TalkEnd
  /** The phases in which the session comes to a stream that is gone, or does not take it any more. */
  readonly lateFor: readonly Phase[]
  readonly go: (talk: TalkRig) => void | Promise<void>
}

const WAYS: readonly Way[] = [
  {
    name: 'released',
    reason: 'released',
    lateFor: [],
    go: ({ view }) => view.session.talk.stop(),
  },
  {
    name: 'lost connection',
    reason: 'connection-lost',
    // `talk.start` was still on its way.
    lateFor: ['asking for the session', 'waiting for talk.started'],
    go: ({ view, hub }) => {
      const socket = view.hub.last()
      socket.drop(1006)
      hub.lost(socket)
    },
  },
  {
    name: 'hidden page',
    reason: 'page-hidden',
    lateFor: [],
    go: ({ view }) => view.session.hidden(),
  },
  {
    name: 'into a recording',
    reason: 'recording',
    lateFor: ['asking for the session'],
    go: ({ view }) => view.session.timeline.seek(5),
  },
  {
    name: 'another stream',
    reason: 'stream-changed',
    lateFor: ['asking for the session'],
    go: async ({ view }) => {
      view.session.setQuality('high')
      await view.drawn()
    },
  },
  {
    name: 'view closed',
    reason: 'view-closed',
    lateFor: ['asking for the session'],
    go: ({ view }) => view.session.close(),
  },
]

const slow = async (): Promise<TalkRig> => {
  const talk = talkRig()
  Object.assign(talk.times, { microphoneMs: 1_000, requestMs: 1_000, startMs: 1_000 })
  return shown(talk)
}

describe.each(WAYS)('$name', ({ reason, lateFor, go }) => {
  it.each(PHASES)('while %s', async (phase, afterMs) => {
    const talk = await slow()
    talk.view.session.talk.start()
    await flush(afterMs)
    expect(talk.last()?.state).toBe(afterMs > 3_000 ? 'talking' : 'starting')
    expect(talk.microphone.isOpen).toBe(true)
    const spoken = talk.view.hub.sockets.flatMap(({ voice }) => voice).length
    expect(spoken > 0).toBe(afterMs > 3_000)

    await go(talk)
    expect(talk.microphone.isOpen).toBe(false)
    const ends = () => talk.news().filter(({ state }) => state === 'ended' || state === 'refused')
    expect(ends()).toMatchObject([{ state: 'ended', reason }])

    await flush(10_000)
    expect(ends()).toHaveLength(1)
    expect(talk.microphone).toMatchObject({ opened: 1, closed: 1 })
    expect(talk.hub.session).toBeNull()
    expect(talk.hub.isSpeakerHeld).toBe(false)
    const { endings } = talk.hub
    if (phase === 'asking for the microphone') expect(endings).toEqual([])
    else {
      expect(endings).toHaveLength(1)
      expect(endings[0] === 'silence').toBe(lateFor.includes(phase))
    }
    const after = talk.view.hub.sockets.flatMap(({ voice }) => voice).length
    expect(after).toBe(spoken)
    talk.view.session.close()
    talk.view.link.close()
    await flush(10_000)
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('released while the hub opens it: the session goes back through the stream, not by its number', async () => {
  const talk = await slow()
  talk.view.session.talk.start()
  await flush(1_500)
  talk.view.session.talk.stop()
  await flush(1_000)
  expect(talk.view.hub.last().said('talk.start')).toHaveLength(1)
  expect(talk.view.hub.last().said('talk.stop')).toHaveLength(1)
  await flush(1_100)
  expect(talk.hub.session).toBeNull()
  expect(talk.hub.requests).toEqual([null])
  // Only the person's own end was told.
  expect(talk.news().map(({ state }) => state)).toEqual(['idle', 'idle', 'starting', 'ended'])
})
