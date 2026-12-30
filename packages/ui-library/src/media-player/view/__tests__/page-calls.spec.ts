/**
 * What a page hears it may answer at once, in the middle of a change: it closes the view, or goes on to
 * something else. What it asked for last holds, and what was being done before opens nothing more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shown as talks, talkRig } from '../../talk/__tests__/talk-rig'
import type { ClipNews } from '../clip-news'
import type { LiveViewState } from '../session-types'
import {
  CLIP,
  CLIP_FEATURES,
  type ClipRig,
  type ClipRigOptions,
  clipRig,
  clipView,
  NOON,
} from './clip-hub'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const LONG_MS = 180_000
const OTHER = { ...CLIP, clipId: 'other' } as const
const THIRD = { ...CLIP, clipId: 'third' } as const

type Does = (view: ClipRig) => void

/** The first time only. */
function once<T>(isIt: (said: T) => boolean, does: () => void): (said: T) => void {
  let isDone = false
  return (said) => {
    if (isDone || !isIt(said)) return
    isDone = true
    does()
  }
}
const onClip = (view: ClipRig, isIt: (news: ClipNews) => boolean, does: Does): void =>
  void view.events.clip.mockImplementation(once(isIt, () => does(view)))
const onState = (view: ClipRig, isIt: (state: LiveViewState) => boolean, does: Does): void =>
  void view.events.state.mockImplementation(once(isIt, () => does(view)))

const isOver = ({ kind }: ClipNews): boolean => kind === 'over'
const asked = (view: ClipRig): readonly string[] =>
  view.opens().map(({ start }) => (start.kind === 'clip' ? start.clipId : start.kind))
const states = (view: ClipRig): readonly string[] =>
  view.events.state.mock.calls.map(([{ state }]) => state)

async function camera(options: ClipRigOptions = {}): Promise<ClipRig> {
  const view = clipRig(options)
  view.session.start()
  await view.plays(200)
  return view
}

describe('told that a clip is over, for another one', () => {
  it('a page that closes the view gets nothing dialled', async () => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.close())
    view.session.clip.open(OTHER)
    await flush(LONG_MS)
    expect(view.clips.dials).toBe(1)
    expect(view.openStreams()).toEqual([])
  })

  it('a page that opens a third one has that one alone', async () => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.clip.open(THIRD))
    view.session.clip.open(OTHER)
    await view.plays(1_000)
    expect(asked(view)).toEqual([CLIP.clipId, THIRD.clipId])
    expect(view.openStreams()).toHaveLength(1)
    expect(view.of('over')).toHaveLength(1)
    expect(view.clipStates().at(-1)).toBe('playing')
  })

  it('a page that goes live is live', async () => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.timeline.goLive())
    view.session.clip.open(OTHER)
    await view.plays(1_000)
    expect(asked(view)).toEqual([CLIP.clipId, 'live'])
    expect(view.events.state.mock.calls.at(-1)?.[0]).toEqual({ state: 'playing' })
  })
})

describe('told that a clip is over, for the camera', () => {
  it.each<readonly [string, Does]>([
    ['live', ({ session }) => session.timeline.goLive()],
    ['a recording', ({ session }) => session.timeline.seek(NOON)],
    ['a drag', ({ session }) => session.timeline.scrubStart()],
  ])('on the way to %s, a page that opens another one has that one alone', async (_, leaves) => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.clip.open(OTHER))
    leaves(view)
    await view.plays(1_000)
    expect(asked(view)).toEqual([CLIP.clipId, OTHER.clipId])
    expect(view.clipStates().at(-1)).toBe('playing')
    // And the way back is free.
    view.session.timeline.goLive()
    await view.plays(500)
    expect(asked(view).at(-1)).toBe('live')
  })

  it('a page that goes to another moment is there', async () => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.timeline.seek(NOON + 60_000))
    view.session.timeline.seek(NOON)
    await view.plays(500)
    expect(view.opens().map(({ start }) => start)).toEqual([
      expect.objectContaining({ kind: 'clip' }),
      { kind: 'recorded', atMs: NOON + 60_000 },
    ])
  })

  it('a page that closes the view connects no more', async () => {
    const view = await clipView()
    onClip(view, isOver, ({ session }) => session.close())
    view.session.timeline.goLive()
    const told = states(view).length
    await flush(LONG_MS)
    expect(asked(view)).toEqual([CLIP.clipId])
    // Told in the middle of the way, and nothing after it.
    expect(states(view).slice(0, told)).toEqual(['connecting', 'connecting', 'playing'])
    expect(states(view)).toHaveLength(told)
  })
})

