/** Which steps "Automatic" has for a camera and a device, and what each asks of the hub (D1316). */
import type { MediaAccept } from '@dominevo/types'
import { egressTranscodeSharingKey } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import type {
  LiveOpening,
  LiveOpenRequest,
  QualityStep,
  QualitySteps,
  StepOpening,
} from '../../media-session/index.js'
import { reduceProfileForTranscodeDown } from '../../webrtc/broker-webrtc-server.js'
import { buildTranscodeEgressRequest } from '../../webrtc/transcode-egress-leg.js'
import { WEBRTC_FALLBACK_PROFILE } from '../../webrtc/webrtc-fallback-profile.js'
import { UNUSED_SOURCE_RELEASE_MS } from '../limits.js'
import { createLiveOpener } from '../live-opener.js'
import type { MediaLiveSources } from '../live-sources.js'
import {
  DEVICE,
  FakeBroker,
  fakeSources,
  H265,
  h264,
  type Streams,
  stringOf,
} from './fixtures/fake-sources.js'

const MAIN_4K = h264('4d0033')
const MAIN_HD = h264('4d0028')
const SUB = h264('4d001e')
const CONVERTED = h264('42c033')
const ALL: MediaAccept = { yes: [MAIN_4K, MAIN_HD, SUB, CONVERTED].map(stringOf), no: [] }
const NOTHING = { onStart: () => {}, onUnit: () => {} }

const request = (over: Partial<LiveOpenRequest> = {}): LiveOpenRequest => ({
  t: 'open',
  stream: 1,
  camera: DEVICE,
  start: { kind: 'live', intent: 'play' },
  profile: 'auto',
  accept: ALL,
  audio: false,
  talk: false,
  ...over,
})

const three = () => ({
  high: new FakeBroker(MAIN_4K),
  mid: new FakeBroker(MAIN_HD),
  low: new FakeBroker(SUB),
})

function rig(streams: Streams, over?: Parameters<typeof fakeSources>[1]) {
  const sources = fakeSources(streams, over)
  const opener = createLiveOpener({
    sources,
    logger: specLogger(),
    attribution: { kind: 'ws-live', sessionId: 'connection' },
  })
  const open = (asked = request()): Promise<LiveOpening> =>
    opener.open(asked, () => {}, new AbortController().signal)
  const start = async (asked = request()): Promise<QualitySteps> => {
    const opening = await open(asked)
    if (!opening.ok || opening.auto === undefined) throw new Error('not automatic')
    opening.attach(NOTHING)
    return opening.auto
  }
  return { sources, conversions: sources.conversions, open, start }
}

const step = (
  steps: QualitySteps,
  name: QualityStep,
  signal = new AbortController().signal,
): Promise<StepOpening> => steps.open(name, signal)

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('where automatic quality starts', () => {
  it('on the lowest quality of the camera, with all of them above it', async () => {
    const streams = three()
    const { open, sources } = rig(streams)
    const opening = await open()
    expect(opening).toMatchObject({
      ok: true,
      opened: { served: 'low', profiles: ['high', 'mid', 'low'], codecPath: 'as-is' },
      auto: { tiers: ['high', 'mid', 'low'], start: 'low' },
    })
    // Nothing else is dialled for it.
    expect(sources.broker).toHaveBeenCalledOnce()
  })

  it('one stream that serves two qualities is one step', async () => {
    const low = new FakeBroker(SUB)
    const { open, sources } = rig({ high: new FakeBroker(MAIN_4K), low })
    const [high, , lowest] = await sources.slots(DEVICE)
    if (high === undefined || lowest === undefined) throw new Error('no slots')
    vi.mocked(sources.slots).mockResolvedValue([
      high,
      { ...lowest, profile: 'mid' },
      { ...lowest, profile: 'low' },
    ])
    expect(await open()).toMatchObject({
      opened: { served: 'mid' },
      auto: { tiers: ['high', 'mid'], start: 'mid' },
    })
  })

  it('a view as small as a tile stays there', async () => {
    const tile = await rig(three()).start(request({ view: { width: 200, height: 112 } }))
    expect(tile.tiers).toEqual(['low'])
    expect(await step(tile, 'high')).toEqual({ ok: false, refusal: { why: 'unavailable' } })
    const player = await rig(three()).start(request({ view: { width: 800, height: 450 } }))
    expect(player.tiers).toHaveLength(3)
  })
})

