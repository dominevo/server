/** What a live `open` asks of the broker, in which order, and what the page is told (planning#1368). */
import type { MediaAccept } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { viewEncodeProfile } from '../../encode-profile-resolver.js'
import type { LiveOpening, LiveOpenRequest, OpeningWait } from '../../media-session/index.js'
import { convertedPictures } from '../converted-pictures.js'
import { SOURCE_CODEC_MAX_MS, UNUSED_SOURCE_RELEASE_MS } from '../limits.js'
import { createLiveOpener } from '../live-opener.js'
import type { MediaLiveSources } from '../live-sources.js'
import {
  DEVICE,
  FakeBroker,
  type FakeSources,
  fakeSources,
  H265,
  h264,
  type Streams,
  stringOf,
} from './fixtures/fake-sources.js'

const MAIN_4K = h264('4d0033')
const SUB = h264('4d001e')
const yes = (...streams: readonly (typeof SUB)[]): string[] => streams.map(stringOf)

const request = (
  accept: Partial<MediaAccept> = {},
  over: Partial<LiveOpenRequest> = {},
): LiveOpenRequest => ({
  t: 'open',
  stream: 1,
  camera: DEVICE,
  start: { kind: 'live', intent: 'play' },
  profile: 'high',
  accept: { yes: accept.yes ?? [], no: accept.no ?? [] },
  audio: false,
  talk: false,
  ...over,
})

const NOTHING = { onStart: () => {}, onUnit: () => {} }

function rig(streams: Streams, over?: Parameters<typeof fakeSources>[1]) {
  const sources: FakeSources = fakeSources(streams, over)
  const opener = createLiveOpener({
    sources,
    logger: specLogger(),
    attribution: { kind: 'ws-live', sessionId: 'connection' },
  })
  const waits: OpeningWait[] = []
  const abort = new AbortController()
  const open = (asked: LiveOpenRequest): Promise<LiveOpening> =>
    opener.open(asked, (wait) => waits.push(wait), abort.signal)
  return { sources, conversions: sources.conversions, open, waits, abort }
}

function served(opening: LiveOpening) {
  if (!opening.ok) throw new Error(`refused: ${JSON.stringify(opening.refusal)}`)
  const { served: quality, codecPath, reduced } = opening.opened
  return { opening, says: [quality, codecPath, reduced], later: opening.later }
}

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the live opener', () => {
  const plain = { yes: yes(MAIN_4K, SUB) }
  const camera = (): Streams => ({ high: new FakeBroker(MAIN_4K), low: new FakeBroker(SUB) })

  it('opens the quality asked, and names those there are', async () => {
    const streams = camera()
    const { open, sources } = rig(streams)
    const opening = await open(request(plain))
    expect(opening).toMatchObject({
      ok: true,
      opened: { served: 'high', profiles: ['high', 'low'], codecPath: 'as-is', reduced: null },
    })
    if (opening.ok) opening.attach(NOTHING)
    expect(streams.high?.attached).toEqual(['ws-live'])
    expect(sources.broker).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).not.toHaveBeenCalled()
  })

  it('only a person who asks to play wakes a camera, and the page hears of it', async () => {
    const admit = vi.fn<MediaLiveSources['admit']>(async ({ liveIntent, onWaking }) => {
      if (liveIntent) onWaking?.()
      return { admit: true }
    })
    const { open, waits } = rig(camera(), { admit })
    await open(request(plain, { start: { kind: 'live', intent: 'glance' } }))
    expect(waits).toEqual([])
    await open(request(plain))
    expect(waits).toEqual(['waking'])
    expect(admit.mock.calls.map(([input]) => input.liveIntent)).toEqual([false, true])
  })

  it.each([
    ['source-unavailable', { reason: 'source-unavailable', fallback: false }],
    ['battery-asleep', { reason: 'battery-asleep', fallback: false, wakeable: true }],
    ['battery-unavailable', { reason: 'battery-unavailable', fallback: false }],
    ['no-source', { reason: 'source-unavailable', fallback: false }],
  ] as const)('a camera refused as %s: no broker is made', async (reason, refusal) => {
    const { open, sources } = rig(camera(), {
      admit: async () => ({ admit: false, reason, detail: 'x' }),
    })
    expect(await open(request(plain))).toEqual({ ok: false, refusal })
    expect(sources.broker).not.toHaveBeenCalled()
  })

  it('a camera without a stream, whoever chooses the quality', async () => {
    const { open, sources } = rig({})
    expect(await open(request(plain))).toMatchObject({
      refusal: { reason: 'source-unavailable', fallback: true },
    })
    expect(await open(request(plain, { profile: 'auto' }))).toMatchObject({
      refusal: { reason: 'source-unavailable', fallback: true },
    })
    expect(sources.admit).not.toHaveBeenCalled()
  })

  it('stops where it is when nobody waits any more', async () => {
    const { open, sources, abort } = rig(camera(), {
      admit: async () => {
        abort.abort()
        return { admit: true }
      },
    })
    expect((await open(request(plain))).ok).toBe(false)
    expect(sources.broker).not.toHaveBeenCalled()
  })

  it('lets a prepared source go: after a refusal, an error, a release or an attach that throws', async () => {
    const streams = camera()
    const { open, sources } = rig(streams)
    const opening = await open(request(plain))
    vi.mocked(sources.broker).mockResolvedValueOnce(null)
    await open(request(plain))
    vi.mocked(sources.broker).mockRejectedValueOnce(new Error('no node'))
    await expect(open(request(plain))).rejects.toThrow('no node')
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledTimes(2)
    if (opening.ok) opening.release()
    const broken = served(await open(request(plain)))
    vi.spyOn(streams.high ?? new FakeBroker(SUB), 'attachFromCurrentGop').mockImplementation(() => {
      throw new Error('broken')
    })
    expect(() => broken.opening.ok && broken.opening.attach(NOTHING)).toThrow('broken')
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledTimes(4)
    expect(sources.releaseUnused).toHaveBeenLastCalledWith(DEVICE, 'cam-high')
    expect(streams.high?.attached).toEqual([])
  })
})

