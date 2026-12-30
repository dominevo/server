import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveView, NOON, PICTURE_MS, recordedRig, recordedView } from './recorded-rig'
import { accepts, flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const MINUTE = 60_000

describe('a view that starts in a recording', () => {
  it('asks the hub for it at once, and never for the live camera', async () => {
    const view = await recordedView()
    expect(view.opens().map(({ start }) => start)).toEqual([{ kind: 'recorded', atMs: NOON }])
    expect(view.states()).toEqual(['loading', 'playing'])
    expect(view.shown()).toBe(NOON)
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
  })

  it('goes where the person pointed while the page connected, with one open', async () => {
    const view = recordedRig({ start: { kind: 'recorded', atMs: NOON } })
    view.session.timeline.seek(NOON + MINUTE)
    view.session.start()
    view.session.timeline.seek(NOON + 2 * MINUTE)
    await view.shows()
    expect(view.opens().map(({ start }) => start)).toEqual([
      { kind: 'recorded', atMs: NOON + 2 * MINUTE },
    ])
  })

  it('sends the speed and the pause as soon as the stream is open', async () => {
    const view = recordedRig({ start: { kind: 'recorded', atMs: NOON } })
    view.session.timeline.setRate(4)
    view.session.timeline.pause()
    view.session.start()
    await view.shows()
    expect(view.commands().map(({ t }) => t)).toEqual(['setRate', 'pause'])
    // The picture that was asked for is shown, and stands.
    expect(view.shown()).toBe(NOON)
    expect(view.states().at(-1)).toBe('paused')
    expect(view.screen.video.paused).toBe(true)
  })

  it('says so on a hub that has none, and opens nothing in its place', async () => {
    const view = await recordedView({ features: () => ['auto'] })
    expect(view.opens()).toEqual([])
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.events.state).toHaveBeenLastCalledWith({
      state: 'error',
      reason: 'command-unsupported',
      isFinal: true,
    })
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'open', reason: 'command-unsupported' },
    ])
  })
})

describe('the opening of a recording', () => {
  it('may take as long as the hub gives it: disks sleep too', async () => {
    const view = await recordedView({ onOpen: () => undefined })
    await flush(29_000)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
    await flush(4_000)
    expect(view.events.trouble).toHaveBeenCalled()
  })

  it('that the hub cannot do is said, and is no reason for the other transport', async () => {
    const view = await recordedView({
      onOpen: ({ stream }, socket) => {
        const said = { command: 'open', reason: 'command-unsupported', fallback: true } as const
        socket.say({ t: 'refused', stream, ...said })
      },
    })
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.states().at(-1)).toBe('paused')
    // The person may still go to the live camera.
    view.session.timeline.goLive()
    await flush()
    expect(view.opens().map(({ start }) => start.kind)).toEqual(['recorded', 'live'])
  })
})

