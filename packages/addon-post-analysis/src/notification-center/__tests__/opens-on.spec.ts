/**
 * planning#1715: what the opened notification shows first. The choice is frozen on the row for one
 * destination, and it is sent only when the notification has what it names: `live` a camera, `clip`
 * a clip or a GIF, `debug` the review of a destination with the debug tools. Else nothing is sent,
 * and the notification opens on its first attachment.
 */
import {
  DeviceType,
  type NcRuleTarget,
  type NcTargetOverrides,
  type NotificationOpensOn,
} from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import { targetDelivery, targetsInSchedule } from '../target-settings.js'
import { NcTextCatalog } from '../text-catalog.js'
import { footageCoverage } from '../timelapse/footage-coverage.js'
import { buildTimelapseOutboxInputs } from '../timelapse/timelapse-delivery.js'

const T0 = 1_792_593_648_000
const CAMERA = 101
const SENSOR = 202
/** Declared a camera; its streams are not read yet. */
const UNPROBED = 303
const TARGET: NcRuleTarget = { targetId: 'phone' }

function frozen(rule: NotificationOpensOn | undefined, own?: NcTargetOverrides[string]) {
  return targetDelivery(
    {
      id: 'r',
      name: 'Gate',
      priority: 3,
      ...(rule === undefined ? {} : { opensOn: rule }),
      ...(own === undefined ? {} : { targetOverrides: { phone: own } }),
    },
    TARGET,
  ).settings
}

describe('the choice frozen for one destination', () => {
  it('is its own, else the one of the rule', () => {
    expect(frozen('live')).toEqual({ opensOn: 'live' })
    expect(frozen('live', { opensOn: 'clip' })).toEqual({ opensOn: 'clip' })
    expect(frozen('live', { attachment: 'gif' })).toEqual({ attachment: 'gif', opensOn: 'live' })
    expect(frozen(undefined)).toBeUndefined()
  })

  it('is nothing for a destination that opens as without a choice', () => {
    expect(frozen('live', { opensOn: null })).toBeUndefined()
  })

  it('is the debug tools only where they are on', () => {
    expect(frozen('debug')).toBeUndefined()
    expect(frozen(undefined, { opensOn: 'debug' })).toBeUndefined()
    expect(frozen('debug', { debugTools: true })).toEqual({ debugTools: true, opensOn: 'debug' })
  })
})

it('says which destination asked for the debug tools without having them', () => {
  const logs: LogLine[] = []
  const rule = {
    id: 'r',
    name: 'Gate',
    priority: 3,
    opensOn: 'debug' as const,
    targetOverrides: { b: { debugTools: true }, c: { opensOn: 'live' as const } },
  }
  const targets = [{ targetId: 'a' }, { targetId: 'b' }, { targetId: 'c' }]
  expect(targetsInSchedule(makeRecordingLogger(logs), rule, targets, T0, CAMERA)).toEqual(targets)
  expect(logs).toHaveLength(1)
  expect(logs[0]).toMatchObject({
    message: 'notification target does not open on what was chosen',
    extras: {
      tags: { deviceId: CAMERA },
      meta: { ruleId: 'r', targetId: 'a', opensOnDropped: 'debug', reason: 'debug-tools-off' },
    },
  })
})

it('a timelapse freezes it for each destination too', () => {
  const window = { startMs: T0 - 3_600_000, endMs: T0 }
  const rows = buildTimelapseOutboxInputs({
    texts: new NcTextCatalog(),
    ruleId: 'r',
    ruleName: 'Night',
    deviceId: 1,
    deviceName: 'Garage',
    window,
    targets: [{ targetId: 'a' }, { targetId: 'b' }],
    priority: 2,
    opensOn: 'clip',
    targetOverrides: { b: { opensOn: null } },
    coverage: footageCoverage([window], window.startMs, window.endMs),
    exportId: 'e',
    denseRanges: 1,
    logger: makeRecordingLogger([]),
    generatedAt: T0,
  })
  expect(rows.map((row) => row.payload.targetSettings)).toEqual([{ opensOn: 'clip' }, undefined])
})

const app: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'personal',
  name: 'phone',
  kind: 'dominevo-app',
  enabled: true,
  ownerUserId: 'u-alice',
  liveGrant: true,
}
const chat: NcTargetRef = { ...app, id: 'tgt-1', kind: 'chat', liveGrant: false }
const group: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'core-notifier',
  name: 'Family',
  kind: 'notifier-group',
  enabled: true,
  memberIds: ['phone-a'],
}

