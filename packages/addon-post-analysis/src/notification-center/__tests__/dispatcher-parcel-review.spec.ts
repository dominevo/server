/**
 * A parcel sent to a target with `debugTools` (planning#1650): a delivered one is reviewed on its
 * own box, on the frame nearest the delivery; one whose box is not known on that frame, and a
 * pick-up, go out as they did, and say why there is no bar.
 */
import type { MediaFile } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import type { NcTrackAtInstant } from '../notification-image.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import type { ReviewSetRow } from '../review-set.js'
import type { NcSubjectTrailPoint } from '../trigger-zone-still.js'

const T0 = 1_792_593_648_000
const GREY = [128, 128, 128] as const
const GREEN = [20, 200, 20] as const
const BLUE = [20, 20, 200] as const
type Rgb = readonly [number, number, number]
const PARCEL = { x: 0.1, y: 0.1, w: 0.15, h: 0.17 }

const app: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'personal',
  name: 'phone',
  kind: 'dominevo-app',
  enabled: true,
  ownerUserId: 'u-ann',
  liveGrant: true,
}
const other: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'notifiers',
  name: 'chat',
  kind: 'chat',
  enabled: true,
}

async function jpeg([r, g, b]: Rgb): Promise<string> {
  const bytes = await sharp({
    create: { width: 640, height: 360, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 95 })
    .toBuffer()
  return bytes.toString('base64')
}

const file = async (kind: MediaFile['kind'], rgb: Rgb, timestamp: number): Promise<MediaFile> =>
  makeTestMediaFile({ kind, base64: await jpeg(rgb), sizeBytes: 1, timestamp })

function entry(
  subject: Partial<NcOutboxPayload['subject']> = {},
  payload: Partial<NcOutboxPayload> = {},
): NcOutboxEntry {
  return {
    id: 'row-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'entry-uuid',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    payload: {
      ruleName: 'Parcels',
      delivery: 'package-event',
      priority: 3,
      media: 'best',
      mediaImage: 'clean',
      targetSettings: { debugTools: true },
      ...payload,
      subject: {
        deviceId: 101,
        trackId: 'entry-uuid',
        eventId: 'ev-1',
        className: 'package',
        packagePhase: 'delivered',
        bbox: PARCEL,
        // What a producer that knows no score writes: not a measurement.
        confidence: 1,
        zones: [],
        timestamp: T0,
        ...subject,
      },
    },
  }
}

interface World {
  readonly target?: NcTargetRef
  readonly frames?: readonly MediaFile[]
  readonly tracks?: readonly NcTrackAtInstant[]
  readonly ring?: Rgb | 'slow' | 'refused'
  readonly tracksFail?: boolean
  /** The ring has nothing before this long after the start. */
  readonly ringReadyAfterMs?: number
  /** A second row of the same parcel, to a plain notifier, on the same dispatcher. */
  readonly next?: { readonly row: NcOutboxEntry; readonly afterMs: number }
  readonly trail?: readonly NcSubjectTrailPoint[]
}

async function ship(row: NcOutboxEntry, world: World = {}) {
  const lines: LogLine[] = []
  const sends: NcSendInput[] = []
  const sets: Array<{ readonly row: ReviewSetRow; readonly bytes: Buffer | null }> = []
  const asked: number[] = []
  const frames = world.frames ?? [await file('keyFrame', GREEN, T0 + 400)]
  let clock = T0
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(lines),
    listTargets: async () => [world.target ?? app, { ...other, id: 'tgt-2' }],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async (owner) => (owner === 'track' ? frames : []),
    getSubjectTrail: async () => world.trail ?? [],
    getTracksAt: async () => {
      if (world.tracksFail === true) throw new Error('trail store down')
      return world.tracks ?? []
    },
    getZones: async () => [],
    getDeviceName: async () => 'Porch',
    getPastStill: async (_deviceId, atMs) => {
      asked.push(atMs)
      if (world.ring === 'refused') throw new Error('ring closed')
      if (world.ring === 'slow') return new Promise(() => undefined)
      return world.ring === undefined || clock - T0 < (world.ringReadyAfterMs ?? 0)
        ? null
        : { base64: await jpeg(world.ring), contentType: 'image/jpeg' }
    },
    deliveryIndex: new NcDeliveryIndex(() => T0),
    // An app is sent a reference to its picture, never the bytes.
    ...(world.target === undefined ? { indexArtifact: async () => ({ artifactId: 'art-1' }) } : {}),
    reviewSets: {
      ensure: async (set, bytes) => {
        sets.push({ row: set, bytes })
        return { row: set, created: true }
      },
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
  })
  await dispatcher.deliver(row)
  if (world.next !== undefined) {
    clock = T0 + world.next.afterMs
    await dispatcher.deliver(world.next.row)
  }
  const why = lines.filter((l) => l.message === 'review set not frozen')
  const notes = lines.filter((l) => l.message === 'review set built with gaps')
  const ringMiss = lines.filter((l) => l.message.startsWith('parcel ring frame not available'))
  return { sends, sets, asked, why, notes, ringMiss, notification: sends[0]?.notification }
}