describe('a clip that ends', () => {
  it('tells it before the view says that nothing is tried', async () => {
    const view = await clipView()
    view.clips.newest.ends('source-lost')
    await flush()
    const [erredAt = 0] = view.events.state.mock.invocationCallOrder.slice(-1)
    expect(states(view).at(-1)).toBe('error')
    expect(view.events.clip.mock.invocationCallOrder.at(-1)).toBeLessThan(erredAt)
  })

  it.each<readonly [string, Does, string]>([
    ['goes live', ({ session }) => session.timeline.goLive(), 'live'],
    ['opens another one', ({ session }) => session.clip.open(OTHER), OTHER.clipId],
  ])('a page that %s when it hears that hears no error of it', async (_, does, next) => {
    const view = await clipView()
    onClip(view, isOver, does)
    view.clips.newest.ends('source-lost')
    await view.plays(1_000)
    expect(states(view)).not.toContain('error')
    expect(states(view).at(-1)).toBe('playing')
    expect(asked(view)).toEqual([CLIP.clipId, next])
  })

  it('a step that is not drawn is told first: the end is that of the clip before all the same', async () => {
    const view = await clipView({ hub: { way: 'file' } })
    view.clips.readMs = 500
    view.session.clip.pause()
    view.session.clip.seek(9_000)
    view.session.clip.step(1, 's')
    onClip(
      view,
      ({ kind }) => kind === 'step',
      ({ session }) => session.clip.open(OTHER),
    )
    view.clips.newest.ends('source-lost')
    await view.plays(1_000)
    const said = view.clipNews()
    const over = said.findIndex(isOver)
    const opening = said.findLastIndex((one) => one.kind === 'state' && one.state === 'opening')
    expect(view.of('over')).toMatchObject([{ reason: 'source-lost' }])
    expect(over).toBeLessThan(opening)
    expect(view.clipStates().at(-1)).toBe('playing')
  })
})

describe('told that a clip is being opened', () => {
  it.each<readonly [string, number, Does]>([
    [
      'by its own state',
      0,
      (view) =>
        onClip(
          view,
          ({ kind }) => kind === 'state',
          ({ session }) => session.close(),
        ),
    ],
    [
      'by that of the view',
      1,
      (view) =>
        onState(
          view,
          ({ state }) => state === 'connecting',
          ({ session }) => session.close(),
        ),
    ],
  ])('%s, a page that closes the view gets nothing dialled', async (_, saidMore, listens) => {
    const view = await camera()
    const told = states(view).length
    listens(view)
    view.session.clip.open(CLIP)
    await flush(LONG_MS)
    expect(states(view).length).toBe(told + saidMore)
    expect(view.clips.dials).toBe(0)
    expect(view.openStreams()).toEqual([])
  })
})

describe('told that the camera fails, a page that opens a clip has the clip alone', () => {
  const opens: Does = ({ session }) => session.clip.open(CLIP)

  it.each<readonly [string, Does]>([
    [
      'by its trouble',
      (view) =>
        view.events.trouble.mockImplementation(
          once(
            () => true,
            () => opens(view),
          ),
        ),
    ],
    ['by its state', (view) => onState(view, () => true, opens)],
  ])('%s', async (_, listens) => {
    const view = await camera()
    view.clips.refusesCamera = 'source-unavailable'
    listens(view)
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await view.plays(1_000)
    const from = states(view).lastIndexOf('playing')
    await flush(LONG_MS)
    expect(asked(view)).toEqual(['live', CLIP.clipId])
    expect(states(view).slice(from)).not.toContain('trying-again')
    expect(states(view)).not.toContain('trying-again')
    expect(states(view)).not.toContain('error')
  })

  it.each([
    ['the picture is taken away', 'revoked'],
    ['the hub does not know it', 'not-found'],
  ] as const)('when %s', async (_, reason) => {
    const view = clipRig()
    view.clips.refusesCamera = reason
    view.events.denied.mockImplementationOnce(() => opens(view))
    view.session.start()
    await view.plays(1_000)
    view.session.setQuality('high')
    await view.plays(LONG_MS)
    expect(asked(view)).toEqual(['live', CLIP.clipId])
    expect(states(view)).not.toContain('error')
  })

  it('when nothing is tried any more', async () => {
    const view = clipRig()
    view.clips.refusesCamera = 'not-found'
    onState(view, ({ state }) => state === 'error', opens)
    view.session.start()
    await view.plays(1_000)
    const socket = view.hub.last()
    await flush(LONG_MS)
    socket.drop(1006)
    await flush(LONG_MS)
    expect(asked(view)).toEqual(['live', CLIP.clipId])
  })

  it('when the camera sleeps', async () => {
    const view = clipRig()
    view.clips.refusesCamera = 'battery-asleep'
    onState(view, ({ state }) => state === 'error', opens)
    view.session.start()
    await view.plays(1_000)
    await flush(LONG_MS)
    expect(asked(view).filter((one) => one === CLIP.clipId)).toHaveLength(1)
    expect(asked(view).at(-1)).toBe(CLIP.clipId)
  })
})

