/**
 * A delivered parcel's picture (planning#1480): which stored frame it is cut
 * from, and when its own box may be drawn on it.
 *
 * A package-event rule has no trigger-instant gate (`narrowToTriggerInstant`
 * is for `immediate`), and the ladder reads the source TRACK first: its best
 * frame can be minutes older than the delivery, when the parcel was in a
 * hand. The row's box is true only near the delivery, so the frame nearest the
 * delivery wins across owners, and a frame past the bound ships as the whole
 * scene with the distance said.
 */
import type { IScopedLogger, MediaFile } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  NC_STILL_WAIT_MS,
  NcDispatcher,
  type NcSendInput,
  type NcTargetRef,
} from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_792_593_648_000
const W = 640
const H = 360
const GREY = [128, 128, 128] as const
const GREEN = [20, 200, 20] as const
/** x 64..160, y 36..97 px — clear of the pixel the colour is sampled at. */
const PARCEL_BOX = { x: 0.1, y: 0.1, w: 0.15, h: 0.17 }

async function jpeg(rgb: readonly [number, number, number]): Promise<string> {
  const buf = await sharp({
    create: { width: W, height: H, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } },
  })
    .jpeg({ quality: 95 })
    .toBuffer()
  return buf.toString('base64')
}

async function file(
  kind: MediaFile['kind'],
  rgb: readonly [number, number, number],
  timestamp: number,
): Promise<MediaFile> {
  return makeTestMediaFile({ kind, base64: await jpeg(rgb), sizeBytes: 1, timestamp })
}

const TARGETS: readonly NcTargetRef[] = [
  { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'zentik', enabled: true },
]

interface Line {
  readonly message: string
  readonly tags: Record<string, unknown>
  readonly meta: Record<string, unknown>
}

function recordingLogger(): { logger: IScopedLogger; lines: Line[] } {
  const lines: Line[] = []
  const at =
    () =>
    (
      message: string,
      extras?: { tags?: Record<string, unknown>; meta?: Record<string, unknown> },
    ) =>
      void lines.push({ message, tags: extras?.tags ?? {}, meta: extras?.meta ?? {} })
  const logger: IScopedLogger = {
    debug: at(),
    info: at(),
    warn: at(),
    error: at(),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

type ImageMode = 'scene-boxes' | 'crop' | 'clean'

function entry(mediaImage: ImageMode, media: 'best' | 'none' = 'best'): NcOutboxEntry {
  return {
    id: 'rule-1:ev-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-parcel',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    payload: {
      ruleName: 'Consegna pacco',
      delivery: 'package-event',
      priority: 3,
      media,
      mediaImage,
      mediaGif: true,
      subject: {
        deviceId: 101,
        trackId: 'trk-parcel',
        eventId: 'ev-1',
        className: 'package',
        packagePhase: 'delivered',
        bbox: PARCEL_BOX,
        zones: [],
        timestamp: T0,
      },
    },
  }
}

type PastStill = (
  deviceId: number,
  atMs: number,
) => Promise<{ readonly base64: string; readonly contentType: string } | null>

async function ship(
  mediaImage: ImageMode,
  frames: { track: readonly MediaFile[]; object: readonly MediaFile[] },
  pastStill?: PastStill,
  deliveries = 1,
  options: {
    readonly media?: 'best' | 'none'
    readonly realClock?: boolean
    /** Clock jump before each delivery after the first. */
    readonly gapMs?: number
    /** Each further delivery is the outbox's retry of the first (attempts climb). */
    readonly asRetries?: boolean
  } = {},
): Promise<{ bytes: Uint8Array; lines: Line[]; sends: NcSendInput[]; sleeps: number[] }> {
  const { logger, lines } = recordingLogger()
  // A sleep moves the clock: elapsed time, not a count of sleeps, spends the
  // still wait. `realClock` leaves both to the (fake) timers of the spec.
  let clock = T0
  const sleeps: number[] = []
  const sends: NcSendInput[] = []
  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () => TARGETS,
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async (ownerKind) => (ownerKind === 'track' ? frames.track : frames.object),
    // A parked parcel has no trail near the frame.
    getSubjectTrail: async () => [],
    getTracksAt: async () => [],
    getDeviceName: async () => 'Camera front door',
    ...(pastStill !== undefined ? { getPastStill: pastStill } : {}),
    ...(options.realClock === true
      ? {
          now: () => Date.now(),
          sleep: async (ms: number) => {
            sleeps.push(ms)
            await new Promise<void>((resolve) => setTimeout(resolve, ms))
          },
        }
      : {
          now: () => clock,
          sleep: async (ms: number) => {
            clock += ms
          },
        }),
  })
  for (let i = 0; i < deliveries; i += 1) {
    if (i > 0) clock += options.gapMs ?? 0
    await dispatcher.deliver({
      ...entry(mediaImage, options.media),
      id: `rule-1:ev-1:tgt-${String(i)}`,
      attempts: options.asRetries === true ? i : 0,
    })
  }
  const bytes = sends[0]?.notification.attachments?.find((a) => a.mediaType === 'image')?.bytes
  return { bytes: bytes ?? new Uint8Array(), lines, sends, sleeps }
}

