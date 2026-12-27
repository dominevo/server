/**
 * An occupancy change sent to a target with `debugTools` (planning#1627): the review set and the
 * debug still hold the watched zone and the boxes counted, the facts are told in words, and a model
 * is shown the clean frame whatever the recipient gets.
 */
import { createHash } from 'node:crypto'
import { type NotificationContent, NcRuleSchema } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcConfirmGateInput } from '../confirm-gate.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import { type NcImageRenderRequest, NcNotificationImageStage } from '../notification-image.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import type { ReviewSetRow } from '../review-set.js'
import type { NcRuleAiInput } from '../rule-ai-analyst.js'
import { frozenOccupancy } from '../build-entries.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const T0 = 1_792_593_648_000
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

const frame = sharp({
  create: { width: 640, height: 360, channels: 3, background: { r: 90, g: 90, b: 90 } },
})
  .jpeg()
  .toBuffer()

const row = (payload: Partial<NcOutboxPayload> = {}): NcOutboxEntry => ({
  id: 'row-1',
  ruleId: 'rule-1',
  targetId: 'tgt-1',
  recordKind: 'device-event',
  recordId: 'occ-1',
  deviceId: 7,
  status: 'pending',
  attempts: 0,
  createdAt: T0,
  updatedAt: T0,
  nextAttemptAt: T0,
  payload: {
    ruleName: 'Cars',
    delivery: 'device-event',
    priority: 3,
    media: 'best',
    mediaImage: 'clean',
    targetSettings: { debugTools: true },
    ai: { shape: 'occupancy', claimedCount: 2 },
    confirm: {},
    subject: {
      deviceId: 7,
      className: 'vehicle',
      zones: [],
      timestamp: T0,
      // An arrival whose members are all parked: the picture is a photograph, no track owns it.
      trackId: 'nc-still:occupancy:1',
      occupancy: {
        zone: 'Posto auto',
        className: 'vehicle',
        count: 2,
        capacity: 2,
        occupied: true,
        previousCount: 1,
        debug: {
          zoneId: 'z1',
          op: 'became-occupied',
          confirmSeconds: 15,
          members: [
            { trackId: 't1' },
            {
              trackId: 'stationary:a',
              className: 'vehicle',
              bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
            },
          ],
          changed: [
            {
              trackId: 'stationary:a',
              className: 'vehicle',
              bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
            },
          ],
        },
      },
    },
    ...payload,
  },
})

const zone = (id: string) => ({
  id,
  name: id,
  polygon: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ],
})

interface SentOptions {
  readonly noMedia?: boolean
  /** The store refuses a set with a frame. */
  readonly framesFail?: boolean
  /** The instant of the stored frame; the change is at T0. */
  readonly frameAt?: number
  readonly tracksFail?: boolean
  /** What the store already holds for this change. */
  readonly held?: Partial<ReviewSetRow>
}

async function sent(
  target: NcTargetRef,
  entry = row(),
  members: readonly NcTargetRef[] = [],
  options: SentOptions = {},
) {
  const lines: LogLine[] = []
  const base64 = (await frame).toString('base64')
  const sends: NcSendInput[] = []
  const sets: ReviewSetRow[] = []
  const contents: string[] = []
  const zonesAsked: Array<readonly string[]> = []
  const shown: Uint8Array[] = []
  const box = { x: 0.6, y: 0.6, w: 0.2, h: 0.2 }
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(lines),
    texts: shippedNcTextCatalog('it'),
    listTargets: async () => [target, ...members],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () =>
      options.noMedia === true
        ? []
        : [makeTestMediaFile({ kind: 'keyFrame', base64, timestamp: options.frameAt ?? T0 })],
    getDeviceName: async () => 'Cortile',
    // Named by its bytes: the same id is the same picture.
    indexArtifact: async (bytes) => ({
      artifactId: createHash('sha256').update(bytes).digest('hex'),
    }),
    getZones: async () => [zone('z1'), zone('z2')],
    getZonePolygons: async (_id, ids) => {
      zonesAsked.push(ids)
      return []
    },
    getTracksAt: async () => {
      if (options.tracksFail === true) throw new Error('store down')
      return [
        { trackId: 't1', className: 'vehicle', confidence: 0.64, modelId: 'detector-m', bbox: box },
        { trackId: 'far', className: 'vehicle', confidence: 0.9, bbox: box },
      ]
    },
    deliveryIndex: new NcDeliveryIndex(() => T0),
    reviewSets: {
      ensure: async (set, bytes) => {
        if (options.framesFail === true && bytes !== null) throw new Error('disk full')
        sets.push(set)
        return { row: { ...set, ...options.held }, created: options.held === undefined }
      },
    },
    contents: {
      ensureContent: async (set, bytes) => {
        contents.push(bytes.toString('utf8'))
        return { ...set, ready: true }
      },
    },
    ruleAi: async (input: NcRuleAiInput) => {
      shown.push(...input.frames.map((f) => f.bytes))
      return {
        text: 'Sì',
        latencyMs: 1,
        images: 1,
        agreed: true,
        observedCount: 2,
        explanation: 'due auto',
        question: 'Due auto?',
        model: 'vision-x',
      }
    },
    confirmGate: async (input: NcConfirmGateInput) => {
      if (input.image !== null) shown.push(input.image.bytes)
      return { decision: 'confirmed', reason: 'ok', latencyMs: 1, at: T0 }
    },
    releaseCooldown: () => undefined,
    now: () => T0,
    sleep: async () => undefined,
  })
  await dispatcher.deliver(entry)
  const drawn: NotificationContent | undefined =
    contents[0] === undefined ? undefined : JSON.parse(contents[0])
  return { body: sends[0]?.notification.body ?? '', sends, sets, drawn, zonesAsked, shown, lines }
}

