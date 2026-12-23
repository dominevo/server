/**
 * planning#1499 at the dispatcher: a send to an app target on a `debugTools` row freezes the review
 * set (the clean frame, the boxes at its instant, the zones) AFTER the confirm gate, and the
 * delivery index names it. A suppressed row, an unflagged row and a send the review cannot be
 * built for freeze nothing, and the push still goes (named, never silent).
 *
 * Disarm: freeze before the confirm gate -> the suppressed case writes a set; drop the flag test
 * -> the unflagged case writes one.
 */
import type { MediaFile } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import type { NcTrackAtInstant } from '../notification-image.js'
import type { NcOutboxConfirmVerdict, NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import type { ReviewSetRow } from '../review-set.js'

const T0 = 1_792_593_648_000

async function jpeg(): Promise<string> {
  const buf = await sharp({
    create: { width: 640, height: 360, channels: 3, background: { r: 90, g: 90, b: 90 } },
  })
    .jpeg()
    .toBuffer()
  return buf.toString('base64')
}

const app: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'personal',
  name: 'phone',
  kind: 'dominevo-app',
  enabled: true,
  ownerUserId: 'u-alice',
  liveGrant: true,
}

const TRACKS: readonly NcTrackAtInstant[] = [
  {
    trackId: 'trk-1',
    className: 'person',
    confidence: 0.9,
    bbox: { x: 0.3, y: 0.3, w: 0.2, h: 0.4 },
  },
  { trackId: 'trk-9', className: 'animal', label: 'dog', bbox: { x: 0.7, y: 0.1, w: 0.2, h: 0.2 } },
]

function entry(payload: Partial<NcOutboxPayload> = {}): NcOutboxEntry {
  return {
    id: 'rule-1:ev-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    payload: {
      ruleName: 'Person at gate',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      targetSettings: { debugTools: true },
      subject: {
        deviceId: 101,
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

interface Harness {
  readonly dispatcher: NcDispatcher
  readonly sends: NcSendInput[]
  readonly index: NcDeliveryIndex
  readonly ensured: Array<{ row: ReviewSetRow; bytes: number }>
  readonly logs: LogLine[]
}

const SUPPRESSED: NcOutboxConfirmVerdict = {
  decision: 'suppressed',
  reason: 'nobody',
  count: 0,
  latencyMs: 1,
  at: T0,
}

async function harness(
  opts: {
    kind?: MediaFile['kind']
    verdict?: NcOutboxConfirmVerdict
    failEnsure?: boolean
    failTracks?: boolean
  } = {},
): Promise<Harness> {
  const sends: NcSendInput[] = []
  const ensured: Array<{ row: ReviewSetRow; bytes: number }> = []
  const logs: LogLine[] = []
  const index = new NcDeliveryIndex(() => T0)
  const file = makeTestMediaFile({
    kind: opts.kind ?? 'keyFrame',
    base64: await jpeg(),
    timestamp: T0,
  })
  const verdict = opts.verdict
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => [app],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [file],
    getDeviceName: async () => 'Gate',
    deliveryIndex: index,
    getTracksAt: async () => {
      if (opts.failTracks === true) throw new Error('trail store down')
      return TRACKS
    },
    getZones: async () => [
      {
        id: 'z1',
        name: 'Drive',
        polygon: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
      },
    ],
    reviewSets: {
      ensure: async (row, bytes) => {
        if (opts.failEnsure === true) throw new Error('disk full')
        ensured.push({ row, bytes: bytes.byteLength })
        return { row, created: true }
      },
    },
    ...(verdict === undefined ? {} : { confirmGate: async () => verdict }),
    releaseCooldown: () => undefined,
    now: () => T0,
    sleep: async () => undefined,
  })
  return { dispatcher, sends, index, ensured, logs }
}

describe('the review set at send (planning#1499)', () => {
  it('freezes the clean frame, the boxes at its instant and the zones, and the index names it', async () => {
    const h = await harness()
    const e = entry()
    await h.dispatcher.deliver(e)
    expect(h.ensured).toHaveLength(1)
    const { row, bytes } = h.ensured[0] ?? { row: undefined, bytes: 0 }
    expect(bytes).toBeGreaterThan(100)
    expect(row).toMatchObject({
      recordId: 'ev-1',
      deviceId: 101,
      subjectTrackId: 'trk-1',
      at: T0,
      width: 640,
      height: 360,
    })
    expect(row?.boxes.map((b) => b.trackId)).toEqual(['trk-1', 'trk-9'])
    expect(row?.zones.map((z) => z.name)).toEqual(['Drive'])
    const ref = h.index.refOf(e.id) ?? ''
    expect(h.index.lookup(ref, 'u-alice')).toMatchObject({
      ok: true,
      record: { reviewSetId: row?.id },
    })
  })

  it('a row the confirm gate suppressed writes nothing', async () => {
    const h = await harness({ verdict: SUPPRESSED })
    await h.dispatcher.deliver(entry({ confirm: {} }))
    expect(h.sends).toHaveLength(0)
    expect(h.ensured).toEqual([])
  })

  it('a row without the flag writes nothing', async () => {
    const h = await harness()
    await h.dispatcher.deliver(entry({ targetSettings: undefined }))
    expect(h.sends).toHaveLength(1)
    expect(h.ensured).toEqual([])
  })

  it('an annotated source is not a clean frame: no set, named, and the push still goes', async () => {
    const h = await harness({ kind: 'firstFrame' })
    await h.dispatcher.deliver(entry())
    expect(h.sends).toHaveLength(1)
    expect(h.ensured).toEqual([])
    const line = h.logs.find((l) => l.message === 'review set not frozen')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: { reason: 'source-not-clean' },
    })
  })

  it('a failed write sends without a review set and says why', async () => {
    const h = await harness({ failEnsure: true })
    const e = entry()
    await h.dispatcher.deliver(e)
    expect(h.sends).toHaveLength(1)
    const ref = h.index.refOf(e.id) ?? ''
    expect(h.index.lookup(ref, 'u-alice')).toMatchObject({ ok: true })
    expect(h.index.lookup(ref, 'u-alice')).not.toHaveProperty('record.reviewSetId')
    const line = h.logs.find((l) => l.message === 'review set not frozen')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: { reason: 'write-failed' },
    })
  })

  it('an unreadable track list freezes frame and zones with no boxes, and names the read', async () => {
    const h = await harness({ failTracks: true })
    await h.dispatcher.deliver(entry())
    expect(h.ensured[0]?.row.boxes).toEqual([])
    const line = h.logs.find((l) => l.message === 'review set built with gaps')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 } })
  })
})
