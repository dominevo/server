import type { HubMessage } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  liveView,
  NOON,
  PICTURE_MS,
  type RecordedRig,
  recordedRig,
  recordedView,
} from './recorded-rig'
import { accepts, flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const MINUTE = 60_000
type Refused = Omit<Extract<HubMessage, { t: 'refused' }>, 't' | 'stream' | 'fallback'>

const refuses = async (view: RecordedRig, refused: Refused): Promise<void> => {
  const { stream } = view.hubStream()
  view.hubStream().say({ t: 'refused', stream, fallback: false, ...refused })
  await flush()
}
const ends = (view: RecordedRig): void => {
  const { stream } = view.hubStream()
  view.hubStream().say({ t: 'ended', stream, reason: 'recording-end', fallback: false })
}

describe('a gap', () => {
  it('leaves the last picture, says where it goes on, and is no failure', async () => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    const { cmd } = view.last('seek')
    const { stream } = view.hubStream()
    const gap = { t: 'gap', stream, atMs: NOON + MINUTE, nextAtMs: NOON + 2 * MINUTE } as const
    view.hubStream().say({ ...gap, cmd })
    await flush(60_000)
    expect(view.told('gap')).toEqual([
      { kind: 'gap', atMs: NOON + MINUTE, nextAtMs: NOON + 2 * MINUTE },
    ])
    expect(view.states().at(-1)).toBe('paused')
    expect(view.shown()).toBe(NOON)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
  })

  it('at the opening is an answer: the view does not open again', async () => {
    const view = await recordedView({
      onOpen: (open, socket) => {
        accepts(open, socket, { recorded: true })
        socket.say({ t: 'gap', stream: open.stream, atMs: NOON, nextAtMs: null })
      },
    })
    await flush(120_000)
    expect(view.opens()).toHaveLength(1)
    expect(view.told('gap')).toHaveLength(1)
    expect(view.states()).toEqual(['loading', 'paused'])
  })
})

describe('the end of a recording', () => {
  it('is told after its last picture, and the next command goes out on the same stream', async () => {
    const view = await recordedView()
    ends(view)
    await flush()
    expect(view.states().at(-1)).toBe('playing')
    view.screen.draw(view.screen.video.currentTime + 0.12)
    await flush()
    expect(view.shown()).toBe(NOON + 3 * PICTURE_MS)
    expect(view.states().at(-1)).toBe('ended')
    await flush(60_000)
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.states().at(-1)).toBe('ended')
    view.session.timeline.seek(NOON)
    await flush()
    expect(view.last('seek').atMs).toBe(NOON)
    expect(view.opens()).toHaveLength(1)
  })

  it('is told also when the browser never drew the last one', async () => {
    const view = await recordedView()
    ends(view)
    await flush(3_000)
    expect(view.states().at(-1)).toBe('ended')
  })

  it('any other end is a failure still', async () => {
    const view = await recordedView()
    const { stream } = view.hubStream()
    view.hubStream().say({ t: 'ended', stream, reason: 'source-lost', fallback: false })
    await flush()
    expect(view.events.trouble).toHaveBeenCalled()
  })
})

describe('a refusal', () => {
  it.each([
    'command-unsupported',
    'not-found',
    'source-unavailable',
    'busy',
    'scope',
  ] as const)('%s of a seek is told once, and the view and its picture stay', async (reason) => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    await refuses(view, { command: 'seek', reason, cmd: view.last('seek').cmd })
    await flush(60_000)
    expect(view.told('refused')).toEqual([{ kind: 'refused', command: 'seek', reason }])
    expect(view.states().at(-1)).toBe('paused')
    expect(view.shown()).toBe(NOON)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.handOver).not.toHaveBeenCalled()
    expect(view.events.denied).not.toHaveBeenCalled()
    expect(view.events.trouble).not.toHaveBeenCalled()
  })

  it('from live leaves the live picture as it was', async () => {
    const view = await liveView()
    view.session.timeline.seek(NOON)
    await flush()
    await refuses(view, {
      command: 'seek',
      reason: 'source-unavailable',
      cmd: view.last('seek').cmd,
    })
    expect(view.states()).toEqual(['live', 'loading', 'live'])
  })

  it('of the way back to live leaves the recording playing when the hub is full', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    await refuses(view, { command: 'goLive', reason: 'busy', cmd: view.last('goLive').cmd })
    expect(view.states().at(-1)).toBe('playing')
    expect(view.told('refused')).toEqual([{ kind: 'refused', command: 'goLive', reason: 'busy' }])
    // Its number was the newest one: what comes by itself after it counts.
    view.hubStream().plays(NOON + MINUTE)
    await flush()
    expect(view.shown()).toBe(NOON)
    view.screen.draw(view.screen.video.currentTime + 0.15)
    await flush(300)
    await view.shows()
    expect(view.shown()).toBe(NOON + MINUTE)
  })

  it('of a speed goes back to the one before', async () => {
    const view = await recordedView()
    view.session.timeline.setRate(3)
    await flush()
    const { cmd } = view.last('setRate')
    await refuses(view, { command: 'setRate', reason: 'command-unsupported', cmd })
    expect(view.states().at(-1)).toBe('playing')
    expect(view.told('refused')).toHaveLength(1)
    // It can be asked for again: it is not the one there is.
    view.session.timeline.setRate(3)
    await flush()
    expect(view.last('setRate').cmd).not.toBe(cmd)
  })

  it('of a step tells that no picture came', async () => {
    const view = await recordedView()
    view.session.timeline.step(-1, 'one')
    await flush()
    await refuses(view, {
      command: 'step',
      reason: 'source-unavailable',
      cmd: view.last('step').cmd,
    })
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'one', isDrawn: false }])
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'step', reason: 'source-unavailable' },
    ])
    expect(view.states().at(-1)).toBe('paused')
  })
})