describe('a step of automatic quality', () => {
  it('is a stream of the camera as it is, where the device takes it', async () => {
    const streams = three()
    const steps = await rig(streams).start()
    const opening = await step(steps, 'high')
    expect(opening).toMatchObject({
      ok: true,
      served: { served: 'high', codecPath: 'as-is', reduced: null },
    })
    if (opening.ok) opening.pictures.attach(NOTHING)
    expect(streams.high.attached).toEqual(['ws-live'])
  })

  it('never wakes a camera, and leaves one alone that went to sleep', async () => {
    const admit = vi.fn<MediaLiveSources['admit']>(async () => ({ admit: true }))
    const { start, sources } = rig(three(), { admit })
    const steps = await start()
    expect(admit.mock.calls.map(([{ liveIntent }]) => liveIntent)).toEqual([true])
    admit.mockResolvedValue({ admit: false, reason: 'battery-asleep', detail: 'asleep' })
    for (const name of ['high', 'smallest'] as const) {
      expect(await step(steps, name)).toMatchObject({ refusal: { why: 'unavailable' } })
    }
    expect(admit.mock.calls.slice(1).map(([{ liveIntent }]) => liveIntent)).toEqual([false, false])
    expect(sources.broker).toHaveBeenCalledOnce()
  })

  it('a source nobody attached to is let go', async () => {
    const { start, sources } = rig(three())
    const steps = await start()
    const opening = await step(steps, 'mid')
    if (opening.ok) opening.pictures.release()
    await vi.advanceTimersByTimeAsync(UNUSED_SOURCE_RELEASE_MS)
    expect(sources.releaseUnused).toHaveBeenCalledWith(DEVICE, 'cam-mid')
  })

  it('a codec the device was not asked about is named, and its answer counts', async () => {
    const accept = { yes: [stringOf(SUB)], no: [] }
    const steps = await rig(three()).start(request({ accept }))
    expect(await step(steps, 'high')).toEqual({
      ok: false,
      refusal: { why: 'codec-unasked', codec: stringOf(MAIN_4K) },
    })
    steps.answered({ yes: [stringOf(MAIN_4K)], no: [] })
    expect(await step(steps, 'high')).toMatchObject({ ok: true })
    // The newest answer counts, and the older ones stay.
    steps.answered({ yes: [], no: [stringOf(MAIN_4K)] })
    expect(await step(steps, 'high')).toMatchObject({ refusal: { why: 'not-taken' } })
    expect(await step(steps, 'low')).toMatchObject({ ok: true })
  })

  it('of all the answers of a device the newest are kept', async () => {
    const steps = await rig(three()).start()
    for (const round of ['10', '20', '30']) {
      const others = Array.from({ length: 32 }, (_, index) => `avc1.64${round}${10 + index}`)
      steps.answered({ yes: others, no: others.map((codec) => codec.replace('avc1', 'hvc1')) })
    }
    expect(await step(steps, 'high')).toMatchObject({ refusal: { why: 'codec-unasked' } })
    steps.answered({ yes: [stringOf(MAIN_4K)], no: [] })
    expect(await step(steps, 'high')).toMatchObject({ ok: true })
  })

  it('is looked for in the streams the camera has now', async () => {
    const streams = three()
    const { start, sources } = rig(streams)
    const steps = await start()
    const [high, mid, low] = await sources.slots(DEVICE)
    if (high === undefined || mid === undefined || low === undefined) throw new Error('no slots')
    // The person gave the stream of mid to high, and nothing to mid.
    vi.mocked(sources.slots).mockResolvedValue([
      { ...high, sourceCamStreamId: 'cam-mid' },
      { ...mid, sourceCamStreamId: null },
      low,
    ])
    const opening = await step(steps, 'high')
    if (opening.ok) opening.pictures.attach(NOTHING)
    expect([streams.high.viewers, streams.mid.viewers]).toEqual([0, 1])
    expect([steps.tiers, steps.start]).toEqual([['high', 'low'], 'low'])
  })

  it('is not there for a camera that was removed, and nothing is dialled for it', async () => {
    const { start, sources } = rig(three())
    const steps = await start()
    vi.mocked(sources.slots).mockResolvedValue([])
    vi.mocked(sources.broker).mockClear()
    expect(await step(steps, 'high')).toEqual({ ok: false, refusal: { why: 'unavailable' } })
    expect(sources.broker).not.toHaveBeenCalled()
  })

  it('knows what it takes: measured, or what the conversion is given', async () => {
    const rungKbps = (_device: number, id: string): number | null =>
      id === 'cam-high' ? 6_000 : null
    const { start, conversions } = rig(
      { high: new FakeBroker(H265), low: new FakeBroker(SUB) },
      { rungKbps },
    )
    const steps = await start(request({ accept: { ...ALL, no: [stringOf(H265)] } }))
    expect([steps.kbps('high'), steps.kbps('low'), steps.kbps('smallest')]).toEqual([
      ...[6_000, null, 400],
    ])
    const opening = step(steps, 'high')
    await settle()
    conversions.arrive()
    expect(await opening).toMatchObject({ ok: true, served: { codecPath: 'converted' } })
    expect(steps.kbps('high')).toBe(3_000)
  })
})