describe('seek', () => {
  it('goes from the live picture to a recording on the same stream', async () => {
    const view = await liveView()
    expect(view.states()).toEqual(['live'])
    view.session.timeline.seek(NOON)
    await flush()
    expect(view.states()).toEqual(['live', 'loading'])
    const { cmd } = view.last('seek')
    view.hubStream().plays(NOON, { cmd })
    await view.shows()
    expect(view.states()).toEqual(['live', 'loading', 'playing'])
    expect(view.shown()).toBe(NOON)
    expect(view.told('position')[0]).toEqual({ kind: 'position', atMs: NOON })
    expect(view.opens()).toHaveLength(1)
  })

  it('does not take the pictures of an older position for the one that was asked for', async () => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    const first = view.last('seek').cmd
    view.session.timeline.seek(NOON + 2 * MINUTE)
    await flush()
    const second = view.last('seek').cmd
    view.hubStream().plays(NOON + MINUTE, { cmd: first })
    await view.shows()
    expect(view.shown()).toBe(NOON)
    expect(view.states().at(-1)).toBe('loading')
    view.hubStream().plays(NOON + 2 * MINUTE, { cmd: second })
    await view.shows()
    expect(view.shown()).toBe(NOON + 2 * MINUTE)
    expect(view.states().at(-1)).toBe('playing')
  })

  it('takes no picture of a run it did not ask for while it waits', async () => {
    const view = await recordedView()
    const pictures = (): number => view.screen.source().buffer?.entries.length ?? 0
    const before = pictures()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    // The hub went on by itself, and had not heard of it.
    view.hubStream().plays(NOON + 400)
    await view.shows()
    expect(pictures()).toBe(before)
    expect(view.states().at(-1)).toBe('loading')
    view.hubStream().plays(NOON + MINUTE, { cmd: view.last('seek').cmd })
    await view.shows()
    expect(view.shown()).toBe(NOON + MINUTE)
  })

  it.each(['gap', 'ended', 'refused'] as const)('drops a late %s of an older one', async (t) => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    const cmd = view.last('seek').cmd ?? 0
    view.session.timeline.seek(NOON + 2 * MINUTE)
    await flush()
    const { stream } = view.hubStream()
    const before = view.news().length
    if (t === 'gap') view.hubStream().say({ t, stream, atMs: NOON, nextAtMs: null, cmd })
    if (t === 'ended') {
      view.hubStream().say({ t, stream, reason: 'recording-end', fallback: false, cmd })
    }
    if (t === 'refused') {
      const said = { command: 'seek', reason: 'source-unavailable', fallback: false } as const
      view.hubStream().say({ t, stream, ...said, cmd })
    }
    await flush()
    expect(view.news()).toHaveLength(before)
  })

  it('plays also after a pause: the hub would keep it', async () => {
    const view = await recordedView()
    view.session.timeline.pause()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    expect(view.commands().map(({ t }) => t)).toEqual(['pause', 'resume', 'seek'])
    view.hubStream().plays(NOON + MINUTE, { cmd: view.last('seek').cmd })
    await view.shows()
    expect(view.states().at(-1)).toBe('playing')
    // A little is collected first.
    await flush(1_200)
    expect(view.screen.video.paused).toBe(false)
  })

  it('from a live camera that is not open yet leaves that camera alone', async () => {
    const view = recordedRig({ onOpen: () => undefined })
    view.session.start()
    await flush()
    view.session.timeline.seek(NOON)
    await flush()
    expect(view.opens().map(({ start }) => start.kind)).toEqual(['live', 'recorded'])
    expect(view.openStreams()).toHaveLength(1)
  })

  it('of something that is no moment is refused here', async () => {
    const view = await recordedView()
    view.session.timeline.seek(Number.NaN)
    await flush()
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'seek', reason: 'bad-request' },
    ])
    expect(view.commands()).toEqual([])
    expect(view.states().at(-1)).toBe('playing')
  })
})

describe('the numbers of the commands', () => {
  it('grow, also over a new stream', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.seek(NOON)
    timeline.pause()
    timeline.step(1)
    timeline.resume()
    timeline.setRate(2)
    await flush()
    view.hub.last().drop(1006)
    await flush(5_000)
    timeline.goLive()
    timeline.seek(NOON)
    await flush()
    const numbers = view.commands().flatMap((one) => ('cmd' in one ? [one.cmd ?? -1] : []))
    expect(numbers.length).toBeGreaterThan(7)
    expect(numbers).toEqual(numbers.toSorted((one, other) => one - other))
    expect(new Set(numbers).size).toBe(numbers.length)
  })
})

