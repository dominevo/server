/**
 * A picture of the moment when the event's own frame is no longer held (planning#1809).
 *
 * A hub that is behind recycles the frame before the capture reads it: the stored still never
 * lands, the poll spends its bound, and the first push left with no picture although the clip of
 * the same moment existed. The still wait now cuts ONE frame of that clip at the trigger instant
 * while it is still polling, and ships it when the stored frame has not landed by the end of the
 * wait.
 *
 * Pinned here: the clip frame goes with the first push, a stored frame that lands in time still
 * wins, the message never leaves later than it did before the cut existed (`OLD_*`: the times the
 * wait took then), one cut serves every row of a moment, a camera that keeps no clip is not asked,
 * and the decision is named on one line.
 */

import type { IScopedLogger, MediaFile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { NC_CLIP_FRAME_AFTER_MS } from '../clip-frame-still.js'
import {
  NC_STILL_WAIT_MS,
  NcDispatcher,
  type NcSendInput,
  type NcTargetRef,
} from '../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'

const T0 = 1_787_331_449_282
const CAMERA = 101
const DECISION = 'still source decided — the event frame did not land'

/** When the message left before the cut existed: the bound, and not a millisecond more. */
const OLD_BOUND_MS = NC_STILL_WAIT_MS
/** A capture that had already ended with no picture: no wait at all. */
const OLD_ENDED_ON_ENTRY_MS = 0
/** A capture that ends during the first poll: the moment it ended. */
const CAPTURE_ENDS_AFTER_MS = 300
/** A linked camera being woken: until the wake gives up. */
const WAKE_GIVES_UP_AFTER_MS = 12_000

interface LoggedLine {
  readonly level: string
  readonly message: string
  readonly meta: Record<string, unknown>
  readonly tags: Record<string, unknown>
}

interface LogExtras {
  readonly meta?: Record<string, unknown>
  readonly tags?: Record<string, unknown>
}

function makeRecordingLogger(): { logger: IScopedLogger; lines: LoggedLine[] } {
  const lines: LoggedLine[] = []
  const at =
    (level: string) =>
    (message: string, extras?: LogExtras): void => {
      lines.push({ level, message, meta: extras?.meta ?? {}, tags: extras?.tags ?? {} })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

const b64 = (text: string): string => Buffer.from(text).toString('base64')

function mediaFile(kind: MediaFile['kind'], timestamp: number): MediaFile {
  return makeTestMediaFile({ kind, base64: b64(`${kind}-bytes`), sizeBytes: 8, timestamp })
}

const TARGETS: readonly NcTargetRef[] = [
  { id: 'tgt-1', addonId: 'notifiers', name: 'A phone', kind: 'zentik', enabled: true },
  { id: 'tgt-2', addonId: 'notifiers', name: 'Another phone', kind: 'zentik', enabled: true },
]

function makeEntry(
  payload: Partial<NcOutboxPayload> = {},
  row: Partial<NcOutboxEntry> = {},
): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: CAMERA,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    ...row,
    payload: {
      ruleName: 'Person at the door',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      mediaFrame: 'full',
      subject: {
        deviceId: CAMERA,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'person',
        zones: [],
        timestamp: T0,
      },
      ...payload,
    },
  }
}

/** A virtual clock: sleepers are woken in the order of their wake time, no real seconds pass. */
interface Clock {
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
  readonly elapsed: () => number
}

interface PendingSleep {
  readonly at: number
  readonly resolve: () => void
}

function makeClock(): Clock {
  let t = T0
  const pending: PendingSleep[] = []
  let armed = false
  const arm = (): void => {
    if (armed || pending.length === 0) return
    armed = true
    setTimeout(tick, 0)
  }
  const tick = (): void => {
    armed = false
    if (pending.length === 0) return
    t = Math.max(t, Math.min(...pending.map((p) => p.at)))
    for (const p of pending.filter((p) => p.at <= t)) p.resolve()
    pending.splice(0, pending.length, ...pending.filter((p) => p.at > t))
    arm()
  }
  return {
    now: () => t,
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        pending.push({ at: t + ms, resolve })
        arm()
      }),
    elapsed: () => t - T0,
  }
}

interface PastStillCall {
  readonly deviceId: number
  readonly atMs: number
  readonly askedAtMs: number
}

interface Harness {
  readonly dispatcher: NcDispatcher
  readonly sends: NcSendInput[]
  readonly lines: LoggedLine[]
  readonly clock: Clock
  readonly clipAsks: PastStillCall[]
}

type DispatcherDeps = ConstructorParameters<typeof NcDispatcher>[0]
type PastStill = NonNullable<DispatcherDeps['getPastStill']>

function makeHarness(
  clip: PastStill | null,
  overrides: Partial<DispatcherDeps> = {},
  clock: Clock = makeClock(),
): Harness {
  const { logger, lines } = makeRecordingLogger()
  const sends: NcSendInput[] = []
  const clipAsks: PastStillCall[] = []
  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () => TARGETS,
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'A camera',
    now: clock.now,
    sleep: clock.sleep,
    ...(clip === null
      ? {}
      : {
          getPastStill: (deviceId: number, atMs: number) => {
            clipAsks.push({ deviceId, atMs, askedAtMs: clock.elapsed() })
            return clip(deviceId, atMs)
          },
        }),
    ...overrides,
  })
  return { dispatcher, sends, lines, clock, clipAsks }
}

