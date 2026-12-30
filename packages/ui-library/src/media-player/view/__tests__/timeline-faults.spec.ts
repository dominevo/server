/** What a recording must not lose, and what the rules of a live picture must not do to it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveView, NOON, PICTURE_MS, recordedRig, recordedView } from './recorded-rig'
import { accepts, delivers, flush, type RigOptions } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const MINUTE = 60_000
const isHere = (atMs: number | undefined, moment: number): void => {
  expect(atMs).toBeGreaterThanOrEqual(moment)
  expect(atMs).toBeLessThanOrEqual(moment + PICTURE_MS)
}
const recordedAt = (start: { kind: string; atMs?: number } | undefined): number | undefined =>
  start?.kind === 'recorded' ? start.atMs : undefined

describe('a lost connection', () => {
  it('opens again where the picture was, and plays', async () => {
    const view = await recordedView()
    view.hubStream().follows(20)
    view.screen.draw(view.screen.video.currentTime + 0.4)
    expect(view.shown()).toBe(NOON + 400)
    view.hub.last().drop(1006)
    await flush(500)
    await view.shows()
    isHere(recordedAt(view.opens().at(-1)?.start), NOON + 400)
    expect(view.opens()).toHaveLength(2)
    expect(view.states().at(-1)).toBe('playing')
    expect(view.commands().filter(({ t }) => t === 'pause')).toEqual([])
  })

  it('stands again where it stood', async () => {
    const view = await recordedView()
    view.session.timeline.pause()
    await flush()
    view.hub.last().drop(1006)
    await flush(500)
    await view.shows()
    isHere(recordedAt(view.opens().at(-1)?.start), NOON)
    expect(view.last('pause')).toBeDefined()
    expect(view.commands().filter(({ t }) => t === 'pause')).toHaveLength(2)
    expect(view.states().at(-1)).toBe('paused')
    // It never said that it waits: the picture was there all the time.
    expect(view.states()).toEqual(['loading', 'playing', 'paused'])
  })

  it('in a drag goes on with the drag', async () => {
    const view = await recordedView()
    view.session.timeline.scrubStart('drag')
    view.session.timeline.scrubTo(NOON + MINUTE)
    await flush()
    view.hub.last().drop(1006)
    await flush(500)
    expect(recordedAt(view.opens().at(-1)?.start)).toBe(NOON + MINUTE)
    const again = view.hub.last().heard.map(({ t }) => t)
    expect(again.slice(again.indexOf('open') + 1).filter((t) => t !== 'ack')).toEqual([
      'scrubStart',
      'scrubTo',
    ])
  })

  it('on the way back to live goes to live', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    view.hub.last().drop(1006)
    await flush(500)
    await view.shows()
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'live', intent: 'play' })
    expect(view.states().at(-1)).toBe('live')
  })
})

describe('the rules of a live picture', () => {
  it('open no second stream beside a recording for "Automatic"', async () => {
    const measured: RigOptions = { quality: 'auto', mbps: 50, features: () => ['recorded'] }
    const view = await recordedView(measured)
    await flush(10_000)
    expect(view.measureLink).not.toHaveBeenCalled()
    expect(view.opens()).toHaveLength(1)
    // Live, the same view climbs.
    const live = await liveView(measured)
    await flush()
    expect(live.opens()).toHaveLength(2)
  })

  it('give up the second stream when the view leaves the live picture', async () => {
    const view = await liveView({
      quality: 'low',
      onOpen: (open, socket) => {
        accepts(open, socket, { recorded: true })
        if (open.profile === 'low') delivers(socket, open.stream)
      },
    })
    view.session.setQuality('high')
    await flush()
    expect(view.openStreams()).toEqual([1, 2])
    view.session.timeline.seek(NOON)
    await flush()
    expect(view.openStreams()).toEqual([1])
    expect(view.last('seek').stream).toBe(1)
  })

  it('open nothing larger when the hub shows a recording again while the link is measured', async () => {
    const answers: ((mbps: number) => void)[] = []
    const view = recordedRig({ quality: 'auto', features: () => ['recorded'] })
    view.measureLink.mockImplementation(() => new Promise((done) => answers.push(done)))
    view.session.start()
    await view.shows()
    view.session.timeline.seek(NOON)
    view.session.timeline.goLive()
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd })
    await flush()
    for (const answer of answers) answer(50)
    await flush(1_000)
    expect(view.opens()).toHaveLength(1)
  })

  it('open no second recording beside the first when the hub moves to another address', async () => {
    const view = await recordedView()
    view.link.moveTo('https://other.example')
    await flush()
    expect(view.opens()).toHaveLength(2)
    expect(view.openStreams()).toHaveLength(1)
    isHere(recordedAt(view.opens().at(-1)?.start), NOON)
  })

  it('do not give the screen back to a stream that lost it to a second one', async () => {
    const view = await liveView({ quality: 'low' })
    view.session.setQuality('high')
    // Its pictures are here, and none of them is drawn.
    await flush()
    view.session.timeline.seek(NOON)
    await view.shows()
    expect(view.openStreams()).toHaveLength(1)
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'recorded', atMs: NOON })
    expect(view.shown()).toBe(NOON)
  })

  it('do not tell the hub of another size in a recording', async () => {
    let size = { width: 100, height: 60 }
    const view = await recordedView({ quality: 'auto', viewSize: () => size })
    size = { width: 1_000, height: 600 }
    view.session.resized()
    await flush(5_000)
    expect(view.opens()).toHaveLength(1)
  })
})

describe('the quality in a recording', () => {
  it('is asked of the same stream', async () => {
    const view = await recordedView()
    view.session.setQuality('high')
    await flush()
    expect(view.last('setProfile').profile).toBe('high')
    expect(view.opens()).toHaveLength(1)
  })

  it('that is refused leaves the recording playing, and can be asked for again', async () => {
    const view = await recordedView()
    view.session.setQuality('high')
    await flush()
    const { stream } = view.hubStream()
    const reason = 'source-unavailable'
    const refused = {
      t: 'refused',
      stream,
      command: 'setProfile',
      reason,
      fallback: false,
    } as const
    view.hubStream().say(refused)
    await flush()
    expect(view.states()).toEqual(['loading', 'playing'])
    expect(view.told('refused')).toEqual([{ kind: 'refused', command: 'setProfile', reason }])
    expect(view.events.trouble).not.toHaveBeenCalled()
    view.session.setQuality('high')
    await flush()
    expect(view.commands().filter(({ t }) => t === 'setProfile')).toHaveLength(2)
  })

  it('is answered when the hub does not know the codec of the better one', async () => {
    const view = await recordedView()
    view.session.setQuality('high')
    await flush()
    const { stream } = view.hubStream()
    const codec = 'hvc1.1.6.L93.B0'
    const asked = { command: 'setProfile', reason: 'codec-unasked', fallback: false } as const
    view.hubStream().say({ t: 'refused', stream, ...asked, codec })
    await flush()
    expect(view.last('accept').yes).toEqual([codec])
    expect(view.told('refused')).toEqual([])
    expect(view.states().at(-1)).toBe('playing')
  })
})

describe('a recording that should play, and does not', () => {
  it('says that it waits, and opens again after a while, in the same place', async () => {
    const view = await recordedView()
    await flush(5_000)
    expect(view.states().at(-1)).toBe('loading')
    expect(view.opens()).toHaveLength(1)
    await flush(20_000)
    expect(view.opens().length).toBeGreaterThan(1)
    isHere(recordedAt(view.opens()[1]?.start), NOON)
    expect(view.events.handOver).not.toHaveBeenCalled()
  })
})

describe('a camera that wakes', () => {
  it('is no reason any more to wait for a recording that stands', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    const { stream } = view.hubStream()
    view.hubStream().say({ t: 'state', stream, state: 'waking' })
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    view.hubStream().plays(NOON + MINUTE, { cmd: view.last('seek').cmd })
    view.hubStream().say({ t: 'state', stream, state: 'playing' })
    await view.shows()
    expect(view.states().at(-1)).toBe('playing')
    await flush(30_000)
    expect(view.opens().length).toBeGreaterThan(1)
  })
})

describe('a view that is closed', () => {
  it.each([
    'a step',
    'the end of the footage',
  ])('leaves no clock behind that waited for %s', async (what) => {
    const quiet = await recordedView()
    quiet.session.close()
    await flush()
    // Of the connection, which other views may use.
    const ofLink = vi.getTimerCount()
    const view = await recordedView()
    const { stream } = view.hubStream()
    const before = vi.getTimerCount()
    if (what === 'a step') view.session.timeline.step(1, 'one')
    else view.hubStream().say({ t: 'ended', stream, reason: 'recording-end', fallback: false })
    await flush()
    expect(vi.getTimerCount()).toBeGreaterThan(before)
    view.session.close()
    await flush()
    expect(vi.getTimerCount()).toBe(2 * ofLink)
  })
  it('waits for no frame with the last place of a finger', async () => {
    const cancel = vi.fn()
    const view = await recordedView({ nextFrame: () => cancel })
    view.session.timeline.scrubStart()
    view.session.timeline.scrubTo(NOON + MINUTE)
    view.session.timeline.scrubTo(NOON + 2 * MINUTE)
    expect(cancel).not.toHaveBeenCalled()
    view.session.close()
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