describe('pause', () => {
  it('stands at once, though the hub never answers it, and does not show what still comes', async () => {
    const view = await recordedView()
    view.hubStream().follows(10)
    await flush(300)
    expect(view.screen.video.paused).toBe(false)
    view.screen.draw(view.screen.video.currentTime + 0.04)
    view.screen.draw(view.screen.video.currentTime + 0.04)
    view.session.timeline.pause()
    expect(view.screen.video.paused).toBe(true)
    expect(view.states().at(-1)).toBe('paused')
    // While it plays only some are told; the one that stands is.
    expect(view.told('position').at(-1)?.atMs).toBe(NOON + 80)
    view.hubStream().follows(50)
    await view.shows()
    expect(view.shown()).toBe(NOON + 80)
    // Nothing is waited for, so nothing is wrong with it either.
    await flush(60_000)
    expect(view.states().at(-1)).toBe('paused')
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.opens()).toHaveLength(1)
  })

  it('is not moved by a run that was on its way', async () => {
    const view = await recordedView()
    view.session.timeline.pause()
    view.hubStream().plays(NOON + MINUTE)
    await view.shows()
    expect(view.shown()).toBe(NOON)
  })

  it('goes on from the picture that is shown, not from where the hub is', async () => {
    const view = await recordedView()
    view.session.timeline.pause()
    view.hubStream().follows(50)
    await view.shows()
    view.session.timeline.resume()
    await flush()
    const { atMs, cmd } = view.last('seek')
    // The last picture at or before that is the one on the screen.
    expect(atMs).toBeGreaterThanOrEqual(NOON)
    expect(atMs).toBeLessThan(NOON + PICTURE_MS)
    view.hubStream().plays(NOON, { cmd })
    await view.shows()
    expect(view.states().slice(-3)).toEqual(['paused', 'loading', 'playing'])
  })
})

describe('step', () => {
  const pausedAt = async (): Promise<Awaited<ReturnType<typeof recordedView>>> => {
    const view = await recordedView()
    view.session.timeline.pause()
    view.hubStream().follows(50)
    await view.shows()
    return view
  }

  it('begins at the picture that is shown, and one forward comes without a number', async () => {
    const view = await pausedAt()
    view.session.timeline.step(1, 'one')
    await flush()
    expect(view.commands().map(({ t }) => t)).toEqual(['pause', 'seek', 'step'])
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd, isStill: true })
    await view.shows()
    expect(view.told('step')).toEqual([])
    view.hubStream().stands()
    await view.shows()
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'one', isDrawn: true }])
    expect(view.shown()).toBe(NOON + PICTURE_MS)
    // The hub is where the picture is now.
    view.session.timeline.step(1, 'two')
    await flush()
    expect(view.commands().map(({ t }) => t)).toEqual(['pause', 'seek', 'step', 'step'])
  })

  it('back comes with a run of its number', async () => {
    const view = await pausedAt()
    view.session.timeline.step(-1, 'back')
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd, isStill: true })
    view.hubStream().plays(NOON - PICTURE_MS, { cmd: view.last('step').cmd, isStill: true })
    await view.shows()
    expect(view.shown()).toBe(NOON - PICTURE_MS)
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'back', isDrawn: true }])
  })

  it('that is never answered is given up, and the next one counts', async () => {
    const view = await pausedAt()
    view.session.timeline.step(-1, 'nowhere')
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd, isStill: true })
    await view.shows()
    expect(view.states().at(-1)).toBe('paused')
    await flush(15_000)
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'nowhere', isDrawn: false }])
    view.session.timeline.step(1, 'next')
    await flush()
    view.hubStream().stands()
    await view.shows()
    expect(view.told('step').at(-1)).toEqual({ kind: 'step', stepId: 'next', isDrawn: true })
  })

  it('that another command overtakes was not drawn', async () => {
    const view = await pausedAt()
    view.session.timeline.step(1, 'one')
    view.session.timeline.seek(NOON + MINUTE)
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'one', isDrawn: false }])
  })
})