const imageOf = (send: NcSendInput | undefined): string | undefined => {
  const image = (send?.notification.attachments ?? []).find((a) => a.mediaType === 'image')
  return image?.bytes === undefined ? undefined : Buffer.from(image.bytes).toString()
}

const firstImage = (h: Harness): string | undefined => imageOf(h.sends[0])

/** A row about a live track with no stored event yet: what the capture's end is asked of. */
const trackOnly = (): NcOutboxEntry =>
  makeEntry({
    subject: { deviceId: CAMERA, trackId: 'trk-1', className: 'person', zones: [], timestamp: T0 },
  })

const decisions = (h: Harness): readonly LoggedLine[] =>
  h.lines.filter((line) => line.message === DECISION)

const clipHolds: PastStill = async () => ({ base64: b64('clip-frame'), contentType: 'image/jpeg' })
const clipNeverAnswers: PastStill = () => new Promise(() => undefined)

describe('NcDispatcher — a frame of the clip when the event frame is not held', () => {
  it('ships a frame of the clip with the first push when no stored frame lands', async () => {
    const h = makeHarness(clipHolds)
    await h.dispatcher.deliver(makeEntry())
    expect(h.sends).toHaveLength(1)
    expect(firstImage(h)).toBe('clip-frame')
    // ONE cut, of this camera, at the trigger instant, and not before the poll had its chance.
    expect(h.clipAsks).toHaveLength(1)
    expect(h.clipAsks[0]).toMatchObject({ deviceId: CAMERA, atMs: T0 })
    expect(h.clipAsks[0]?.askedAtMs).toBeGreaterThanOrEqual(NC_CLIP_FRAME_AFTER_MS)
    expect(h.clipAsks[0]?.askedAtMs).toBeLessThan(NC_STILL_WAIT_MS)
    expect(h.clock.elapsed()).toBe(OLD_BOUND_MS)
    const line = decisions(h)
    expect(line).toHaveLength(1)
    expect(line[0]?.tags).toEqual({ deviceId: CAMERA })
    expect(line[0]?.meta).toMatchObject({ source: 'clip-frame', clip: 'used', recordId: 'ev-1' })
  })

  it('a stored frame that lands inside the bound wins over the clip frame', async () => {
    const clock = makeClock()
    const h = makeHarness(
      clipHolds,
      {
        getMediaForOwner: async (ownerKind) =>
          ownerKind === 'track' && clock.elapsed() >= NC_CLIP_FRAME_AFTER_MS + 500
            ? [mediaFile('firstFrame', T0 + 100)]
            : [],
      },
      clock,
    )
    await h.dispatcher.deliver(makeEntry())
    expect(firstImage(h)).toBe('firstFrame-bytes')
    expect(decisions(h)).toHaveLength(0)
  })

  it('a stored frame that lands before the cut would start asks the clip for nothing', async () => {
    const clock = makeClock()
    const h = makeHarness(
      clipHolds,
      {
        getMediaForOwner: async (ownerKind) =>
          ownerKind === 'track' && clock.elapsed() >= 500 ? [mediaFile('firstFrame', T0)] : [],
      },
      clock,
    )
    await h.dispatcher.deliver(makeEntry())
    expect(firstImage(h)).toBe('firstFrame-bytes')
    expect(h.clipAsks).toHaveLength(0)
  })

  it('a clip that refuses leaves the later stored frame, and the line says why', async () => {
    const h = makeHarness(
      async () => {
        throw new Error('the clip ring held no footage at that instant')
      },
      {
        getMediaForOwner: async (ownerKind) =>
          ownerKind === 'track' ? [mediaFile('keyFrame', T0 + 8000)] : [],
      },
    )
    await h.dispatcher.deliver(makeEntry())
    expect(firstImage(h)).toBe('keyFrame-bytes')
    expect(decisions(h)[0]?.meta).toMatchObject({
      source: 'later-frame',
      clip: 'clip-refused',
      error: 'the clip ring held no footage at that instant',
    })
  })

  it('a clip that never answers leaves the message at the old bound', async () => {
    const h = makeHarness(clipNeverAnswers)
    await h.dispatcher.deliver(makeEntry())
    expect(h.sends).toHaveLength(1)
    expect(firstImage(h)).toBeUndefined()
    expect(h.clock.elapsed()).toBe(OLD_BOUND_MS)
    expect(decisions(h)[0]?.tags).toEqual({ deviceId: CAMERA })
    expect(decisions(h)[0]?.meta).toMatchObject({ source: 'none', clip: 'clip-pending' })
  })

  it('a cut that answers just after the bound is not waited for', async () => {
    const clock = makeClock()
    const h = makeHarness(
      async () => {
        await clock.sleep(NC_STILL_WAIT_MS - NC_CLIP_FRAME_AFTER_MS + 200)
        return { base64: b64('clip-frame'), contentType: 'image/jpeg' }
      },
      {},
      clock,
    )
    await h.dispatcher.deliver(makeEntry())
    expect(firstImage(h)).toBeUndefined()
    expect(h.clock.elapsed()).toBe(OLD_BOUND_MS)
  })

  it('a capture that had ended with no picture ships at once, and starts no cut', async () => {
    const h = makeHarness(clipNeverAnswers, { stillSettled: () => true })
    await h.dispatcher.deliver(trackOnly())
    expect(h.sends).toHaveLength(1)
    expect(h.clock.elapsed()).toBe(OLD_ENDED_ON_ENTRY_MS)
    expect(h.clipAsks).toHaveLength(0)
    expect(decisions(h)[0]?.meta).toMatchObject({ source: 'none', clip: 'clip-not-started' })
  })

  it('a capture that ends on the first poll ships then, and starts no cut', async () => {
    const clock = makeClock()
    const h = makeHarness(
      clipNeverAnswers,
      { stillLanding: () => clock.sleep(CAPTURE_ENDS_AFTER_MS) },
      clock,
    )
    await h.dispatcher.deliver(trackOnly())
    expect(h.sends).toHaveLength(1)
    expect(h.clock.elapsed()).toBe(CAPTURE_ENDS_AFTER_MS)
    expect(h.clipAsks).toHaveLength(0)
  })

  it('a linked camera being woken: the message leaves when the wake gives up, clip or not', async () => {
    const wake: Partial<DispatcherDeps> = { stillDeadline: () => T0 + WAKE_GIVES_UP_AFTER_MS }
    const pending = makeHarness(clipNeverAnswers, wake)
    await pending.dispatcher.deliver(makeEntry())
    expect(pending.clock.elapsed()).toBe(WAKE_GIVES_UP_AFTER_MS)
    expect(firstImage(pending)).toBeUndefined()
    // The cut that answered inside that time is the gain: same instant, with a picture.
    const held = makeHarness(clipHolds, wake)
    await held.dispatcher.deliver(makeEntry())
    expect(held.clock.elapsed()).toBe(WAKE_GIVES_UP_AFTER_MS)
    expect(firstImage(held)).toBe('clip-frame')
  })

  it('a camera whose rules keep no clip is not asked, and one line says so', async () => {
    const h = makeHarness(clipHolds, { ringRetentionSecFor: () => 0 })
    await h.dispatcher.deliver(makeEntry())
    expect(h.clipAsks).toHaveLength(0)
    expect(firstImage(h)).toBeUndefined()
    expect(h.clock.elapsed()).toBe(OLD_BOUND_MS)
    expect(decisions(h)).toHaveLength(1)
    expect(decisions(h)[0]?.meta).toMatchObject({ source: 'none', clip: 'no-clip-held' })
  })

  it('the rows of one moment share one cut, at the same time or one after the other', async () => {
    const second = makeEntry({}, { id: 'rule-1:trk-1:tgt-2', targetId: 'tgt-2' })
    const together = makeHarness(clipHolds)
    await Promise.all([
      together.dispatcher.deliver(makeEntry()),
      together.dispatcher.deliver(second),
    ])
    expect(together.clipAsks).toHaveLength(1)
    expect(together.sends.map(imageOf)).toEqual(['clip-frame', 'clip-frame'])
    const inTurn = makeHarness(clipHolds)
    await inTurn.dispatcher.deliver(makeEntry())
    await inTurn.dispatcher.deliver(second)
    expect(inTurn.clipAsks).toHaveLength(1)
    expect(inTurn.sends.map(imageOf)).toEqual(['clip-frame', 'clip-frame'])
  })

  it('an empty answer of the clip is a miss with its own name', async () => {
    const h = makeHarness(async () => null)
    await h.dispatcher.deliver(makeEntry())
    expect(firstImage(h)).toBeUndefined()
    expect(decisions(h)[0]?.meta).toMatchObject({ source: 'none', clip: 'clip-no-frame' })
  })

  it('a node with no clip source says so instead of staying silent', async () => {
    const h = makeHarness(null)
    await h.dispatcher.deliver(makeEntry())
    expect(decisions(h)[0]?.meta).toMatchObject({ source: 'none', clip: 'no-clip-source' })
    expect(h.clock.elapsed()).toBe(OLD_BOUND_MS)
  })

  it('a rule that is not immediate, and a record that is no camera event, ask the clip nothing', async () => {
    const trackEnd = makeHarness(clipHolds)
    await trackEnd.dispatcher.deliver(makeEntry({ delivery: 'track-end' }))
    expect(trackEnd.clipAsks).toHaveLength(0)
    const sensor = makeHarness(clipHolds)
    await sensor.dispatcher.deliver(makeEntry({}, { recordKind: 'device-event' }))
    expect(sensor.clipAsks).toHaveLength(0)
    const noPicture = makeHarness(clipHolds)
    await noPicture.dispatcher.deliver(makeEntry({ media: 'none' }))
    expect(noPicture.clipAsks).toHaveLength(0)
  })
})