describe('what a device takes', () => {
  it('a string it was never asked about: the page is told which, and nothing stays open', async () => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(streams)
    expect(await open(request({ yes: yes(SUB) }))).toEqual({
      ok: false,
      refusal: { reason: 'codec-unasked', fallback: false, codec: stringOf(H265) },
    })
    expect(streams.high.attached).toEqual([])
    expect(conversions.started).toEqual([])
  })

  it('a lower stream that may be the answer is asked about before it is converted', async () => {
    const { open } = rig({ high: new FakeBroker(MAIN_4K), low: new FakeBroker(SUB) })
    const accept = { yes: ['avc1.64001f'], no: yes(MAIN_4K) }
    expect(await open(request(accept))).toMatchObject({
      refusal: { reason: 'codec-unasked', codec: stringOf(SUB) },
    })
  })

  it('a source that says nothing in time is served as it is, and stays dialled until then', async () => {
    const high = new FakeBroker(H265, false)
    const { open } = rig({ high })
    const opening = open(request({ no: yes(H265) }))
    await vi.advanceTimersByTimeAsync(SOURCE_CODEC_MAX_MS - 1)
    expect(high.attached).toEqual(['warmup'])
    await vi.advanceTimersByTimeAsync(1)
    const { says, opening: opened } = served(await opening)
    expect(says).toEqual(['high', 'as-is', null])
    if (opened.ok) opened.attach(NOTHING)
    expect(high.attached).toEqual(['ws-live'])
  })

  it('a conversion it does not take either is refused by name, and is let go', async () => {
    const { open, conversions } = rig({ high: new FakeBroker(H265) })
    const opening = open(request({ no: [stringOf(H265), stringOf(conversions.output)] }))
    await settle()
    conversions.arrive()
    expect(await opening).toEqual({
      ok: false,
      refusal: {
        reason: 'codec-unsupported',
        fallback: false,
        codec: stringOf(conversions.output),
      },
    })
    expect(conversions.held).toBe(0)
  })
})

