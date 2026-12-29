/**
 * The two hosts of the one timeline, the WebRTC view and the media protocol (planning#1368): what a
 * person does lands on the same moment, and a drag reads no more than it does over WebRTC.
 */
import type { PageMessage } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ControlMessage } from '../../recorded/control-protocol.js'
import { RecordedFeeder } from '../../recorded/recorded-feeder.js'
import { createRecordedReading } from '../../recorded/recorded-reading.js'
import { ScrubFragmentCache } from '../../recorded/scrub-fragment-cache.js'
import { TimelineSession } from '../../recorded/timeline-session.js'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { CAMERA, fakeAllTime, HOUR, RecordedRig } from './fixtures/recorded-rig.js'
import { demuxFrom, type Footage, RecordingsModel, T0 } from './fixtures/recordings-model.js'

vi.mock('../../recorded/demux-off-thread.js', async (original) => {
  const { demuxOfModel } = await import('./fixtures/recordings-model.js')
  return { ...(await original<object>()), demuxSegmentPreferJsOffThread: demuxOfModel }
})

const AT = T0 + 600_000
const MINUTE = 60_000

interface Host {
  readonly recorder: RecordingsModel
  run(ms: number): Promise<void>
  play(atMs: number): void
  seek(atMs: number): void
  scrubStart(): void
  scrubTo(atMs: number): void
  scrubCommit(atMs: number): void
  setRate(rate: number): void
  step(dir: 1 | -1): void
  /** The moment the person sees now. */
  readonly position: number | null
}

/** The timeline as the WebRTC view hosts it, with a viewer that confirms every position. */
class WebrtcHost implements Host {
  readonly recorder: RecordingsModel
  position: number | null = null
  private readonly timeline: TimelineSession

  constructor(footage: readonly Footage[]) {
    this.recorder = new RecordingsModel(footage)
    demuxFrom(this.recorder)
    const { access } = this.recorder
    const reading = createRecordedReading({
      ...{ deviceId: CAMERA, access, ffmpegPath: () => null, onNoFfmpeg: () => {} },
      ...{ logger: specLogger(), meta: {} },
    })
    const fragmentCache = new ScrubFragmentCache()
    this.timeline = new TimelineSession({
      deviceId: CAMERA,
      session: {
        setLiveFeedGate: () => {},
        pushRecordedAccessUnit: () => {},
        requestKeyframe: () => {},
        sendControl: () => {},
      },
      mayPlay: () => true,
      locate: access.locate,
      makeFeeder: (profile) =>
        new RecordedFeeder({
          ...{ deviceId: CAMERA, profile, fragmentCache },
          ...{ locate: access.locate, readBytes: access.readBytes, demux: reading.demux },
          ...(reading.readGop === undefined ? {} : { readGop: reading.readGop }),
          sink: { pushAccessUnit: () => {} },
          onState: () => {},
          onPosition: (epochMs, seq) => {
            this.position = epochMs
            if (seq !== undefined) setTimeout(() => this.say({ t: 'scrubAck', seq }), 6)
          },
          onScrubTierMiss: (miss) => void this.timeline.handleScrubTierMiss(miss),
        }),
    })
  }

  private say(message: ControlMessage): void {
    void this.timeline.handleControl(message)
  }

  async run(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 1) await vi.advanceTimersByTimeAsync(1)
  }

  play = (epoch: number): void =>
    this.say({ t: 'playRecorded', deviceId: CAMERA, epoch, profile: 'low' })
  seek = (epoch: number): void => this.say({ t: 'seek', epoch })
  scrubStart = (): void => this.say({ t: 'scrubStart' })
  scrubTo = (epoch: number): void => this.say({ t: 'scrubTo', epoch })
  scrubCommit = (epoch: number): void => this.say({ t: 'scrubCommit', epoch })
  setRate = (rate: number): void => this.say({ t: 'setRate', rate })
  step = (dir: 1 | -1): void => this.say({ t: 'stepFrame', dir })
}

class ProtocolHost implements Host {
  private readonly rig: RecordedRig

  constructor(footage: readonly Footage[]) {
    this.rig = new RecordedRig(footage)
  }

  get recorder(): RecordingsModel {
    return this.rig.recorder
  }