function entry(payload: Partial<NcOutboxPayload>, row: Partial<NcOutboxEntry> = {}): NcOutboxEntry {
  return {
    id: 'rule-1:ev-1:tgt-1',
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
    payload: {
      ruleName: 'Person at gate',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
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
    ...row,
  }
}

const VIDEO = {
  mediaType: 'video',
  artifactId: 'art-v',
  mime: 'video/mp4',
  name: 'clip.mp4',
} as const
const GIF = { mediaType: 'gif', artifactId: 'art-g', mime: 'image/gif', name: 'clip.gif' } as const

/** Sends one row and answers the notification handed to the notifier, and the delivered line. */
async function sent(
  row: NcOutboxEntry,
  opts: { targets?: readonly NcTargetRef[]; reviewFails?: boolean } = {},
) {
  const sends: NcSendInput[] = []
  const logs: LogLine[] = []
  const jpeg = await sharp({
    create: { width: 640, height: 360, channels: 3, background: { r: 90, g: 90, b: 90 } },
  })
    .jpeg()
    .toBuffer()
  const file = makeTestMediaFile({
    kind: 'keyFrame',
    base64: jpeg.toString('base64'),
    timestamp: T0,
  })
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => opts.targets ?? [app],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [file],
    getDeviceName: async () => 'Gate',
    deviceIdentity: (deviceId) =>
      deviceId === CAMERA || deviceId === SENSOR || deviceId === UNPROBED
        ? {
            deviceId,
            type: deviceId === UNPROBED ? DeviceType.Camera : 'x',
            name: 'Gate',
            isCamera: deviceId === CAMERA,
          }
        : undefined,
    deliveryIndex: new NcDeliveryIndex(() => T0),
    indexArtifact: async () => ({ artifactId: 'art-0' }),
    getTracksAt: async () => [
      { trackId: 'trk-1', className: 'person', bbox: { x: 0.3, y: 0.3, w: 0.2, h: 0.4 } },
    ],
    reviewSets: {
      ensure: async (set) => {
        if (opts.reviewFails === true) throw new Error('disk full')
        return { row: set, created: true }
      },
    },
    now: () => T0,
    sleep: async () => undefined,
  })
  const outcome = await dispatcher.deliver(row)
  expect(outcome.ok).toBe(true)
  const line = logs.find((l) => l.message === 'notification delivered')
  return { notification: sends[0]?.notification, line: line?.extras, outcome }
}

describe('what is sent', () => {
  it('live, for a notification about a camera', async () => {
    const { notification } = await sent(entry({ targetSettings: { opensOn: 'live' } }))
    expect(notification?.opensOn).toBe('live')
  })

  it('live, for a camera whose streams are not read yet', async () => {
    const row = entry({ targetSettings: { opensOn: 'live' } }, { deviceId: UNPROBED })
    expect((await sent(row)).notification?.opensOn).toBe('live')
  })

  it.each([
    ['a sensor', { deviceId: SENSOR }],
    ['the system', { deviceId: 0 }],
    ['a device nobody describes', { deviceId: 999 }],
    ['several cameras, filed under the first', { recordKind: 'ai-summary' as const }],
  ])('not live for a notification about %s, and the line says so', async (_what, row) => {
    const { notification, line } = await sent(entry({ targetSettings: { opensOn: 'live' } }, row))
    expect(notification).not.toHaveProperty('opensOn')
    expect(line).toMatchObject({ meta: { opensOnDropped: 'live' } })
  })

  it.each([
    ['a clip', VIDEO],
    ['a GIF', GIF],
  ])('clip, for a notification with %s', async (_what, artifact) => {
    const row = entry({ media: 'none', artifacts: [artifact], targetSettings: { opensOn: 'clip' } })
    expect((await sent(row)).notification?.opensOn).toBe('clip')
  })

  it('not clip when it has a picture alone, or the destination asked for no clip', async () => {
    const still = await sent(entry({ targetSettings: { opensOn: 'clip' } }))
    expect(still.notification?.attachments?.length).toBeGreaterThan(0)
    expect(still.notification).not.toHaveProperty('opensOn')
    expect(still.line).toMatchObject({ meta: { opensOnDropped: 'clip' } })
    const narrowed = await sent(
      entry({
        media: 'none',
        artifacts: [VIDEO],
        targetSettings: { opensOn: 'clip', attachment: 'none' },
      }),
    )
    expect(narrowed.notification).not.toHaveProperty('opensOn')
  })

  it('debug, only with a review to open', async () => {
    const row = entry({ targetSettings: { opensOn: 'debug', debugTools: true } })
    const { notification } = await sent(row)
    expect(notification?.review).toBeDefined()
    expect(notification?.opensOn).toBe('debug')
    const failed = await sent(row, { reviewFails: true })
    expect(failed.notification).not.toHaveProperty('opensOn')
    expect(failed.line).toMatchObject({ meta: { opensOnDropped: 'debug' } })
  })

  it('nothing to a notifier with no opened view', async () => {
    const { notification } = await sent(entry({ targetSettings: { opensOn: 'live' } }), {
      targets: [chat],
    })
    expect(notification).toBeDefined()
    expect(notification).not.toHaveProperty('opensOn')
  })

  it('nothing when nobody chose, and no word about it', async () => {
    const { notification, line } = await sent(entry({}))
    expect(notification).not.toHaveProperty('opensOn')
    expect(line).toBeDefined()
    expect(line).not.toHaveProperty('meta.opensOnDropped')
  })

  it('to a group, which hands it to its phones: a clip is one that a phone was given', async () => {
    const targets = [group, { ...app, id: 'phone-a' }]
    const clip = entry({
      media: 'none',
      artifacts: [VIDEO],
      targetSettings: { opensOn: 'clip' },
    })
    expect((await sent(clip, { targets })).notification?.opensOn).toBe('clip')
    const none = await sent(entry({ targetSettings: { opensOn: 'clip' } }), { targets })
    expect(none.notification).not.toHaveProperty('opensOn')
  })

  it('to a group that opens on the live view: a phone that cannot get it is named', async () => {
    const targets = [
      { ...group, liveGrant: true },
      { ...app, id: 'phone-a', enabled: false },
    ]
    const live = await sent(entry({ targetSettings: { opensOn: 'live' } }), { targets })
    expect(live.outcome).toHaveProperty('liveOmitted', 'member-disabled')
    const plain = await sent(entry({}), { targets })
    expect(plain.outcome).not.toHaveProperty('liveOmitted')
  })
})