describe('while a conversion starts', () => {
  const accept = { yes: yes(SUB), no: yes(H265) }

  it('the best lower H.264 stream it takes is shown, then the conversion', async () => {
    const streams = {
      high: new FakeBroker(H265),
      mid: new FakeBroker(H265),
      low: new FakeBroker(SUB),
    }
    const { open, conversions, waits } = rig(streams)
    const { says, later, opening } = served(await open(request(accept)))
    expect(says).toEqual(['low', 'lower-stream', 'conversion-starting'])
    expect(waits).toEqual([])
    if (!opening.ok || later === undefined) throw new Error('nothing follows')
    opening.attach(NOTHING)
    const full = later.full(new AbortController().signal)
    await settle()
    const child = conversions.arrive()
    const picture = await full
    expect(picture?.served).toEqual({ served: 'high', codecPath: 'converted', reduced: null })
    const handle = picture?.pictures.attach(NOTHING)
    expect(child.attached).toEqual(['ws-live'])
    expect(conversions.held).toBe(1)
    handle?.close()
    expect(conversions.held).toBe(0)
  })

  it('without one the page is told that it is being converted', async () => {
    const { open, conversions, waits } = rig({ high: new FakeBroker(H265) })
    const opening = open(request(accept))
    await settle()
    expect(waits).toEqual(['converting'])
    conversions.arrive()
    const { says, later } = served(await opening)
    expect(says).toEqual(['high', 'converted', null])
    expect(later).toBeUndefined()
  })

  it('one that runs already is joined at once: no lower stream, no word', async () => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions, waits } = rig(streams)
    await open(request(accept))
    conversions.arrive()
    await settle()
    expect(served(await open(request(accept))).says).toEqual(['high', 'converted', null])
    expect(waits).toEqual([])
    expect(conversions.started).toHaveLength(1)
  })

  it('one that is faster than the lower stream is shown, and the lower stream let go', async () => {
    const low = new FakeBroker(SUB, false)
    const { open, conversions } = rig({ high: new FakeBroker(H265), low })
    const opening = open(request(accept))
    await settle()
    conversions.arrive()
    expect(served(await opening).says).toEqual(['high', 'converted', null])
    low.arrives()
    await settle()
    expect(low.attached).toEqual([])
  })

  it('one that fails leaves the lower stream, and the page is told that this is it', async () => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(streams)
    const { later } = served(await open(request(accept)))
    conversions.fail()
    expect(await later?.full(new AbortController().signal)).toBeNull()
    expect(later?.otherwise).toEqual({ served: 'low', codecPath: 'lower-stream', reduced: null })
  })

  it('one that fails before the lower stream is there still shows that one', async () => {
    const low = new FakeBroker(SUB, false)
    const { open, conversions } = rig({ high: new FakeBroker(H265), low })
    const opening = open(request(accept))
    await settle()
    conversions.fail()
    await settle()
    low.arrives()
    expect(served(await opening).says[1]).toBe('lower-stream')
  })

  it('one that fails with nothing else to show is refused', async () => {
    const { open, conversions } = rig({ high: new FakeBroker(H265) })
    const opening = open(request(accept))
    await settle()
    conversions.fail()
    expect(await opening).toMatchObject({ refusal: { reason: 'source-unavailable' } })
  })

  it.each(['released', 'over'] as const)('a stream that is %s lets it go', async (how) => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(streams)
    const { opening, later } = served(await open(request(accept)))
    if (!opening.ok) throw new Error('refused')
    if (how === 'released') opening.release()
    else {
      const abort = new AbortController()
      const full = later?.full(abort.signal)
      abort.abort()
      conversions.arrive()
      expect(await full).toBeNull()
    }
    conversions.arrive()
    await settle()
    expect(conversions.held).toBe(0)
  })
})