async function pixel(bytes: Uint8Array, x: number, y: number): Promise<readonly number[]> {
  const { data, info } = await sharp(Buffer.from(bytes)).raw().toBuffer({ resolveWithObject: true })
  const i = (y * info.width + x) * info.channels
  return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]
}
const near = (px: readonly number[], rgb: Rgb): boolean =>
  px.every((v, i) => Math.abs(v - (rgb[i] ?? 0)) <= 40)

describe('a delivered parcel to the app', () => {
  it('is reviewed on its own box, though no track is there, and without a made-up score', async () => {
    const { sets, notification } = await ship(entry())
    expect(sets).toHaveLength(1)
    const row = sets[0]?.row
    expect(row?.at).toBe(T0 + 400)
    expect(row?.subjectBoxId).toBe('b1')
    expect(row?.boxes).toMatchObject([
      { trackId: 'entry-uuid', className: 'package', score: null, bbox: PARCEL, answered: null },
    ])
    expect(notification?.review).toMatch(/^review\/dlv_/)
  })

  it('keeps how it was seen, on which node, and what the model check said', async () => {
    const packageDebug: NcOutboxPayload['subject']['packageDebug'] = {
      seen: { by: 'detector', at: T0, score: 0.71, nodeId: 'node-b' },
      check: { package: true, confidence: 0.9, reason: 'a carton' },
    }
    const { sets } = await ship(entry({ packageDebug }))
    expect(sets[0]?.row.boxes[0]).toMatchObject({ score: 0.71, judged: packageDebug })
  })

  it('uses the box its track had on that very frame, and keeps the other objects', async () => {
    const own = { x: 0.3, y: 0.3, w: 0.1, h: 0.1 }
    const person = { x: 0.6, y: 0.2, w: 0.1, h: 0.5 }
    const { sets } = await ship(entry(), {
      tracks: [
        { trackId: 'p', className: 'person', confidence: 0.8, bbox: person },
        { trackId: 'entry-uuid', className: 'package', confidence: 0.6, bbox: own },
      ],
    })
    expect(sets[0]?.row.boxes.map((b) => [b.trackId, b.bbox, b.score])).toEqual([
      ['entry-uuid', own, 0.6],
      ['p', person, 0.8],
    ])
  })

  it('is one box when the detector has another track on the same parcel', async () => {
    const same = { ...PARCEL, x: PARCEL.x + 0.02 }
    const { sets } = await ship(entry(), {
      tracks: [
        { trackId: 'live-package', className: 'package', confidence: 0.6, bbox: same },
        { trackId: 'far-package', className: 'package', bbox: { ...PARCEL, x: 0.7 } },
      ],
    })
    expect(sets[0]?.row.boxes.map((b) => b.trackId)).toEqual(['entry-uuid', 'far-package'])
  })

  it('says the other boxes could not be read, and keeps its own', async () => {
    const { sets, notes } = await ship(entry(), { tracksFail: true })
    expect(sets[0]?.row.boxes.map((b) => b.trackId)).toEqual(['entry-uuid'])
    expect(notes[0]?.extras).toMatchObject({ meta: { notes: ['tracks-unreadable'] } })
  })

  it('keeps the still it was judged on when a model check dated the row 15 s later', async () => {
    const judged = T0 - 15_000
    const crop = { mediaImage: 'crop' } as const
    for (const payload of [{}, crop]) {
      const { sets, asked, notification } = await ship(entry({ packageSeenAt: judged }, payload), {
        frames: [
          await file('sceneFrame', GREY, judged + 40_000),
          await file('keyFrame', GREEN, judged),
        ],
        ring: BLUE,
      })
      expect(asked).toEqual([])
      expect(sets[0]?.row.at).toBe(judged)
      expect(sets[0]?.row.boxes[0]?.bbox).toEqual(PARCEL)
      expect(notification?.review).toMatch(/^review\/dlv_/)
    }
  })

  it.each([
    ['slow', 'ring-timeout'],
    ['refused', 'ring-refused'],
  ] as const)('goes without a bar when the ring is %s, with its picture', async (ring, reason) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const frames = [await file('keyFrame', GREY, T0 - 300_000)]
      const shipped = ship(entry(), { frames, ring })
      let done = false
      void shipped.finally(() => {
        done = true
      })
      while (!done) {
        await vi.advanceTimersByTimeAsync(1_000)
        await new Promise((resolve) => setImmediate(resolve))
      }
      const { asked, sets, why, ringMiss, notification } = await shipped
      expect(asked).toEqual([T0])
      expect(ringMiss[0]?.extras).toMatchObject({ meta: { reason } })
      expect(sets).toEqual([])
      expect(why[0]?.extras).toMatchObject({ meta: { reason: 'parcel-frame-too-far' } })
      expect(notification?.attachments).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes the frame of the delivery from the ring when the stored one is too far, whatever the picture', async () => {
    const { sets, asked } = await ship(entry(), {
      frames: [await file('keyFrame', GREY, T0 - 300_000)],
      ring: GREEN,
    })
    expect(asked).toEqual([T0])
    expect(sets[0]?.row.at).toBe(T0)
    expect(near(await pixel(sets[0]?.bytes ?? Buffer.alloc(0), 320, 270), GREEN)).toBe(true)
  })

  it('takes a clean frame over a nearer one with boxes burnt in', async () => {
    const { sets, why } = await ship(entry(), {
      frames: [await file('lastFrame', BLUE, T0), await file('keyFrame', GREEN, T0 + 900)],
    })
    expect(why).toEqual([])
    expect(sets[0]?.row.at).toBe(T0 + 900)
  })

  it('goes without a bar when no frame is near the delivery, and says how far it was', async () => {
    const { sets, why, notification } = await ship(entry(), {
      frames: [await file('keyFrame', GREY, T0 - 300_000)],
    })
    expect(sets).toEqual([])
    expect(why[0]?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: { reason: 'parcel-frame-too-far', offsetMs: -300_000 },
    })
    expect(notification?.attachments).toHaveLength(1)
    expect(notification).not.toHaveProperty('review')
  })

  it('does not spend the ring time of another rule on the same parcel', async () => {
    const crop: NcOutboxEntry = {
      ...entry({}, { targetSettings: undefined, mediaImage: 'crop' }),
      id: 'row-2',
      ruleId: 'rule-2',
      targetId: 'tgt-2',
    }
    const { sends, asked } = await ship(entry(), {
      frames: [await file('keyFrame', GREY, T0 - 300_000)],
      ring: GREEN,
      ringReadyAfterMs: 4_000,
      next: { row: crop, afterMs: 5_000 },
    })
    expect(asked).toEqual([T0, T0])
    expect(sends[1]?.notification.attachments?.map((a) => a.name)).toEqual(['crop.jpg'])
  })

  it('goes without a bar when the row has no box', async () => {
    const { sets, why, sends } = await ship(entry({ bbox: undefined }))
    expect(sets).toEqual([])
    expect(why[0]?.extras).toMatchObject({ meta: { reason: 'parcel-box-unknown' } })
    expect(sends).toHaveLength(1)
  })

  it('asks the ring nothing for a clean picture without the flag', async () => {
    const { asked, sets, why } = await ship(entry({}, { targetSettings: undefined }), {
      frames: [await file('keyFrame', GREY, T0 - 300_000)],
      ring: GREEN,
    })
    expect(asked).toEqual([])
    expect(sets).toEqual([])
    expect(why).toEqual([])
  })
})