const withoutFlag = (): NcOutboxEntry => row({ targetSettings: undefined })

describe('an occupancy change to the app', () => {
  it('is reviewed on the watched zone and the boxes counted, the changed one named', async () => {
    const [set] = (await sent(app)).sets
    expect(set?.zones.map((z) => z.id)).toEqual(['z1'])
    expect(set?.boxes.map((b) => [b.trackId, b.score])).toEqual([
      ['stationary:a', null],
      ['t1', 0.64],
    ])
    expect(set?.subjectBoxId).toBe('b1')
  })

  it('opens with the facts of the count under the drawing, and its text does not say them', async () => {
    const { drawn, body } = await sent(app)
    const words = JSON.stringify(drawn)
    for (const said of ['Attesa di conferma', '1 → 2', 'detector-m', 'Due auto?', 'vision-x'])
      expect(words).toContain(said)
    expect(body).not.toContain('Attesa di conferma')
  })

  it('keeps them when the author put the summary among other words, and draws no more than that', async () => {
    const template = { body: 'Attenzione: {{occupancySummary}}' }
    const { drawn, body } = await sent(app, row({ template }))
    expect(body).toMatch(/^Attenzione: 2 veicoli/)
    const words = JSON.stringify(drawn)
    expect(words).toContain('Attesa di conferma')
    expect(words).not.toContain('2 su 2')
    expect((await sent(app, row({ template, targetSettings: undefined }))).drawn).toBeUndefined()
  })

  it('has none of it without the flag', async () => {
    const { drawn, sets } = await sent(app, withoutFlag())
    expect(drawn).toBeDefined()
    expect(JSON.stringify(drawn)).not.toContain('Attesa di conferma')
    expect(sets).toEqual([])
  })
})