async function pixel(bytes: Uint8Array, x: number, y: number): Promise<readonly number[]> {
  const { data, info } = await sharp(Buffer.from(bytes)).raw().toBuffer({ resolveWithObject: true })
  const i = (y * info.width + x) * info.channels
  return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]
}

const close = (px: readonly number[], rgb: readonly number[], tol = 40): boolean =>
  px.every((v, i) => Math.abs(v - (rgb[i] ?? 0)) <= tol)

/** On the parcel box's left edge, and on a spot the box never touches. */
const EDGE = { x: 64, y: 66 }
const ELSEWHERE = { x: 320, y: 270 }

describe('a delivered parcel, scene-boxes + gif', () => {
  it('is cut from the frame nearest the delivery, across owners, with its box drawn', async () => {
    const out = await ship('scene-boxes', {
      track: [await file('keyFrame', GREY, T0 - 300_000)],
      object: [await file('fullFrame', GREEN, T0 + 500)],
    })
    expect(close(await pixel(out.bytes, ELSEWHERE.x, ELSEWHERE.y), GREEN)).toBe(true)
    // The stroke is not the frame's green (JPEG chroma blends its exact hue on a green ground).
    expect(close(await pixel(out.bytes, EDGE.x, EDGE.y), GREEN)).toBe(false)
  })

  it('with only a distant frame ships the whole scene, no box, and says how far it was', async () => {
    const out = await ship('scene-boxes', {
      track: [await file('keyFrame', GREY, T0 - 300_000)],
      object: [],
    })
    expect(close(await pixel(out.bytes, EDGE.x, EDGE.y), GREY)).toBe(true)
    const said = out.lines.filter((l) => l.message.includes('parcel box not drawn'))
    expect(said).toHaveLength(1)
    expect(said[0]?.tags).toEqual({ deviceId: 101 })
    expect(said[0]?.meta).toMatchObject({ offsetMs: -300_000 })
  })
})

describe('a delivered parcel, crop + gif', () => {
  it('a near frame gives a crop on the parcel', async () => {
    const out = await ship('crop', {
      track: [await file('keyFrame', GREY, T0 - 300_000)],
      object: [await file('fullFrame', GREEN, T0 + 500)],
    })
    const meta = await sharp(Buffer.from(out.bytes)).metadata()
    expect(meta.width).toBeLessThan(W)
    expect(out.sends[0]?.notification.attachments?.[0]?.name).toBe('crop.jpg')
  })

  it('a distant frame gives the whole scene', async () => {
    const out = await ship('crop', {
      track: [await file('keyFrame', GREY, T0 - 300_000)],
      object: [],
    })
    const meta = await sharp(Buffer.from(out.bytes)).metadata()
    expect(meta.width).toBe(W)
    expect(meta.height).toBe(H)
  })
})

