/** The way into a clip: what the hub is asked, what the page hears meanwhile, and how long it waits. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DecoderAnswers } from '../../sink'
import { CLIP, clipRig, type ClipRig, clipView, CODEC, RATES } from './clip-hub'
import { FEATURES } from './recorded-rig'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const over = (view: ClipRig): unknown => view.of('over').at(-1)
const lastState = (view: ClipRig): unknown => view.events.state.mock.calls.at(-1)?.[0]

describe('a view that starts in a clip', () => {
  it('asks for that clip of that camera, at that moment, and for nothing live', async () => {
    const start = { kind: 'clip', ...CLIP, camera: 77, offsetMs: 4_000 } as const
    const view = await clipView({ start, quality: 'high' })
    expect(view.opens()).toHaveLength(1)
    expect(view.opens()[0]).toMatchObject({
      camera: 77,
      start: { kind: 'clip', ...CLIP, offsetMs: 4_000 },
      profile: 'high',
      talk: false,
    })
    expect(view.of('position')[0]?.offsetMs).toBeGreaterThanOrEqual(4_000)
    expect(view.of('position')[0]?.offsetMs).toBeLessThan(4_100)
    expect(view.clipStates()).toEqual(['opening', 'playing'])
    expect(lastState(view)).toEqual({ state: 'playing' })
    expect(view.events.drawn).toHaveBeenCalledTimes(1)
  })

  it('has an axis of its own: nothing of it is told as a moment of the clock', async () => {
    const view = await clipView()
    expect(view.offset()).toBeGreaterThan(300)
    expect(view.offset()).toBeLessThan(2_000)
    expect(view.session.shownCapturedAtMs).toBeNull()
    expect(view.told('position')).toEqual([])
  })

  it('tells its length when the hub knows it, and never before', async () => {
    const view = await clipView()
    const first = {
      kind: 'info',
      durationMs: null,
      audio: true,
      audioReason: null,
      incomplete: null,
      ...{ seekBack: false, drag: false, rates: RATES },
    }
    expect(view.of('info')).toEqual([first])
    view.clips.newest.knows({ durationMs: 20_000 })
    await flush()
    expect(view.of('info').at(-1)).toEqual({ ...first, durationMs: 20_000 })
  })

  it('waits as long as the hub does: a camera that needs 44 s to wake is shown', async () => {
    const view = await clipView({ hub: { openMs: 44_000 } })
    expect(view.clipStates()).toEqual(['opening'])
    await view.plays(44_000)
    expect(view.clipStates()).toEqual(['opening', 'playing'])
  })

  it('hears the no of the hub after 45 s, and none of its own before', async () => {
    const view = await clipView({ hub: { openMs: 60_000 } })
    await flush(43_000)
    expect(over(view)).toBeUndefined()
    await flush(2_000)
    expect(over(view)).toMatchObject({ reason: 'source-unavailable', isFinal: false })
  })

  it('ends by itself when the hub says nothing more, and gives the clip back', async () => {
    const view = await clipView({ hub: { isSilent: true } })
    await flush(44_500)
    expect(over(view)).toBeUndefined()
    await flush(5_000)
    expect(over(view)).toMatchObject({ reason: 'no-picture', isFinal: false })
    expect(view.openStreams()).toEqual([])
  })

  it('takes a position, a speed and a pause while it opens', async () => {
    const view = await clipView({ hub: { openMs: 5_000 } })
    view.session.clip.seek(8_000)
    view.session.clip.setRate(2)
    view.session.clip.pause()
    await view.plays(6_000)
    expect(view.offset()).toBe(8_000)
    expect(view.clipStates().at(-1)).toBe('paused')
    view.session.clip.resume()
    await view.plays(1_000)
    expect(view.clipStates().at(-1)).toBe('playing')
    expect(view.offset()).toBeGreaterThan(9_000)
    expect(view.clips.dials).toBe(1)
  })
})

it('a speed chosen while it opens leaves nothing out, however far the hub is', async () => {
  const view = clipRig({ start: { kind: 'clip', ...CLIP }, roundTripMs: 150 })
  view.session.start()
  view.session.clip.setRate(2)
  await view.plays(1_500)
  const [first] = view.of('position')
  expect(first?.offsetMs).toBeLessThan(200)
  const before = view.offset() ?? 0
  await view.plays(1_000)
  expect((view.offset() ?? 0) - before).toBeGreaterThan(1_400)
  expect(before).toBeLessThan(3_000)
})

describe('what is told, and not asked of the hub', () => {
  it.each([
    ['a visit of the recorder', { ...CLIP, provider: 'analytics' }, 'is-a-recording'],
    ['an empty id', { ...CLIP, clipId: '' }, 'bad-request'],
    ['a position that is none', { ...CLIP, offsetMs: Number.NaN }, 'bad-request'],
  ])('%s', async (_, clip, reason) => {
    const view = await clipView({ start: { kind: 'clip', ...clip } })
    expect(view.opens()).toEqual([])
    expect(over(view)).toMatchObject({ reason, isFinal: true })
    expect(lastState(view)).toEqual({ state: 'error', reason, isFinal: true })
  })

  it('a hub without clips: no other transport has them either', async () => {
    const view = await clipView({ features: () => FEATURES })
    expect(view.opens()).toEqual([])
    expect(over(view)).toMatchObject({ reason: 'command-unsupported', isFinal: true })
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('a view that nobody asked for', async () => {
    const view = await clipView({ isAsked: false })
    expect(view.opens()).toEqual([])
    expect(over(view)).toMatchObject({ reason: 'not-asked', isFinal: false })
  })

  it('a page that went away before', async () => {
    const view = clipRig({ start: { kind: 'clip', ...CLIP } })
    view.session.hidden()
    view.session.start()
    await flush(1_000)
    view.session.visible()
    await flush(5_000)
    expect(view.opens()).toEqual([])
    expect(over(view)).toMatchObject({ reason: 'page-hidden' })
  })
})

describe('the no of the hub', () => {
  it.each([
    ['battery-asleep', false],
    ['battery-unavailable', false],
    ['busy', false],
    ['source-unavailable', false],
    ['codec-unsupported', true],
    ['not-found', true],
    ['command-unsupported', true],
  ] as const)('%s is told as it is, once, and the clip is not asked for again', async (reason, isFinal) => {
    const view = await clipView({ hub: { refuses: reason } })
    await flush(120_000)
    expect(view.of('over')).toMatchObject([{ reason, isFinal, offsetMs: 0 }])
    expect(view.clips.dials).toBe(1)
    expect(view.events.handOver).not.toHaveBeenCalled()
  })

  it('leaves nothing on the screen when the person may not see it', async () => {
    const view = await clipView({ hub: { refuses: 'not-found' } })
    expect(view.events.denied).toHaveBeenCalledTimes(1)
  })
})

describe('a codec the hub was never told of', () => {
  it('is asked of the device, and the clip opened once more when it can', async () => {
    const view = await clipView({ hub: { asksCodec: true } })
    expect(view.clipOpens()).toHaveLength(2)
    expect(view.clips.dials).toBe(1)
    expect(view.clipOpens().at(-1)?.accept.yes).toContain(CODEC)
    expect(view.clipStates()).toEqual(['opening', 'playing'])
  })

  it.each([
    'avc1.640033',
    'avc1.64001f',
    'avc1.4d001e',
    'avc1.4d0028',
    'avc1.42e01f',
    'hvc1.1.6.L120.90',
    'hvc1.1.6.L93.B0',
    'hvc1.1.6.L153.90',
  ])('a camera has: %s is named with the first question, and it is dialled once', async (codec) => {
    const view = await clipView({ hub: { asksCodec: true, codec } })
    expect(view.clips.dials).toBe(1)
    expect(view.clipStates()).toEqual(['opening', 'playing'])
  })

  it('names what the device can play, as many as the hub takes, and nothing it cannot', async () => {
    const view = await clipView({ canPlay: (mime) => !mime.includes('hvc1') })
    const [open] = view.clipOpens()
    const yes = open?.accept.yes ?? []
    expect(yes.length).toBeGreaterThan(10)
    expect(yes.length).toBeLessThanOrEqual(32)
    expect(new Set(yes).size).toBe(yes.length)
    expect(yes.filter((codec) => codec.startsWith('hvc1'))).toEqual([])
  })

  it('does not name one that broke the decoder', async () => {
    const answers = new DecoderAnswers(() => true)
    answers.failed('avc1.640028')
    const { yes, no } = answers.acceptOfClip
    expect(yes).not.toContain('avc1.640028')
    expect(yes).toContain('avc1.640033')
    expect(no).toEqual(['avc1.640028'])
  })

  it('and a live picture is asked for as before', async () => {
    const view = await clipView({ start: { kind: 'live' } })
    expect(view.opens()[0]?.accept).toEqual({ yes: [], no: [] })
  })

  it('costs the camera nothing more when the device cannot', async () => {
    const view = await clipView({ hub: { asksCodec: true }, canPlay: () => false })
    expect(view.clips.dials).toBeLessThanOrEqual(1)
    expect(over(view)).toBeDefined()
  })
})

describe('what this system cannot do ends it with a word of its own, before it is handed over', () => {
  it.each([
    ['an address without a secure way', { dials: false }, 'insecure-address'],
    ['a browser without a media source', { noMediaSource: true }, 'no-media-source'],
  ])('%s', async (_, options, reason) => {
    const start = { kind: 'clip', ...CLIP, offsetMs: 3_000 } as const
    const view = clipRig({ ...options, start })
    view.session.start()
    await flush(1_000)
    expect(view.of('over')).toEqual([
      { kind: 'over', reason, detail: null, offsetMs: 3_000, isFinal: true },
    ])
    expect(view.events.handOver).toHaveBeenCalledTimes(1)
    expect(view.events.handOver.mock.calls[0]?.[0]).toBe(reason)
    const [handedAt = 0] = view.events.handOver.mock.invocationCallOrder
    expect(view.events.clip.mock.invocationCallOrder.at(-1)).toBeLessThan(handedAt)
    expect(view.events.state).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'error' }))
  })
})

describe('the connection before the question', () => {
  it('that is dead is replaced first: the camera is asked once, on one that lives', async () => {
    let lives = true
    const view = clipRig({ answers: () => lives })
    view.session.start()
    await view.plays(100)
    lives = false
    await flush(3_000)
    const dead = view.hub.last()
    view.session.clip.open(CLIP)
    await flush(200)
    expect(view.clipOpens()).toEqual([])
    lives = true
    await view.plays(3_000)
    expect(dead.said('open').some(({ start }) => start.kind === 'clip')).toBe(false)
    expect(view.clipOpens()).toHaveLength(1)
    expect(view.clipStates().at(-1)).toBe('playing')
  })

  it('that cannot be had is told, and nothing is tried behind the back of the page', async () => {
    let lives = false
    const view = clipRig({
      start: { kind: 'clip', ...CLIP },
      mint: async () =>
        lives ? { ok: true, ticket: 't' } : { ok: false, why: 'failed', detail: 'away' },
    })
    view.session.start()
    await flush(10_000)
    expect(view.of('over')).toHaveLength(1)
    lives = true
    view.session.tryNow()
    await flush(60_000)
    expect(view.opens()).toEqual([])
    expect(view.of('over')).toHaveLength(1)
  })
})