describe('a picked-up parcel to the app', () => {
  it('has no bar: its picture is of who took it and the parcel is gone, right or wrong', async () => {
    const { sets, why, notification } = await ship(
      entry({ packagePhase: 'picked-up', trackId: 'person-1' }),
      { tracks: [{ trackId: 'person-1', className: 'person', bbox: PARCEL }] },
    )
    expect(sets).toEqual([])
    expect(why[0]?.extras).toMatchObject({ meta: { reason: 'parcel-picked-up' } })
    expect(notification?.attachments).toHaveLength(1)
    expect(notification).not.toHaveProperty('review')
  })
})

describe('a parcel to a notifier that is not the app', () => {
  it('gets the debug still with the parcel box drawn, and no review set', async () => {
    const { sends, sets } = await ship(entry(), { target: other })
    expect(sets).toEqual([])
    const [still] = sends[0]?.notification.attachments ?? []
    expect(still?.name).toBe('scene-boxes.jpg')
    // On the left edge of the parcel's box, and on a spot it never touches.
    const bytes = still?.bytes ?? new Uint8Array()
    expect(near(await pixel(bytes, 64, 66), GREEN)).toBe(false)
    expect(near(await pixel(bytes, 320, 270), GREEN)).toBe(true)
  })

  it('keeps the rule picture it would have without the flag', async () => {
    const twoPictures: NcTargetRef = {
      ...other,
      attachmentRoom: { max: 10, mediaTypes: ['image', 'gif', 'video'] },
    }
    const world = {
      target: twoPictures,
      frames: [await file('keyFrame', GREY, T0 - 300_000)],
      ring: GREEN,
    }
    const { sends } = await ship(entry(), world)
    const [own, still] = sends[0]?.notification.attachments ?? []
    expect(own?.name).toBe('clean.jpg')
    expect(near(await pixel(own?.bytes ?? new Uint8Array(), 320, 270), GREY)).toBe(true)
    expect(near(await pixel(still?.bytes ?? new Uint8Array(), 320, 270), GREEN)).toBe(true)
  })

  it('gets a debug still for a pick-up too', async () => {
    const { sends } = await ship(entry({ packagePhase: 'picked-up', trackId: 'person-1' }), {
      target: other,
      trail: [{ timestamp: T0 + 400, bbox: PARCEL }],
      tracks: [{ trackId: 'person-1', className: 'person', bbox: PARCEL }],
    })
    expect(sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['scene-boxes.jpg'])
  })
})