describe('a delivered parcel with no stored frame near the delivery (ring frame)', () => {
  const ringShot = async (rgb: readonly [number, number, number]) => ({
    base64: await jpeg(rgb),
    contentType: 'image/jpeg',
  })
  const farOnly = async () => ({
    track: [await file('keyFrame', GREY, T0 - 300_000)],
    object: [],
  })
  const ringLines = (lines: Line[]) =>
    lines.filter((l) => l.message.includes('parcel ring frame not available'))

  it('a near stored frame: the ring is not asked', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    await ship(
      'scene-boxes',
      {
        track: [await file('keyFrame', GREY, T0 - 300_000)],
        object: [await file('fullFrame', GREEN, T0 + 500)],
      },
      past,
    )
    expect(past).not.toHaveBeenCalled()
  })

  it('a distant frame: ONE ring frame at the delivery instant, the row box drawn on it', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    const out = await ship('scene-boxes', await farOnly(), past)
    expect(past).toHaveBeenCalledTimes(1)
    expect(past).toHaveBeenCalledWith(101, T0)
    expect(close(await pixel(out.bytes, ELSEWHERE.x, ELSEWHERE.y), GREEN)).toBe(true)
    expect(close(await pixel(out.bytes, EDGE.x, EDGE.y), GREEN)).toBe(false)
    expect(ringLines(out.lines)).toHaveLength(0)
  })

  it('several targets of one delivery cut the ring once', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    const out = await ship('scene-boxes', await farOnly(), past, 3)
    expect(out.sends).toHaveLength(3)
    expect(past).toHaveBeenCalledTimes(1)
  })

  it('a crop on a distant frame is cut around the parcel on the ring frame', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    const out = await ship('crop', await farOnly(), past)
    const meta = await sharp(Buffer.from(out.bytes)).metadata()
    expect(meta.width).toBeLessThan(W)
    expect(out.sends[0]?.notification.attachments?.[0]?.name).toBe('crop.jpg')
  })

  it('a clean picture does not ask the ring', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    await ship('clean', await farOnly(), past)
    expect(past).not.toHaveBeenCalled()
  })

  it('the ring has no frame: the scene without a box, and the reason is said', async () => {
    const out = await ship('scene-boxes', await farOnly(), async () => null)
    expect(close(await pixel(out.bytes, EDGE.x, EDGE.y), GREY)).toBe(true)
    const said = ringLines(out.lines)
    expect(said.length).toBeGreaterThan(0)
    for (const line of said) expect(line.tags).toEqual({ deviceId: 101 })
    expect(said[0]?.meta).toMatchObject({ reason: 'ring-no-frame', atMs: T0, attempt: 1 })
  })

  it('a refused read: the scene without a box, and the reason is said', async () => {
    const out = await ship('scene-boxes', await farOnly(), async () => {
      throw new Error('ring is empty')
    })
    expect(close(await pixel(out.bytes, EDGE.x, EDGE.y), GREY)).toBe(true)
    const said = ringLines(out.lines)
    expect(said.length).toBeGreaterThan(0)
    for (const line of said) expect(line.tags).toEqual({ deviceId: 101 })
    expect(said[0]?.meta).toMatchObject({ reason: 'ring-refused', error: 'ring is empty' })
  })

  it('a miss is not remembered: the outbox retry asks again and the frame lands', async () => {
    let answers = 0
    const past = vi.fn<PastStill>(async () => {
      answers += 1
      return answers < 2 ? null : ringShot(GREEN)
    })
    const out = await ship('scene-boxes', await farOnly(), past, 3, {
      asRetries: true,
      gapMs: 20_000,
    })
    expect(past).toHaveBeenCalledTimes(2)
    const bytes = out.sends[1]?.notification.attachments?.find((a) => a.mediaType === 'image')
    expect(
      close(await pixel(bytes?.bytes ?? new Uint8Array(), ELSEWHERE.x, ELSEWHERE.y), GREEN),
    ).toBe(true)
    expect(close(await pixel(bytes?.bytes ?? new Uint8Array(), EDGE.x, EDGE.y), GREEN)).toBe(false)
    expect(ringLines(out.lines)).toHaveLength(1)
  })

  it('once the still wait is spent no new cut starts for a sibling target', async () => {
    const past = vi.fn<PastStill>(async () => null)
    await ship('scene-boxes', await farOnly(), past, 3, { gapMs: 20_000 })
    expect(past).toHaveBeenCalledTimes(1)
  })

  it('a package rule that attaches nothing asks no ring frame', async () => {
    const past = vi.fn<PastStill>(async () => ringShot(GREEN))
    const out = await ship('crop', await farOnly(), past, 1, { media: 'none' })
    expect(past).not.toHaveBeenCalled()
    expect(out.sends[0]?.notification.attachments ?? []).toHaveLength(0)
  })

  it('a ring that never answers is cut off at the ONE still wait, cut and poll together', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(T0)
    try {
      const past = vi.fn<PastStill>(() => new Promise(() => {}))
      let done = false
      const pending = ship('scene-boxes', { track: [], object: [] }, past, 1, {
        realClock: true,
      }).then((out) => {
        done = true
        return out
      })
      // The cut and the render do real work (sharp) between timers: step the
      // clock, letting that settle each step.
      let steps = 0
      while (!done && steps < 400) {
        await vi.advanceTimersByTimeAsync(50)
        await new Promise<void>((resolve) => setImmediate(resolve))
        steps += 1
      }
      expect(done).toBe(true)
      const out = await pending
      // Nothing is stored and the ring never answered: text only, on time.
      expect(out.bytes.length).toBe(0)
      expect(past).toHaveBeenCalledTimes(1)
      const said = ringLines(out.lines)
      expect(said).toHaveLength(1)
      expect(said[0]?.tags).toEqual({ deviceId: 101 })
      // The cut spent the whole wait: the poll after it sleeps no further.
      expect(said[0]?.meta).toMatchObject({ reason: 'ring-timeout', ageMs: NC_STILL_WAIT_MS })
      expect(out.sleeps).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})