describe('the speed', () => {
  it('goes on from the picture that is shown, and the element stays at normal speed', async () => {
    const view = await recordedView()
    await flush(300)
    view.session.timeline.setRate(2)
    await flush()
    const { rate, cmd } = view.last('setRate')
    expect(rate).toBe(2)
    // The hub is further by now; its own way there would play all of that at the old speed.
    view.hubStream().plays(NOON + 50 * PICTURE_MS, { cmd, rate: 2 })
    await view.shows()
    expect(view.shown()).toBe(NOON)
    const again = view.last('seek')
    expect(again.atMs).toBeLessThan(NOON + PICTURE_MS)
    view.hubStream().plays(NOON, { cmd: again.cmd, rate: 2, follow: 20 })
    await view.shows()
    expect(view.states()).toEqual(['loading', 'playing'])
    // Of a picture of 40 ms at double speed, 20 on the wire: its moment counts double.
    const { video } = view.screen
    const at = video.currentTime
    view.screen.draw(at + 0.1)
    expect(view.shown()).toBe(NOON + 200)
    expect(video.playbackRate).toBe(1)
  })

  it('that it has already is not sent, and nothing waits for it', async () => {
    const view = await recordedView()
    view.session.timeline.setRate(1)
    await flush()
    expect(view.commands()).toEqual([])
    expect(view.states().at(-1)).toBe('playing')
  })

  it.each([
    [0, 'bad-request'],
    [-1, 'command-unsupported'],
  ])('%s is refused here', async (rate, reason) => {
    const view = await recordedView()
    view.session.timeline.setRate(rate)
    await flush()
    expect(view.told('refused')).toEqual([{ kind: 'refused', command: 'setRate', reason }])
    expect(view.commands()).toEqual([])
  })

  it('is told again to a stream that began live', async () => {
    const view = await recordedView()
    view.session.timeline.setRate(4)
    view.session.timeline.goLive()
    await flush()
    view.hub.last().drop(1006)
    await flush(500)
    await view.shows()
    expect(view.opens().at(-1)?.start.kind).toBe('live')
    const before = view.commands().length
    view.session.timeline.seek(NOON)
    await flush()
    const sent = view.commands().slice(before)
    expect(sent.map(({ t }) => t)).toEqual(['seek', 'setRate'])
  })
})

describe('back to live', () => {
  it('keeps the last picture until the live one is there', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await view.shows()
    expect(view.shown()).toBe(NOON)
    expect(view.states().at(-1)).toBe('loading')
    const hub = view.hubStream()
    hub.plays(NOON + 9 * MINUTE, { source: 'live', cmd: view.last('goLive').cmd })
    hub.say({ t: 'state', stream: hub.stream, state: 'live' })
    await flush()
    await view.shows()
    expect(view.states().at(-1)).toBe('live')
    expect(view.shown()).toBeGreaterThan(NOON + 8 * MINUTE)
    expect(view.opens()).toHaveLength(1)
  })

  it('while it is live asks nothing, and does not wait', async () => {
    const view = await liveView()
    view.session.timeline.goLive()
    await flush()
    expect(view.commands()).toEqual([])
    expect(view.states()).toEqual(['live'])
  })

  it('before the recording came is answered by `state live` alone', async () => {
    const view = await liveView()
    view.session.timeline.seek(NOON)
    view.session.timeline.goLive()
    await flush()
    expect(view.states().at(-1)).toBe('loading')
    const hub = view.hubStream()
    hub.say({ t: 'state', stream: hub.stream, state: 'live' })
    await flush()
    expect(view.states().at(-1)).toBe('live')
    // And what follows is not dropped.
    view.session.timeline.seek(NOON)
    await flush()
    hub.plays(NOON, { cmd: view.last('seek').cmd })
    await view.shows()
    expect(view.states().at(-1)).toBe('playing')
  })
})

describe('commands of a recording on the live picture', () => {
  it.each([
    'pause',
    'resume',
    'setRate',
    'step',
  ] as const)('%s is refused here', async (command) => {
    const view = await liveView()
    const { timeline } = view.session
    if (command === 'setRate') timeline.setRate(2)
    else if (command === 'step') timeline.step(1, 'one')
    else timeline[command]()
    await flush()
    expect(view.commands()).toEqual([])
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command, reason: 'command-unsupported' },
    ])
    expect(view.told('step')).toEqual(
      command === 'step' ? [{ kind: 'step', stepId: 'one', isDrawn: false }] : [],
    )
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.states()).toEqual(['live'])
  })

  it('and any of them on a hub without recordings', async () => {
    const view = await liveView({ features: () => [] })
    view.session.timeline.seek(NOON)
    view.session.timeline.warm(NOON)
    await flush()
    expect(view.commands()).toEqual([])
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'seek', reason: 'command-unsupported' },
    ])
    expect(view.states()).toEqual(['live'])
  })
})

describe('what the camera has', () => {
  it('is told with the picture that is served', async () => {
    const view = await liveView()
    expect(view.events.served.mock.calls[0]?.[0].recorded).toBe(true)
    const without = await liveView({ onOpen: (open, socket) => accepts(open, socket) })
    expect(without.events.served.mock.calls[0]?.[0].recorded).toBe(false)
  })
})
