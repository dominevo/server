/**
 * planning#1499 at the dispatcher: a send to an app target on a `debugTools` row freezes the review
 * set (the clean frame, the boxes at its instant, the zones) AFTER the confirm gate, and the
 * delivery index names it. A suppressed row, an unflagged row and a send the review cannot be
 * built for freeze nothing, and the push still goes (named, never silent).
 *
 * Disarm: freeze before the confirm gate -> the suppressed case writes a set; drop the flag test
 * -> the unflagged case writes one.
 */
import { type MediaFile, NcRuleSchema } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import {
  NcDispatcher,
  type NcDispatcherDeps,
  type NcSendInput,
  type NcTargetRef,
} from '../dispatcher.js'
import { type MintButtonsHost, mintButtons } from '../mint-buttons.js'
import type { NcTrackAtInstant } from '../notification-image.js'
import type { NcOutboxConfirmVerdict, NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import type { ReviewSetRow } from '../review-set.js'
import type { NcSubjectTrailPoint } from '../trigger-zone-still.js'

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

const WALK: readonly NcSubjectTrailPoint[] = [
  { timestamp: T0 - 2000, bbox: { x: 0, y: 0.2, w: 0.2, h: 0.4 } },
  { timestamp: T0 - 500, bbox: { x: 0.1, y: 0.2, w: 0.2, h: 0.4 } },
  // After the frame: never part of what the picture shows.
  { timestamp: T0 + 1000, bbox: { x: 0.8, y: 0.2, w: 0.2, h: 0.4 } },
]
const AT_FRAME: NcSubjectTrailPoint = { timestamp: T0, bbox: { x: 0.3, y: 0.3, w: 0.2, h: 0.4 } }

type TrailName = 'walk' | 'arrives' | 'appears'
/** `arrives` and `appears` put the subject in the SAME box on the frame; only `arrives` has a path. */
const TRAILS: Readonly<Record<TrailName, readonly NcSubjectTrailPoint[]>> = {
  walk: WALK,
  arrives: [...WALK.slice(0, 2), AT_FRAME, ...WALK.slice(2)],
  appears: [AT_FRAME],
}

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
  readonly polygonAsks: Array<readonly string[]>
  /** What the artifact shelf was handed, by the id it answered. */
  readonly shelved: Map<string, Uint8Array>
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
    trail?: TrailName | 'fails'
    targets?: readonly NcTargetRef[]
    /** Counts every button grant the dispatcher mints. */
    mints?: { count: number }
    /** The real minting, in place of the counted fake. */
    buildActions?: NcDispatcherDeps['buildActions']
  } = {},
): Promise<Harness> {
  const sends: NcSendInput[] = []
  const ensured: Array<{ row: ReviewSetRow; bytes: number }> = []
  const logs: LogLine[] = []
  const polygonAsks: Array<readonly string[]> = []
  const shelved = new Map<string, Uint8Array>()
  const index = new NcDeliveryIndex(() => T0)
  const file = makeTestMediaFile({
    kind: opts.kind ?? 'keyFrame',
    base64: await jpeg(),
    timestamp: T0,
  })
  const verdict = opts.verdict
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => opts.targets ?? [app],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [file],
    getDeviceName: async () => 'Gate',
    getZonePolygons: async (_deviceId, zoneIds) => {
      polygonAsks.push(zoneIds)
      return []
    },
    deliveryIndex: index,
    ...(opts.mints === undefined
      ? {}
      : {
          buildActions: async () => {
            opts.mints!.count += 1
            return [
              { id: 'mute', label: 'Mute', url: `https://hub.test/a/code-${opts.mints!.count}` },
            ]
          },
        }),
    ...(opts.buildActions === undefined ? {} : { buildActions: opts.buildActions }),
    indexArtifact: async (bytes) => {
      const artifactId = `art-${shelved.size}`
      shelved.set(artifactId, bytes)
      return { artifactId }
    },
    getTracksAt: async () => {
      if (opts.failTracks === true) throw new Error('trail store down')
      return TRACKS
    },
    ...(opts.trail === undefined
      ? {}
      : {
          getSubjectTrail: async () => {
            if (opts.trail === 'fails') throw new Error('trail store down')
            return TRAILS[opts.trail ?? 'walk']
          },
        }),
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
        ensured.push({ row, bytes: bytes?.byteLength ?? 0 })
        return { row, created: true }
      },
    },
    ...(verdict === undefined ? {} : { confirmGate: async () => verdict }),
    releaseCooldown: () => undefined,
    now: () => T0,
    sleep: async () => undefined,
  })
  return { dispatcher, sends, index, ensured, logs, polygonAsks, shelved }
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

  it('the app notification names the review exchange of its delivery, and only when a set exists', async () => {
    const h = await harness()
    const e = entry()
    await h.dispatcher.deliver(e)
    expect(h.sends[0]?.notification.review).toBe(`review/${h.index.refOf(e.id)}`)
    const unflagged = await harness()
    await unflagged.dispatcher.deliver(entry({ targetSettings: undefined }))
    expect(unflagged.sends[0]?.notification.review).toBeUndefined()
    const failed = await harness({ failEnsure: true })
    await failed.dispatcher.deliver(entry())
    expect(failed.sends[0]?.notification.review).toBeUndefined()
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

  it('freezes the path of the subject up to the frame, ending at its box', async () => {
    const h = await harness({ trail: 'walk' })
    await h.dispatcher.deliver(entry())
    const path = h.ensured[0]?.row.path ?? []
    expect(path[0]).toEqual([0.1, 0.4])
    expect(path.at(-1)).toEqual([0.4, 0.5])
    expect(path.every(([x]) => x <= 0.4)).toBe(true)
  })

  it('a trail read that fails is logged and the set is still frozen, without a path', async () => {
    const h = await harness({ trail: 'fails' })
    await h.dispatcher.deliver(entry())
    expect(h.ensured).toHaveLength(1)
    expect(h.ensured[0]?.row).not.toHaveProperty('path')
    expect(h.logs.find((l) => l.message === 'review set trail read failed')?.extras).toMatchObject({
      tags: { deviceId: 101 },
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

const phone: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'notifiers',
  name: 'phone',
  kind: 'zentik',
  enabled: true,
}

describe('one still for a notifier that is not the app (planning#1499)', () => {
  const rule = { media: 'none', mediaGif: true, mediaClip: true } as const

  it('media none still ships the boxed still, with every zone drawn, and no gif or clip', async () => {
    const h = await harness({ targets: [phone] })
    await h.dispatcher.deliver(entry(rule))
    const shipped = h.sends[0]?.notification.attachments ?? []
    expect(shipped.map((a) => [a.mediaType, a.name])).toEqual([['image', 'scene-boxes.jpg']])
    expect(h.polygonAsks).toContainEqual(['z1'])
  })

  it('an unflagged row keeps what the rule asked for', async () => {
    const h = await harness({ targets: [phone] })
    await h.dispatcher.deliver(entry({ ...rule, targetSettings: undefined }))
    expect(h.sends[0]?.notification.attachments ?? []).toEqual([])
  })

  it('the target settings that narrow the picture do not beat the flag', async () => {
    const h = await harness({ targets: [phone] })
    await h.dispatcher.deliver(
      entry({ ...rule, targetSettings: { debugTools: true, attachment: 'none' } }),
    )
    expect(h.sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['scene-boxes.jpg'])
  })

  it.each([
    'clean',
    'crop',
  ] as const)('a rule saved %s ships the drawn still in place of its own picture, and only with the flag on', async (mediaImage) => {
    const h = await harness({ targets: [phone] })
    await h.dispatcher.deliver(entry({ mediaImage }))
    const names = (x: Harness) => x.sends[0]?.notification.attachments?.map((a) => a.name)
    expect(names(h)).toEqual(['scene-boxes.jpg'])
    expect(h.polygonAsks).toContainEqual(['z1'])

    const off = await harness({ targets: [phone], trail: 'walk' })
    await off.dispatcher.deliver(entry({ mediaImage, targetSettings: undefined }))
    expect(names(off)).toEqual([`${mediaImage}.jpg`])
    expect(off.polygonAsks).toEqual([])
  })

  it('a row queued before the upgrade still renders the picture it froze', async () => {
    const h = await harness({ targets: [phone] })
    await h.dispatcher.deliver(
      entry({
        mediaImage: 'scene-boxes',
        mediaShowTriggerZone: true,
        matchedZoneIds: ['z-old'],
        targetSettings: undefined,
      }),
    )
    expect(h.sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['scene-boxes.jpg'])
    expect(h.polygonAsks).toEqual([['z-old']])
  })

  it('a group keeps the rule media; a member that takes one picture gets the still in its place', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Family',
      kind: 'group',
      enabled: true,
      memberIds: ['m-app', 'm-zentik'],
    }
    const member = { ...app, id: 'm-app' }
    const other = { ...phone, id: 'm-zentik' }
    const h = await harness({ targets: [group, member, other] })
    await h.dispatcher.deliver(entry({ media: 'best', mediaImage: 'clean' }))
    const sent = h.sends[0]?.notification
    expect(sent?.attachments?.map((a) => a.name)).toEqual(['clean.jpg'])
    const forOther = sent?.memberAttachments?.['m-zentik'] ?? []
    expect(forOther.map((a) => a.name)).toEqual(['debug.jpg'])
    const forApp = sent?.memberAttachments?.['m-app']?.filter((a) => a.mediaType === 'image') ?? []
    expect(forApp).toHaveLength(1)
    const groupId = forOther[0]?.artifactId ?? ''
    const memberId = forApp[0]?.artifactId ?? ''
    // The rule asked for the clean frame, the flagged still draws boxes: two different pictures.
    expect(h.shelved.has(groupId) && h.shelved.has(memberId)).toBe(true)
    expect(memberId).not.toBe(groupId)
    expect(h.shelved.get(memberId)?.byteLength).not.toBe(h.shelved.get(groupId)?.byteLength)
    expect(h.ensured).toHaveLength(1)
  })

  it('a group with two app members registers the codes of the notification it SENT, and mints once (planning#1499)', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Family',
      kind: 'group',
      enabled: true,
      memberIds: ['m-app', 'm-app2', 'm-zentik'],
    }
    const member = { ...app, id: 'm-app' }
    const second = { ...app, id: 'm-app2', ownerUserId: 'u-bob' }
    const other = { ...phone, id: 'm-zentik' }
    const mints = { count: 0 }
    const h = await harness({ targets: [group, member, second, other], mints })
    const e = entry({ media: 'best', mediaImage: 'clean' })
    await h.dispatcher.deliver(e)
    const sent = h.sends[0]?.notification
    const sentCodes = (sent?.actions ?? []).map((a) => (a.url ?? '').split('/').pop())
    expect(sentCodes).toHaveLength(1)
    const ref = h.index.refOf(e.id) ?? ''
    for (const user of ['u-alice', 'u-bob']) {
      const found = h.index.lookup(ref, user)
      expect(found.ok).toBe(true)
      expect(found.ok ? found.record.actionCodes : undefined).toEqual(sentCodes)
    }
    expect(mints.count).toBe(1)
  })
})

const several: NcTargetRef = {
  ...phone,
  attachmentRoom: { max: 10, mediaTypes: ['image', 'gif', 'video'] },
}

function names(h: Harness): readonly (string | undefined)[] {
  return (h.sends[0]?.notification.attachments ?? []).map((a) => a.name)
}

interface Pixels {
  readonly width: number
  readonly height: number
  readonly grey: Buffer
}

/** The debug still a notifier that takes several pictures is sent, decoded. */
async function debugPixels(trail: TrailName | 'fails' | undefined): Promise<Pixels> {
  const h = await harness({ targets: [several], ...(trail === undefined ? {} : { trail }) })
  await h.dispatcher.deliver(entry({ mediaImage: 'clean' }))
  expect(names(h)).toEqual(['clean.jpg', 'debug.jpg'])
  const id = h.sends[0]?.notification.attachments?.[1]?.artifactId ?? ''
  const { data, info } = await sharp(h.shelved.get(id))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, grey: data }
}