describe('the question about the count (planning#1650)', () => {
  type Occupancy = NonNullable<NcOutboxPayload['subject']['occupancy']>
  const changed = (occupancy: Partial<Occupancy>, subject: object = {}): NcOutboxEntry => {
    const entry = row()
    const { occupancy: own } = entry.payload.subject
    if (own === undefined) throw new Error('no occupancy')
    return row({
      subject: { ...entry.payload.subject, ...subject, occupancy: { ...own, ...occupancy } },
    })
  }
  const left = { trackId: 'gone', className: 'vehicle', bbox: { x: 0.3, y: 0.3, w: 0.1, h: 0.1 } }

  it('goes with the number, the class, the zone and the boxes counted', async () => {
    const { sets, sends } = await sent(app)
    expect(sets.map((s) => s.count)).toEqual([
      {
        counted: 2,
        className: 'vehicle',
        zoneId: 'z1',
        zoneName: 'Posto auto',
        boxIds: ['b1', 'b2'],
        answers: [],
      },
    ])
    expect(sends[0]?.notification.review).toMatch(/^review\/dlv_/)
    expect(sends[0]?.notification).not.toHaveProperty('reviewCount')
  })

  const departed = (count: number): NcOutboxEntry =>
    changed(
      {
        count,
        previousCount: count + 1,
        occupied: false,
        debug: {
          zoneId: 'z1',
          confirmSeconds: 15,
          members: count === 0 ? [] : [{ trackId: 't1' }],
          changed: [left],
        },
      },
      { observedAt: T0 - 15_000 },
    )

  it.each([
    [0, []],
    [1, undefined],
  ])('of a departure that leaves %i goes without the frame of before it, and the notification keeps its picture', async (count, boxIds) => {
    const frameAt = T0 - 16_000
    const { sets, sends, lines } = await sent(app, departed(count), [], { frameAt })
    expect(sets).toEqual([
      expect.objectContaining({ noFrame: 'before-the-count', boxes: [], width: null }),
    ])
    expect(sets[0]?.count?.counted).toBe(count)
    expect(sets[0]?.count?.boxIds).toEqual(boxIds)
    expect(sends[0]?.notification.reviewCount).toMatch(/^review\/dlv_/)
    expect(sends[0]?.notification).not.toHaveProperty('review')
    expect(
      lines.find((l) => l.message === 'count asked about without a frame')?.extras,
    ).toMatchObject({ tags: { deviceId: 7 }, meta: { reason: 'before-the-count' } })
    const { subject } = departed(count).payload
    const plain = await sent(app, row({ subject, targetSettings: undefined }), [], { frameAt })
    expect(sends[0]?.notification.attachments).toEqual(plain.sends[0]?.notification.attachments)
    expect(sends[0]?.notification.attachments?.length).toBeGreaterThan(0)
  })

  it('of a departure keeps a frame taken once it was over, with the box of the one that left', async () => {
    const { sets } = await sent(app, departed(0))
    expect(sets[0]?.count).toMatchObject({ counted: 0, boxIds: [] })
    expect(sets[0]?.boxes.map((b) => b.trackId)).toEqual(['gone'])
  })

  it('of an arrival goes with a frame from when it was seen, and without one from before', async () => {
    const arrived = changed({}, { observedAt: T0 - 15_000 })
    const at = async (frameAt: number) =>
      (await sent(app, arrived, [], { frameAt })).sets[0]?.noFrame
    expect(await at(T0 - 15_000)).toBeUndefined()
    expect(await at(T0 - 20_000)).toBe('before-the-count')
  })

  it('does not say which boxes were counted when the objects could not be read', async () => {
    const { sets } = await sent(app, row(), [], { tracksFail: true })
    expect(sets[0]?.count?.counted).toBe(2)
    expect(sets[0]?.count).not.toHaveProperty('boxIds')
  })

  it('names the bar by the set that is kept: a frame another notification brought, or no box', async () => {
    const box = {
      localId: 'b1',
      trackId: 't1',
      className: 'vehicle',
      label: null,
      score: null,
      bbox: { x: 0, y: 0, w: 1, h: 1 },
      answered: null,
    }
    const fields = async (options: SentOptions) => {
      const n = (await sent(app, row(), [], options)).sends[0]?.notification
      return [n?.review !== undefined, n?.reviewCount !== undefined]
    }
    expect(await fields({ noMedia: true, held: { noFrame: undefined, boxes: [box] } })).toEqual([
      true,
      false,
    ])
    expect(await fields({ held: { boxes: [] } })).toEqual([false, true])
    // No box and no count: nothing to ask, so no bar is named.
    expect(await fields({ held: { boxes: [], count: undefined } })).toEqual([false, false])
  })

  it('goes without a frame when there is none, with the reason on the set and in the log', async () => {
    const { sets, sends, lines } = await sent(app, row(), [], { noMedia: true })
    expect(sets).toEqual([
      expect.objectContaining({
        noFrame: 'no-source-frame',
        width: null,
        boxes: [],
        count: expect.objectContaining({ counted: 2, zoneName: 'Posto auto' }),
      }),
    ])
    expect(sends[0]?.notification.reviewCount).toBeDefined()
    expect(sends[0]?.notification).not.toHaveProperty('review')
    expect(
      lines.find((l) => l.message === 'count asked about without a frame')?.extras,
    ).toMatchObject({ tags: { deviceId: 7 }, meta: { reason: 'no-source-frame' } })
  })

  it('goes for a change that has neither a track nor a photograph', async () => {
    const { sets } = await sent(app, changed({}, { trackId: undefined }), [], { noMedia: true })
    expect(sets[0]?.count?.counted).toBe(2)
  })

  it('goes alone when the frame could not be stored', async () => {
    const { sets } = await sent(app, row(), [], { framesFail: true })
    expect(sets.map((s) => s.noFrame)).toEqual(['frame-not-stored'])
  })

  it('adds nothing without the flag, and the picture is the same with it', async () => {
    const plain = await sent(app, withoutFlag(), [], { noMedia: true })
    expect(plain.sets).toEqual([])
    expect(plain.sends[0]?.notification).not.toHaveProperty('review')
    expect(plain.sends[0]?.notification).not.toHaveProperty('reviewCount')
    const picture = async (entry: NcOutboxEntry) =>
      (await sent(app, entry)).sends[0]?.notification.attachments
    expect(await picture(row())).toEqual(await picture(withoutFlag()))
    expect(await picture(row())).toEqual([expect.objectContaining({ mediaType: 'image' })])
  })
})

