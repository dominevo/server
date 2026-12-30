/**
 * A cut around an instant is dated by "the newest packet is now" (D1334). A source that went silent
 * keeps its ring, so its newest packet is as old as the silence: the cut would be footage of another
 * moment under the date of the event. It is refused, with the age, and the caller takes another path.
 */
import type { CamProfile, EncodedPacket, IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import { StreamBrokerManager } from '../stream-broker/stream-broker-manager.js'

const DEVICE = 5
const T0 = 1_790_000_000_000

function recorder() {
  const lines: { message: string; extras: unknown }[] = []
  const note = (message: string, extras?: unknown): void => void lines.push({ message, extras })
  const logger: IScopedLogger = {
    debug: note,
    info: note,
    warn: note,
    error: note,
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

const packet = (pts: number): EncodedPacket => ({
  type: 'video',
  data: Buffer.from([0, 0, 0, 1, 0x65]),
  pts,
  dts: pts,
  keyframe: pts === 0,
  codec: 'h264',
})

function world(profiles: readonly CamProfile[]) {
  const { logger, lines } = recorder()
  const manager = new StreamBrokerManager(logger)
  manager['assignments'].set(DEVICE, {
    auto: false,
    map: Object.fromEntries(profiles.map((p) => [p, `cam-${p}`])),
  })
  // Both renditions were asked for before: each keeps its ring.
  manager['clipRetentionObserved'].set(DEVICE, new Map(profiles.map((p) => [p, 30])))
  const brokers = new Map(
    profiles.map((profile) => {
      const id = `${DEVICE}/cam-${profile}`
      const broker = new StreamBroker(id, logger)
      broker.setClipRetention(30)
      manager['brokers'].set(id, broker)
      return [profile, broker] as const
    }),
  )
  /** Ten packets a second, one key frame at the start, arriving in real time up to `endMs`. */
  const film = (profile: CamProfile, endMs: number): void => {
    for (let ms = 0; ms <= endMs; ms += 100) {
      vi.setSystemTime(T0 + ms)
      brokers.get(profile)?.pushEncodedPacket(packet(ms))
    }
  }
  const cut = (aroundMs: number) =>
    manager.renderPreBufferClip({
      deviceId: DEVICE,
      aroundMs,
      preRollSec: 1,
      postRollSec: 0.5,
      format: 'mp4',
      maxWidth: 960,
      fps: 5,
      speed: 1,
    })
  return { film, cut, lines }
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

describe('a cut from a source that stopped sending', () => {
  it('is refused when the newest packet is minutes old, and says how old', async () => {
    const w = world(['low'])
    w.film('low', 5_000)
    const pressAt = T0 + 5_000 + 600_000
    vi.setSystemTime(pressAt + 500)

    await expect(w.cut(pressAt)).rejects.toThrow(/sent nothing for 600500 ms/)
    expect(w.lines).toContainEqual({
      message: 'clip cut refused: the stream is silent',
      extras: {
        tags: { deviceId: DEVICE },
        meta: { profile: 'low', ageMs: 600_500, maxAgeMs: 2_000 },
      },
    })
  })

  it('a stream with one key frame in five seconds is not silent: its cut goes on to be rendered', async () => {
    const w = world(['low'])
    w.film('low', 5_000)
    vi.setSystemTime(T0 + 5_900)
    // Past the choice of the window: only the binary is missing here.
    await expect(w.cut(T0 + 5_300)).rejects.toThrow(/ffmpeg/)
  })

  it('another profile that still sends is used', async () => {
    const w = world(['low', 'high'])
    w.film('low', 5_000)
    w.film('high', 20_000)
    vi.setSystemTime(T0 + 20_600)
    await expect(w.cut(T0 + 20_000)).rejects.toThrow(/ffmpeg/)
    expect(w.lines).toContainEqual({
      message: 'clip fell back to a retained profile',
      extras: { tags: { deviceId: DEVICE }, meta: { wanted: 'low', used: 'high' } },
    })
  })
})