describe('a conversion for a step', () => {
  const webrtcViewOf = (camStreamId: string, profile = WEBRTC_FALLBACK_PROFILE) =>
    buildTranscodeEgressRequest({ deviceId: DEVICE, camStreamId, sessionId: 'webrtc', profile })
  const smallOf = (camStreamId: string) =>
    webrtcViewOf(camStreamId, reduceProfileForTranscodeDown(WEBRTC_FALLBACK_PROFILE))

  it('of a quality the device cannot take is the one of the WebRTC view too', async () => {
    const { start, conversions } = rig({ high: new FakeBroker(H265), low: new FakeBroker(SUB) })
    const steps = await start(request({ accept: { ...ALL, no: [stringOf(H265)] } }))
    const opening = step(steps, 'high')
    await settle()
    const keys = conversions.started.map((asked) => egressTranscodeSharingKey(asked))
    expect(keys).toEqual([egressTranscodeSharingKey(webrtcViewOf('cam-high'))])
    conversions.arrive()
    expect(await opening).toMatchObject({ ok: true })
  })

  it('two views at the bottom step share one, and it is the one of the WebRTC view', async () => {
    const { start, conversions } = rig(three())
    const both = await Promise.all([start(), start()])
    const opening = Promise.all(both.map((steps) => step(steps, 'smallest')))
    await settle()
    expect(conversions.started).toHaveLength(1)
    const [started] = conversions.started
    if (started === undefined) throw new Error('nothing started')
    expect(egressTranscodeSharingKey(started)).toBe(egressTranscodeSharingKey(smallOf('cam-low')))
    conversions.arrive()
    for (const opened of await opening) {
      expect(opened).toMatchObject({
        ok: true,
        served: { served: 'low', codecPath: 'converted', reduced: 'link-slow' },
      })
      if (opened.ok) opened.pictures.release()
    }
    expect(conversions.held).toBe(0)
  })

  it('is not started while detection is slow, and one that runs is joined', async () => {
    const { start, conversions } = rig(three())
    const steps = await start()
    conversions.brakeOn = true
    expect(await step(steps, 'smallest')).toEqual({
      ok: false,
      refusal: { why: 'detection-busy' },
    })
    expect(conversions.started).toEqual([])
    const over = steps.untilNotBusy(new AbortController().signal)
    conversions.brakeGoesOff()
    expect(await over).toBe(true)
    conversions.brakeOn = true

    const running = conversions.open(smallOf('cam-low'))
    conversions.arrive()
    await running
    expect(await step(steps, 'smallest')).toMatchObject({ ok: true })
    expect(conversions.started).toHaveLength(1)
  })

  it('nor for a camera whose lowest quality is as small already', async () => {
    const { start, conversions } = rig(three(), { rungKbps: () => 300 })
    expect(await step(await start(), 'smallest')).toMatchObject({ ok: false })
    expect(conversions.started).toEqual([])
  })

  it('one that comes when nobody waits any more is let go', async () => {
    const { start, conversions } = rig(three())
    const steps = await start()
    const abort = new AbortController()
    const opening = step(steps, 'smallest', abort.signal)
    await settle()
    abort.abort()
    conversions.arrive()
    expect(await opening).toMatchObject({ ok: false })
    expect(conversions.held).toBe(0)
  })
})