describe('an occupancy change to a notifier that is not the app', () => {
  it('ships the still over the watched zone alone, and the facts under its text', async () => {
    const { sends, body, zonesAsked } = await sent(other)
    expect(sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['scene-boxes.jpg'])
    expect(zonesAsked).toEqual([['z1']])
    expect(body).toContain('\n\nDati di debug\nZona: Posto auto\nConteggio: 1 → 2')
    expect(body).toContain('Cambiato: veicolo\n')
  })

  it('has neither without the flag', async () => {
    const { sends, body } = await sent(other, withoutFlag())
    expect(sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['clean.jpg'])
    expect(body).not.toContain('debug')
  })
})

describe('an occupancy change to a group of the app and another notifier', () => {
  it('keeps the facts out of the text the app shows, and hands them for whoever draws nothing', async () => {
    const phone = { ...app, id: 'phone' }
    const chat = { ...other, id: 'chat' }
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'groups',
      name: 'home',
      kind: 'group',
      enabled: true,
      memberIds: [phone.id, chat.id],
    }
    const { sends, body, drawn } = await sent(group, row(), [phone, chat])
    expect(body).not.toBe('')
    expect(body).not.toContain('Dati di debug')
    expect(sends[0]?.notification.undrawnBody).toContain(
      `${body}\n\nDati di debug\nZona: Posto auto`,
    )
    expect(JSON.stringify(drawn)).toContain('Attesa di conferma')
  })

  it('hands nothing besides without the flag', async () => {
    const phone = { ...app, id: 'phone' }
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'groups',
      name: 'home',
      kind: 'group',
      enabled: true,
      memberIds: [phone.id, 'chat'],
    }
    const { sends } = await sent(group, withoutFlag(), [phone, { ...other, id: 'chat' }])
    expect(sends[0]?.notification).not.toHaveProperty('undrawnBody')
  })
})

describe('what a model is shown', () => {
  it.each([
    ['the app', app],
    ['a notifier that gets the still in place of the picture', other],
  ])('is the clean frame, for %s', async (_name, target) => {
    const { shown } = await sent(target)
    expect(shown).toHaveLength(2)
    for (const bytes of shown) {
      const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
      // A drawn box or caption is far from the plain grey of the frame.
      expect(data.every((value) => Math.abs(value - 90) < 6)).toBe(true)
    }
  })
})

describe('the debug still', () => {
  it('draws the boxes counted and the changed one as its subject, not every object', async () => {
    const asked: NcImageRenderRequest[] = []
    const stage = new NcNotificationImageStage({
      logger: makeSilentLogger(),
      now: () => T0,
      getTracksAt: async () => [
        { trackId: 't1', className: 'vehicle', bbox: { x: 0.6, y: 0.6, w: 0.2, h: 0.2 } },
        { trackId: 'far', className: 'vehicle', bbox: { x: 0, y: 0, w: 0.1, h: 0.1 } },
      ],
      render: async (request) => {
        asked.push(request)
        return { bytes: request.bytes, name: 'scene-boxes.jpg', rendered: 'scene-boxes' }
      },
    })
    await stage.notificationImage({
      entry: row({ mediaImage: 'scene-boxes' }),
      source: {
        bytes: new Uint8Array(await frame),
        kind: 'keyFrame',
        timestamp: T0,
        annotated: false,
      },
      camera: 7,
      withSubject: true,
    })
    expect(asked[0]?.subject).toMatchObject({ x: 0.1, className: 'vehicle' })
    expect(asked[0]?.others.map(({ x }) => x)).toEqual([0.6])
  })
})

describe('what a row keeps for the debug tools', () => {
  const rule = NcRuleSchema.parse({
    id: 'r1',
    name: 'Cars',
    enabled: true,
    delivery: 'device-event',
    conditions: { occupancy: { zoneId: 'z1', op: '<=', count: 2 } },
    targets: [{ targetId: 'tgt-1' }],
    createdBy: 'admin',
    createdAt: T0,
    updatedAt: T0,
  })
  const edge = {
    zoneId: 'z1',
    count: 2,
    previousCount: 3,
    occupied: false,
    threshold: 3,
    witness: { confirmSeconds: 15, members: [{ trackId: 't1' }] },
  }

  it('is there only for a target that has them on', () => {
    expect(frozenOccupancy(rule, edge, true).debug).toEqual({
      ...edge.witness,
      zoneId: 'z1',
      op: '<=',
    })
    expect(frozenOccupancy(rule, edge, false)).not.toHaveProperty('debug')
  })
})