describe('what is held while the picture is looked for', () => {
  const converts = { yes: yes(SUB), no: yes(H265) }
  /** The profile at a lower level only: the lower stream is the answer of the table. */
  const lowerOnly = { yes: ['avc1.64001f', ...yes(SUB)], no: yes(MAIN_4K) }

  /** A camera whose lower stream cannot be asked for. */
  function withoutLower(high: FakeBroker) {
    const made = rig({ high, low: new FakeBroker(SUB) })
    vi.mocked(made.sources.broker).mockImplementation(async (_deviceId, id) => {
      if (id === 'cam-low') throw new Error('no node')
      return high
    })
    return made
  }

  it('a lower stream that cannot be asked for does not keep the conversion out', async () => {
    const high = new FakeBroker(H265)
    const { open, conversions } = withoutLower(high)
    const opening = open(request(converts))
    await settle()
    conversions.arrive()
    const { says, opening: opened } = served(await opening)
    expect(says).toEqual(['high', 'converted', null])
    expect(high.attached).toEqual([])
    if (opened.ok) opened.release()
    expect(conversions.held).toBe(0)
  })

  it('nor the small one while detection is slow', async () => {
    const high = new FakeBroker(H265)
    const { open, conversions } = withoutLower(high)
    conversions.brakeOn = true
    const opening = open(request(converts))
    await settle()
    expect(high.attached).toEqual([])
    conversions.arrive()
    expect(served(await opening).says).toEqual(['high', 'converted', 'detection-busy'])
  })

  it('nor the conversion where the lower stream would have been the answer', async () => {
    const high = new FakeBroker(MAIN_4K)
    const { open, conversions } = withoutLower(high)
    const opening = open(request(lowerOnly))
    await settle()
    conversions.arrive()
    expect(served(await opening).says).toEqual(['high', 'converted', null])
    expect(high.attached).toEqual([])
  })

  it('an error lets the source go', async () => {
    const high = new FakeBroker(H265)
    const { open } = rig(
      { high },
      {
        viewProfile: () => {
          throw new Error('unknown camera')
        },
      },
    )
    await expect(open(request(converts))).rejects.toThrow('unknown camera')
    expect(high.attached).toEqual([])
  })

  it('the source, when a lower stream is shown instead of it', async () => {
    const answer = { high: new FakeBroker(MAIN_4K), low: new FakeBroker(SUB) }
    expect(served(await rig(answer).open(request(lowerOnly))).says[1]).toBe('lower-stream')
    expect(answer.high.attached).toEqual([])

    const slow = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(slow)
    conversions.brakeOn = true
    expect(served(await open(request(converts))).says[1]).toBe('lower-stream')
    expect(slow.high.attached).toEqual([])
  })

  it('a lower stream that does not fit', async () => {
    const mid = new FakeBroker(H265)
    const streams = { high: new FakeBroker(H265), mid, low: new FakeBroker(SUB) }
    expect(served(await rig(streams).open(request(converts))).says[0]).toBe('low')
    expect(mid.attached).toEqual([])
  })

  it('a conversion whose broker ends by itself', async () => {
    const { conversions } = rig({ high: new FakeBroker(H265) })
    const opening = conversions.open({
      deviceId: DEVICE,
      source: { kind: 'cam-stream', camStreamId: 'cam-high' },
      encode: { video: { codec: 'h264' }, audio: 'passthrough' },
    })
    const child = conversions.arrive()
    const onClosed = vi.fn()
    convertedPictures(await opening, { kind: 'ws-live' }).attach({ ...NOTHING, onClosed })
    expect(conversions.held).toBe(1)
    child.stops()
    expect(onClosed).toHaveBeenCalledOnce()
    expect(conversions.held).toBe(0)
  })
})