describe('a codec the hub was not told of', () => {
  const asks = async (view: RecordedRig, command: string, cmd?: number): Promise<void> => {
    const numbered = cmd === undefined ? {} : { cmd }
    const codec = 'hvc1.1.6.L93.B0'
    await refuses(view, { command, reason: 'codec-unasked', codec, ...numbered })
  }

  it('is answered once, and the hub is asked for the position again: it forgot it', async () => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    const { cmd } = view.last('seek')
    await asks(view, 'seek', cmd)
    expect(view.last('accept').yes).toEqual(['hvc1.1.6.L93.B0'])
    const again = view.last('seek')
    expect(again.cmd).not.toBe(cmd)
    expect(again.atMs).toBe(NOON + MINUTE)
    expect(view.told('refused')).toEqual([])
    // A hub that asks the same again is not asked for ever.
    await asks(view, 'seek', again.cmd)
    expect(view.last('seek').cmd).toBe(again.cmd)
    expect(view.told('refused')).toHaveLength(1)
  })

  it('that this device cannot show is said', async () => {
    const view = await recordedView({ canPlay: (mime) => !mime.includes('hvc1') })
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    await asks(view, 'seek', view.last('seek').cmd)
    expect(view.last('accept').no).toEqual(['hvc1.1.6.L93.B0'])
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'seek', reason: 'codec-unsupported' },
    ])
    expect(view.states().at(-1)).toBe('paused')
  })

  it('of the way back to live asks for live again', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    const { cmd } = view.last('goLive')
    await asks(view, 'goLive', cmd)
    expect(view.last('goLive').cmd).not.toBe(cmd)
    expect(view.states().at(-1)).toBe('loading')
  })

  it('in a drag begins the drag again: the hub refuses the rest of it', async () => {
    const view = await recordedView()
    view.session.timeline.scrubStart('drag')
    view.session.timeline.scrubTo(NOON + MINUTE)
    await flush()
    const before = view.commands().length
    await asks(view, 'scrubTo', view.last('scrubTo').cmd)
    const sent = view.commands().slice(before)
    expect(sent.map(({ t }) => t)).toEqual(['accept', 'seek', 'scrubStart', 'scrubTo'])
    expect(view.last('scrubTo').atMs).toBe(NOON + MINUTE)
  })
})