/** Where two pictures differ by more than what JPEG adds, normalised to the frame. */
function changedPixels(a: Pixels, b: Pixels): ReadonlyArray<{ x: number; y: number }> {
  return [...a.grey].flatMap((v, i) =>
    Math.abs(v - (b.grey[i] ?? 0)) > 24
      ? [{ x: (i % a.width) / a.width, y: Math.floor(i / a.width) / a.height }]
      : [],
  )
}

describe('the debug still beside the rule picture, for a notifier that takes several', () => {
  it("ships the rule's own picture first and the debug still second, from the same frame", async () => {
    const h = await harness({ targets: [several] })
    await h.dispatcher.deliver(entry({ mediaImage: 'clean' }))
    expect(names(h)).toEqual(['clean.jpg', 'debug.jpg'])
    expect(h.polygonAsks).toEqual([['z1']])
    const [rule, debug] = h.sends[0]?.notification.attachments ?? []
    expect(h.shelved.get(rule?.artifactId ?? '')).not.toEqual(
      h.shelved.get(debug?.artifactId ?? ''),
    )
  })

  it('the still is the only picture of a rule that asks for none', async () => {
    const h = await harness({ targets: [several] })
    await h.dispatcher.deliver(entry({ media: 'none' }))
    expect(names(h)).toEqual(['debug.jpg'])
  })

  it("the target's own attachment choice narrows the rule's media, never the still", async () => {
    const h = await harness({ targets: [several] })
    await h.dispatcher.deliver(
      entry({ mediaImage: 'clean', targetSettings: { debugTools: true, attachment: 'none' } }),
    )
    expect(names(h)).toEqual(['debug.jpg'])
  })

  it('a still that cannot be drawn is left out with its reason, and the rule picture goes', async () => {
    const h = await harness({ targets: [several], kind: 'firstFrame' })
    await h.dispatcher.deliver(entry({ mediaImage: 'clean' }))
    expect(h.sends[0]?.notification.attachments).toHaveLength(1)
    expect(names(h)).not.toContain('debug.jpg')
    expect(
      h.logs.find((l) => l.message === 'notification goes without its debug still')?.extras,
    ).toMatchObject({ tags: { deviceId: 101 }, meta: { reason: 'annotated-source' } })
  })

  it('an unflagged row ships the rule picture alone', async () => {
    const h = await harness({ targets: [several] })
    await h.dispatcher.deliver(entry({ mediaImage: 'clean', targetSettings: undefined }))
    expect(names(h)).toEqual(['clean.jpg'])
  })

  it('draws the path of the subject up to the frame, on top of its box', async () => {
    const withPath = await debugPixels('arrives')
    const boxOnly = await debugPixels('appears')
    const changed = changedPixels(withPath, boxOnly)
    // The line from where the walk began to the box's centre, and nothing past it: the box, the
    // captions and the zone are the same in both pictures, so only the path can differ.
    expect(changed.length).toBeGreaterThan(100)
    expect(Math.min(...changed.map((p) => p.x))).toBeLessThan(0.12)
    expect(Math.max(...changed.map((p) => p.x))).toBeGreaterThan(0.38)
    expect(Math.max(...changed.map((p) => p.x))).toBeLessThan(0.45)
    expect(changed.every((p) => p.y > 0.35 && p.y < 0.55)).toBe(true)
  })

  it('a trail that cannot be read draws the same still as no trail', async () => {
    expect(await debugPixels('fails')).toEqual(await debugPixels(undefined))
  })

  it('in a group each member is served by its own kind, whatever the group declares', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Family',
      kind: 'group',
      enabled: true,
      memberIds: ['m-app', 'm-one', 'm-several'],
    }
    const h = await harness({
      targets: [
        group,
        { ...app, id: 'm-app' },
        { ...phone, id: 'm-one' },
        { ...several, id: 'm-several' },
      ],
    })
    await h.dispatcher.deliver(entry({ mediaImage: 'clean' }))
    const sent = h.sends[0]?.notification
    const of = (id: string): readonly (string | undefined)[] =>
      (sent?.memberAttachments?.[id] ?? []).map((a) => a.name)
    expect(of('m-one')).toEqual(['debug.jpg'])
    expect(of('m-several')).toEqual(['clean.jpg', 'debug.jpg'])
    expect(of('m-app')).not.toContain('debug.jpg')
    expect(sent?.review).toBe(`review/${h.index.refOf('rule-1:ev-1:tgt-1')}`)
  })

  it('the buttons are minted with their link for a notifier that is not the app', async () => {
    for (const target of [phone, several]) {
      const mints = { count: 0 }
      const h = await harness({ targets: [target], mints })
      await h.dispatcher.deliver(entry({ mediaImage: 'clean' }))
      expect(h.sends[0]?.notification.actions).toMatchObject([
        { id: 'mute', url: 'https://hub.test/a/code-1' },
      ])
      expect(mints.count).toBe(1)
    }
  })

  it("the rule's own actions and the snooze buttons reach an owned notifier that is not the app", async () => {
    const rule = NcRuleSchema.parse({
      id: 'rule-1',
      name: 'Person at gate',
      delivery: 'immediate',
      conditions: { classes: ['person'] },
      targets: [{ targetId: 'tgt-1' }],
      snoozeOptions: [10],
      actions: { buttons: [{ id: 'open', label: 'Open gate', actionId: 'act' }] },
      createdBy: 'admin',
      createdAt: 1,
      updatedAt: 1,
    })
    const host: MintButtonsHost = {
      rules: { get: () => rule },
      actionRunner: {},
      actionCatalog: { knownIds: () => new Set(['act']) },
      actionTokens: { put: () => undefined },
      deps: { dispatcher: {}, mintActionUrl: async ({ id }) => `https://hub.test/a/${id}` },
      logger: makeRecordingLogger([]),
      now: () => T0,
      alarmPanel: null,
      addonEventKinds: { get: () => undefined },
      actionStepsOf: () => undefined,
      texts: { text: () => 'x' },
      snoozeButtonLabel: (minutes) => `Silence ${minutes}m`,
    }
    for (const debugTools of [true, false]) {
      for (const target of [phone, several]) {
        const h = await harness({
          targets: [{ ...target, ownerUserId: 'u-alice' }],
          buildActions: (input) => mintButtons(host, input),
        })
        await h.dispatcher.deliver(
          entry({ mediaImage: 'clean', targetSettings: debugTools ? { debugTools } : undefined }),
        )
        const actions = h.sends[0]?.notification.actions ?? []
        expect(actions.map((a) => a.id)).toEqual(['open', 'snooze-10'])
        for (const a of actions) expect(a.url).toMatch(/^https:\/\/hub\.test\/a\/.+/)
      }
    }
  })
})