  get position(): number | null {
    return this.rig.shown().at(-1) ?? null
  }

  run = (ms: number): Promise<void> => this.rig.run(ms)
  private say = (message: PageMessage): void => this.rig.ask(message)
  play = (atMs: number): void => this.rig.openAt(atMs)
  seek = (atMs: number): void => this.say({ t: 'seek', stream: 1, atMs })
  scrubStart = (): void => this.say({ t: 'scrubStart', stream: 1 })
  scrubTo = (atMs: number): void => this.say({ t: 'scrubTo', stream: 1, atMs })
  scrubCommit = (atMs: number): void => this.say({ t: 'scrubCommit', stream: 1, atMs })
  setRate = (rate: number): void =>
    this.say(rate === 0 ? { t: 'pause', stream: 1 } : { t: 'setRate', stream: 1, rate })
  step = (dir: 1 | -1): void => this.say({ t: 'step', stream: 1, dir })
}

const HOSTS = { webrtc: WebrtcHost, protocol: ProtocolHost } as const

beforeEach(fakeAllTime)
afterEach(() => vi.useRealTimers())

describe.each(['webrtc', 'protocol'] as const)('hosted by the %s side', (name) => {
  const start = async (footage: readonly Footage[] = HOUR): Promise<Host> => {
    const host = new HOSTS[name](footage)
    host.play(AT)
    await host.run(300)
    return host
  }
  /** Reports of a position come once a second over WebRTC. */
  const isNear = (position: number | null, atMs: number, withinMs: number): void => {
    expect(position).toBeGreaterThanOrEqual(atMs - withinMs)
    expect(position).toBeLessThanOrEqual(atMs + withinMs)
  }

  it('plays from where it was asked', async () => {
    const host = await start()
    await host.run(3_000)
    isNear(host.position, AT + 3_300, 1_100)
  })

  it('a paused seek stands on the moment, and steps from there', async () => {
    const host = await start()
    host.setRate(0)
    host.seek(AT + 5 * MINUTE)
    await host.run(500)
    isNear(host.position, AT + 5 * MINUTE, 40)
    host.step(1)
    await host.run(100)
    isNear(host.position, AT + 5 * MINUTE + 40, 0)
  })

  it('plays twice as fast', async () => {
    const host = await start()
    host.setRate(2)
    await host.run(3_000)
    isNear(host.position, AT + 6_300, 2_200)
  })

  it('a drag shows the last position, and the release plays from there', async () => {
    const host = await start()
    host.scrubStart()
    for (let index = 1; index <= 10; index += 1) {
      host.scrubTo(AT + index * MINUTE)
      await host.run(40)
    }
    await host.run(300)
    isNear(host.position, AT + 10 * MINUTE, 40)
    host.scrubCommit(AT + 10 * MINUTE)
    await host.run(2_000)
    isNear(host.position, AT + 10 * MINUTE + 2_000, 1_100)
  })

  it('a seek into a short hole lands on the footage next to it', async () => {
    const host = await start([
      { profile: 'low', from: T0, to: AT + MINUTE },
      { profile: 'low', from: AT + 5 * MINUTE, to: AT + 9 * MINUTE },
    ])
    host.setRate(0)
    host.seek(AT + 4 * MINUTE)
    await host.run(500)
    isNear(host.position, AT + 5 * MINUTE, 40)
  })
})

describe('what a drag reads', () => {
  it.each([
    ['fast, over an hour', 30_000],
    ['slow, inside a few groups', 100],
  ])('100 positions in a second, %s: no more than over WebRTC', async (_what, stepMs) => {
    const readsOf = async (name: keyof typeof HOSTS): Promise<number> => {
      const host = new HOSTS[name](HOUR)
      host.play(AT)
      await host.run(300)
      host.recorder.readMs = 5
      host.scrubStart()
      await host.run(20)
      const before = host.recorder.reads.length
      for (let index = 1; index <= 100; index += 1) {
        host.scrubTo(AT + index * stepMs)
        await host.run(10)
      }
      const reads = host.recorder.reads.length - before
      expect(reads).toBeGreaterThan(0)
      return reads
    }
    const webrtc = await readsOf('webrtc')
    expect(await readsOf('protocol')).toBeLessThanOrEqual(webrtc)
  })
})