it('a clip whose player breaks as the page goes on to another one leaves that one alone', async () => {
  const view = await clipView()
  view.events.blanked.mockImplementationOnce(() => view.session.clip.open(OTHER))
  Object.defineProperty(view.screen.video, 'error', { configurable: true, value: { code: 3 } })
  view.screen.video.dispatchEvent(new Event('error'))
  await view.plays(1_000)
  expect(view.of('over')).toMatchObject([{ reason: 'left' }])
  expect(view.clipStates().at(-1)).toBe('playing')
})

describe('told that the view begins', () => {
  it('a page that closes it connects to nothing', async () => {
    const view = clipRig()
    onState(
      view,
      () => true,
      ({ session }) => session.close(),
    )
    view.session.start()
    await flush(LONG_MS)
    expect(view.hub.sockets).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each<readonly [string, Does]>([
    [
      'the state of the clip',
      (view) =>
        onClip(
          view,
          () => true,
          ({ session }) => session.close(),
        ),
    ],
    [
      'that of the view',
      (view) =>
        onState(
          view,
          () => view.clipStates().includes('opening'),
          ({ session }) => session.close(),
        ),
    ],
  ])('in a clip, by %s, a page that closes it connects to nothing', async (_, listens) => {
    const view = clipRig({ start: { kind: 'clip', ...CLIP } })
    listens(view)
    view.session.start()
    await flush(LONG_MS)
    expect(view.hub.sockets).toEqual([])
  })

  it.each([
    ['live', undefined],
    ['in a clip', { kind: 'clip', ...CLIP }],
  ] as const)('%s, by its sound, a page that opens a clip has that one alone', async (_, start) => {
    const view = clipRig({ isMuted: false, ...(start === undefined ? {} : { start }) })
    view.events.sound.mockImplementation(
      once(
        () => true,
        () => view.session.clip.open(OTHER),
      ),
    )
    view.session.start()
    await view.plays(1_000)
    expect(asked(view)).toEqual([OTHER.clipId])
    expect(view.clipStates().at(-1)).toBe('playing')
  })
})

it('told that its talk is over, for another quality, a page that goes to a recording is there', async () => {
  const talk = await talks(talkRig())
  const { view } = talk
  view.events.talk.mockImplementation(
    once(
      ({ obstacle }) => obstacle !== null,
      () => view.session.timeline.seek(NOON),
    ),
  )
  view.session.setQuality('high')
  await view.drawn()
  await view.drawn()
  await flush(500)
  expect(view.opens().at(-1)?.start).toEqual({ kind: 'recorded', atMs: NOON })
  expect(view.openStreams()).toHaveLength(1)
})

describe('told what fails, a page that asks for the picture itself has it once', () => {
  const again: Does = ({ session }) => session.reconnect()

  it.each<readonly [string, readonly string[], Does]>([
    [
      'its trouble',
      ['connecting', 'playing'],
      (view) => view.events.trouble.mockImplementationOnce(() => again(view)),
    ],
    [
      'the state after it',
      ['connecting', 'connecting', 'playing'],
      (view) => onState(view, () => true, again),
    ],
  ])('by %s', async (_, heard, listens) => {
    const view = await camera()
    const told = states(view).length
    listens(view)
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await view.plays(3_000)
    expect(asked(view)).toEqual(['live', 'live'])
    // Its own attempt is the last thing it heard before the picture.
    expect(states(view).slice(told)).toEqual(heard)
  })

  it('by the end of its attempts', async () => {
    const view = clipRig()
    view.clips.refusesCamera = 'not-found'
    onState(
      view,
      ({ state }) => state === 'error',
      () => {
        view.clips.refusesCamera = null
        again(view)
      },
    )
    view.session.start()
    for (let left = 60; left > 0; left -= 1) {
      await view.plays(1_000)
      const stream = view.opens().at(-1)?.stream ?? 0
      if (view.openStreams().includes(stream)) {
        view.hub.last().picture(stream, 1_000 + (60 - left) * 1_000)
      }
    }
    expect(asked(view)).toEqual(['live', 'live'])
  })
})

it('a camera that is refused for good: a page that opens a clip meanwhile hears no more of it', async () => {
  const view = clipRig({ isMuted: false, start: { kind: 'recorded', atMs: NOON } })
  view.clips.refusesCamera = 'codec-unsupported'
  view.events.sound.mockImplementation(
    once(
      ({ reason }) => reason === 'no-picture',
      () => view.session.clip.open(CLIP),
    ),
  )
  view.session.start()
  await view.plays(1_000)
  expect(asked(view)).toEqual(['recorded', CLIP.clipId])
  expect(states(view)).not.toContain('error')
  expect(view.told('refused')).toEqual([])
})

it('a camera whose player breaks: a page that opens a clip then hears of no trouble', async () => {
  const view = await camera()
  view.events.blanked.mockImplementationOnce(() => view.session.clip.open(CLIP))
  Object.defineProperty(view.screen.video, 'error', { configurable: true, value: { code: 3 } })
  view.screen.video.dispatchEvent(new Event('error'))
  await view.plays(1_000)
  expect(view.events.trouble).not.toHaveBeenCalled()
  expect(asked(view)).toEqual(['live', CLIP.clipId])
})

describe('told that nobody can talk now', () => {
  /** The first change of what stands in the way of a talk. */
  async function talkable(does: Does): Promise<ClipRig> {
    const talk = { askForSession: vi.fn(), openMicrophone: vi.fn() }
    const view = await camera({ talk, features: () => [...CLIP_FEATURES, 'talk'] })
    expect(view.events.talk.mock.calls.at(-1)?.[0].obstacle).toBeNull()
    view.events.talk.mockImplementationOnce(() => does(view))
    return view
  }

  it('on the way to a recording, a page that opens a clip has the clip alone', async () => {
    const view = await talkable(({ session }) => session.clip.open(CLIP))
    view.session.timeline.seek(NOON)
    await view.plays(1_000)
    expect(asked(view)).toEqual(['live', CLIP.clipId])
    expect(view.openStreams()).toHaveLength(1)
  })

  it('on the way to a clip, a page that opens another one has that one alone', async () => {
    const view = await talkable(({ session }) => session.clip.open(OTHER))
    view.session.clip.open(CLIP)
    await view.plays(1_000)
    expect(asked(view)).toEqual(['live', OTHER.clipId])
    expect(view.clipStates().at(-1)).toBe('playing')
  })

  it('by an attempt of its own, a page that goes to a recording is there', async () => {
    const view = await talkable(({ session }) => session.timeline.seek(NOON))
    view.session.reconnect()
    await view.plays(1_000)
    expect(asked(view)).toEqual(['live', 'recorded'])
  })

  it('by a stream that ended, a page that asks for the picture has it once', async () => {
    const view = await talkable(({ session }) => session.reconnect())
    view.hub.last().say({ t: 'ended', stream: 1, reason: 'source-lost', fallback: false })
    await view.plays(3_000)
    expect(asked(view)).toEqual(['live', 'live'])
  })

  it('by a picture that stands for good, the same', async () => {
    const view = await talkable(({ session }) => session.reconnect())
    await flush(6_500)
    expect(asked(view)).toEqual(['live', 'live'])
    expect(view.events.trouble).not.toHaveBeenCalled()
  })
})

it('told that it can talk on the other stream, a page that closes the view hears no more', async () => {
  const { view } = await talks(talkRig())
  let told = 0
  view.events.talk.mockImplementation(({ obstacle }) => {
    if (obstacle !== null) return
    view.session.close()
    told = view.events.served.mock.calls.length
  })
  view.session.setQuality('high')
  await view.drawn()
  await view.drawn()
  expect(told).toBeGreaterThan(0)
  expect(view.events.served).toHaveBeenCalledTimes(told)
  expect(view.openStreams()).toEqual([])
})