describe('a finger on the timeline', () => {
  it('sends one position a frame, the newest one', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.scrubStart('drag')
    for (let at = 1; at <= 10; at += 1) timeline.scrubTo(NOON + at)
    await flush()
    const sent = (): readonly number[] =>
      view.commands().flatMap((one) => (one.t === 'scrubTo' ? [one.atMs - NOON] : []))
    expect(sent()).toEqual([1])
    view.frame()
    await flush()
    expect(sent()).toEqual([1, 10])
    view.frame()
    view.frame()
    await flush()
    expect(sent()).toEqual([1, 10])
    // The release takes the place of what still waits.
    timeline.scrubTo(NOON + 11)
    timeline.scrubTo(NOON + 12)
    timeline.scrubCommit(NOON + 13)
    view.frame()
    await flush()
    expect(sent()).toEqual([1, 10, 11])
    expect(view.last('scrubCommit')).toMatchObject({ atMs: NOON + 13, dragId: 'drag' })
  })

  it('shows the pictures that stand, also the one of a position before the newest', async () => {
    const view = await liveView()
    const { timeline } = view.session
    timeline.scrubStart('drag')
    timeline.scrubTo(NOON)
    await flush()
    const first = view.last('scrubTo').cmd
    expect(view.states()).toEqual(['live', 'loading'])
    view.frame()
    timeline.scrubTo(NOON + MINUTE)
    await flush()
    view.hubStream().plays(NOON, { cmd: first, isStill: true })
    await view.shows()
    expect(view.shown()).toBe(NOON)
    expect(view.told('scrub-drawn')).toEqual([{ kind: 'scrub-drawn', dragId: 'drag' }])
    expect(view.states()).toEqual(['live', 'loading', 'paused'])
    view.hubStream().plays(NOON + MINUTE, { cmd: view.last('scrubTo').cmd, isStill: true })
    await view.shows()
    expect(view.shown()).toBe(NOON + MINUTE)
    expect(view.told('scrub-drawn')).toHaveLength(1)
    expect(view.told('position').map(({ atMs }) => atMs)).toEqual([NOON, NOON + MINUTE])
  })

  it('that rests inside the picture there is gets no answer, and nothing waits', async () => {
    const view = await recordedView()
    view.session.timeline.scrubStart()
    view.session.timeline.scrubTo(NOON + 1)
    await flush(60_000)
    expect(view.states().at(-1)).toBe('paused')
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
    view.session.timeline.scrubCommit(NOON + 1)
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('scrubCommit').cmd })
    await view.shows()
    expect(view.states().at(-1)).toBe('playing')
  })

  it('released stands where the view was paused before', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.pause()
    timeline.scrubStart()
    timeline.scrubTo(NOON + MINUTE)
    timeline.scrubCommit(NOON + MINUTE)
    await flush()
    expect(view.commands().map(({ t }) => t)).not.toContain('resume')
    view.hubStream().plays(NOON + MINUTE, { cmd: view.last('scrubCommit').cmd, isStill: true })
    await view.shows()
    expect(view.shown()).toBe(NOON + MINUTE)
    expect(view.states().at(-1)).toBe('paused')
  })

  it('without a drag is refused here, once', async () => {
    const view = await recordedView()
    view.session.timeline.scrubTo(NOON)
    view.session.timeline.scrubTo(NOON + 1)
    await flush()
    expect(view.commands()).toEqual([])
    expect(view.told('refused')).toEqual([
      { kind: 'refused', command: 'scrubTo', reason: 'bad-request' },
    ])
  })

  it('hears of a reason once in a drag', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.scrubStart()
    for (const at of [1, 2, 3]) {
      timeline.scrubTo(NOON + at * MINUTE)
      view.frame()
      await flush()
      const { cmd } = view.last('scrubTo')
      await refuses(view, { command: 'scrubTo', reason: 'source-unavailable', cmd })
    }
    expect(view.told('refused')).toHaveLength(1)
  })

  it('from a live camera that is not open opens the recording at the finger', async () => {
    const view = recordedRig({
      onOpen: (open, socket) => {
        if (open.start.kind === 'recorded') accepts(open, socket, { recorded: true })
      },
    })
    view.session.start()
    await flush()
    const { timeline } = view.session
    timeline.scrubStart('drag')
    timeline.scrubTo(NOON)
    await flush()
    expect(view.opens().map(({ start }) => start.kind)).toEqual(['live', 'recorded'])
    expect(view.commands().map(({ t }) => t)).toEqual(['close', 'scrubStart', 'scrubTo'])
    view.hubStream().plays(NOON, { cmd: view.last('scrubTo').cmd, isStill: true })
    await view.shows()
    expect(view.told('scrub-drawn')).toEqual([{ kind: 'scrub-drawn', dragId: 'drag' }])
  })
})

describe('a run nobody asked for', () => {
  it('goes on where the one before it ends', async () => {
    const view = await recordedView()
    view.hubStream().follows(20)
    await flush(400)
    const { video } = view.screen
    const before = video.currentTime
    view.hubStream().plays(NOON + 24 * PICTURE_MS)
    await flush()
    expect(video.currentTime).toBe(before)
    view.screen.draw(before + 0.95)
    await flush(300)
    await view.shows()
    expect(view.shown()).toBe(NOON + 24 * PICTURE_MS)
    expect(view.states()).toEqual(['loading', 'playing'])
  })
})

describe('the end of the footage', () => {
  it('is not lost when `goLive` is refused before its last pictures are drawn', async () => {
    const view = await recordedView()
    ends(view)
    await flush()
    expect(view.states().at(-1)).toBe('playing')
    view.session.timeline.goLive()
    await flush()
    await refuses(view, { command: 'goLive', reason: 'busy', cmd: view.last('goLive').cmd })
    await flush(MINUTE)
    expect(view.states().at(-1)).toBe('ended')
    expect(view.opens()).toHaveLength(1)
  })
})