describe('while detection is slow', () => {
  const accept = { yes: yes(SUB), no: yes(H265) }

  it('the page is not promised a full picture that failed', async () => {
    const { open, conversions } = rig({ high: new FakeBroker(H265) })
    conversions.brakeOn = true
    const opening = open(request(accept))
    await settle()
    conversions.arrive()
    const { later } = served(await opening)
    const full = later?.full(new AbortController().signal)
    conversions.brakeGoesOff()
    await settle()
    conversions.fail()
    expect(await full).toBeNull()
    expect(later?.otherwise).toEqual({
      served: 'high',
      codecPath: 'converted',
      reduced: 'conversion-failed',
    })
  })

  it('a camera that is small already is not called reduced', async () => {
    const { open, conversions } = rig(
      { high: new FakeBroker(H265), low: new FakeBroker(SUB) },
      {
        viewProfile: () =>
          viewEncodeProfile({
            video: { codec: 'h265', width: 640, height: 360 },
            audio: 'passthrough',
          }),
      },
    )
    conversions.brakeOn = true
    const { says } = served(await open(request(accept)))
    expect(says).toEqual(['low', 'lower-stream', 'conversion-starting'])
    expect(conversions.reduced).toEqual([])
  })

  it('the lower stream it takes is shown instead, and the full quality comes by itself', async () => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(streams)
    conversions.brakeOn = true
    const { says, later } = served(await open(request(accept)))
    expect(says).toEqual(['low', 'lower-stream', 'detection-busy'])
    expect(conversions.reduced).toEqual(['lower-stream'])
    const full = later?.full(new AbortController().signal)
    await settle()
    expect(conversions.started).toEqual([])
    conversions.brakeGoesOff()
    await settle()
    conversions.arrive()
    expect((await full)?.served).toEqual({ served: 'high', codecPath: 'converted', reduced: null })
  })

  it('without one it is converted to 360 lines, and nobody is refused', async () => {
    const { open, conversions } = rig({ high: new FakeBroker(H265) })
    conversions.brakeOn = true
    const opening = open(request(accept))
    await settle()
    conversions.arrive()
    const { says, later } = served(await opening)
    expect(says).toEqual(['high', 'converted', 'detection-busy'])
    expect(later).toBeDefined()
    expect(conversions.reduced).toEqual(['small-conversion'])
    expect(conversions.started.map(({ encode }) => encode.video)).toMatchObject([
      { width: 640, height: 360, bitrateKbps: 400 },
    ])
  })

  it('a conversion that runs is joined in full, and a stream taken as it is does not change', async () => {
    const streams = { high: new FakeBroker(H265), low: new FakeBroker(SUB) }
    const { open, conversions } = rig(streams)
    await open(request(accept))
    conversions.arrive()
    await settle()
    conversions.brakeOn = true
    expect(served(await open(request(accept))).says).toEqual(['high', 'converted', null])
    const takesAll = request({ yes: yes(H265) })
    expect(served(await open(takesAll)).says).toEqual(['high', 'as-is', null])
    expect(conversions.reduced).toEqual([])
  })
})

describe('the sound of a stream that is opened', () => {
  const plain = { yes: yes(MAIN_4K, SUB) }
  const camera = (): Streams => ({ high: new FakeBroker(MAIN_4K), low: new FakeBroker(SUB) })
  const LISTENER = { onFrame: () => {}, onSilence: () => {} }

  it('muted: it is said that there is some, and nothing is started for it', async () => {
    const { open, sources } = rig(camera())
    sources.sounds.available.add('cam-high')
    const opening = await open(request(plain))
    expect(opening).toMatchObject({ ok: true, opened: { audio: true } })
    expect(sources.sounds.asked).toBe(0)
    if (opening.ok) opening.sound?.listen(LISTENER)
    expect(sources.sounds.streams).toEqual(['cam-high'])
  })

  it('with sound: the source begins before the stream does, and is handed over to it', async () => {
    const { open, sources } = rig(camera())
    sources.sounds.available.add('cam-high')
    const opening = await open(request(plain, { audio: true }))
    expect(sources.sounds.streams).toEqual(['cam-high'])
    if (!opening.ok) throw new Error('refused')
    const listening = opening.sound?.listen(LISTENER)
    expect([...sources.sounds.listeners.keys()]).toEqual([LISTENER])
    listening?.close()
    opening.sound?.release()
    expect(sources.sounds.streams).toEqual([])
  })

  it('nobody attaches: what was started for the sound ends too', async () => {
    const { open, sources } = rig(camera())
    sources.sounds.available.add('cam-low')
    const opening = await open(request(plain, { audio: true, profile: 'auto' }))
    expect(sources.sounds.streams).toEqual(['cam-low'])
    if (opening.ok) opening.release()
    expect(sources.sounds.streams).toEqual([])
  })

  it('of another quality when the one shown has none; none at all is said', async () => {
    const { open, sources } = rig(camera())
    expect(await open(request(plain, { audio: true }))).toMatchObject({ opened: { audio: false } })
    expect(sources.sounds.asked).toBe(0)
    sources.sounds.available.add('cam-low')
    expect(await open(request(plain, { audio: true }))).toMatchObject({ opened: { audio: true } })
    expect(sources.sounds.streams).toEqual(['cam-low'])
  })

  it('a camera that is refused is not listened to', async () => {
    const { open, sources } = rig(camera(), {
      admit: async () => ({ admit: false, reason: 'battery-asleep', detail: 'x' }),
    })
    sources.sounds.available.add('cam-high')
    expect(await open(request(plain, { audio: true }))).toMatchObject({ ok: false })
    expect(sources.sounds.asked).toBe(0)
  })
})
