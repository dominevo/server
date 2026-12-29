/**
 * A rule's live view (planning#1285 S3): the push carries the camera id and the delivery id,
 * never a signed grant, and the delivery index says whose view it is.
 *
 * Disarm: drop the owner registration in `liveGrantOf` -> the index does not know the owner and
 * the lookup is refused; drop the kind check -> the kind-not-supported case ships a reference.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282

const entry: NcOutboxEntry = {
  id: 'rule-1:trk-1:tgt-1',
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
    media: 'none',
    mediaLive: true,
    subject: {
      deviceId: 101,
      trackId: 'trk-1',
      eventId: 'ev-1',
      className: 'person',
      zones: [],
      timestamp: T0,
    },
  },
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

function phone(id: string, over: Partial<NcTargetRef> = {}): NcTargetRef {
  return {
    id,
    addonId: 'personal',
    name: id,
    kind: 'dominevo-app',
    enabled: true,
    liveGrant: true,
    ...over,
  }
}

async function deliver(opts: {
  targets?: readonly NcTargetRef[]
  row?: NcOutboxEntry
  logs?: LogLine[]
  /** What the directory says of the device; a camera unless a case says otherwise. */
  isCamera?: boolean
}) {
  const sends: NcSendInput[] = []
  const index = new NcDeliveryIndex(() => T0)
  const dispatcher = new NcDispatcher({
    logger: opts.logs === undefined ? makeSilentLogger() : makeRecordingLogger(opts.logs),
    listTargets: async () => opts.targets ?? [app],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Gate',
    deviceIdentity: (deviceId) => ({
      deviceId,
      type: opts.isCamera === false ? DeviceType.Sensor : DeviceType.Camera,
      name: 'Gate',
      isCamera: opts.isCamera !== false,
    }),
    deliveryIndex: index,
    now: () => T0,
    sleep: async () => undefined,
  })
  const result = await dispatcher.deliver(opts.row ?? entry)
  return { sends, result, index }
}

describe('live view reference at send', () => {
  it('ships one live-grant attachment that is only the camera and delivery ids', async () => {
    const { sends, index } = await deliver({})
    const live =
      sends[0]?.notification.attachments?.filter((a) => a.mediaType === 'live-grant') ?? []
    expect(live).toEqual([{ mediaType: 'live-grant', url: `live/${index.refOf(entry.id)}` }])
    expect(JSON.stringify(sends[0]?.notification)).not.toContain('sig=')
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-alice')).toMatchObject({
      ok: true,
      record: { cameraDeviceId: 101 },
    })
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-bob')).toMatchObject({
      ok: false,
      reason: 'not-owner',
    })
  })

  it.each([
    ['kind-not-supported', { ...app, liveGrant: undefined }],
    ['no-owner', { ...app, ownerUserId: undefined }],
  ] as const)('goes without it and records %s', async (reason, target) => {
    const { sends, result } = await deliver({ targets: [target] })
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
    expect(result).toMatchObject({ ok: true, liveOmitted: reason })
  })

  it('logs the reference, tagged with the device (D391)', async () => {
    const logs: LogLine[] = []
    await deliver({ logs })
    const line = logs.find((l) => l.message === 'notification carries a live view reference')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 } })
  })

  it('a rule that did not ask carries no reference', async () => {
    const row: NcOutboxEntry = { ...entry, payload: { ...entry.payload, mediaLive: undefined } }
    const { sends, result } = await deliver({ row })
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
    expect(result).not.toHaveProperty('liveOmitted')
  })
})

/** The rule sends no live link of its own, but the notification is to open on the live view. */
const opensLive: NcOutboxEntry = {
  ...entry,
  payload: { ...entry.payload, mediaLive: undefined, targetSettings: { opensOn: 'live' } },
}

describe('a notification that opens on the live view brings it along (planning#1715)', () => {
  const live = { mediaType: 'live-grant' }

  it('carries the reference without the live link of the rule', async () => {
    const { sends, index } = await deliver({ row: opensLive })
    expect(sends[0]?.notification.attachments).toEqual([
      { ...live, url: `live/${index.refOf(entry.id)}` },
    ])
    expect(sends[0]?.notification.opensOn).toBe('live')
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-alice').ok).toBe(true)
  })

  it('reaches the phones of a group', async () => {
    const group: NcTargetRef = {
      ...app,
      kind: 'group',
      ownerUserId: undefined,
      memberIds: ['phone-a'],
    }
    const { sends } = await deliver({
      row: opensLive,
      targets: [group, phone('phone-a', { ownerUserId: 'u-alice' })],
    })
    expect(sends[0]?.notification.memberAttachments?.['phone-a']).toEqual([
      expect.objectContaining(live),
    ])
  })

  it('is no omission for a target that cannot show one', async () => {
    const { sends, result } = await deliver({
      row: opensLive,
      targets: [{ ...app, liveGrant: undefined }],
    })
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
    expect(result).not.toHaveProperty('liveOmitted')
  })

  it.each([
    ['a device that is no camera', { row: opensLive, isCamera: false }],
    ['a summary of several cameras', { row: { ...opensLive, recordKind: 'ai-summary' as const } }],
  ])('brings none for %s', async (_what, options) => {
    const { sends } = await deliver(options)
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
  })
})

describe('live view through a group', () => {
  const group: NcTargetRef = {
    id: 'tgt-1',
    addonId: 'core-notifier',
    name: 'Famiglia',
    kind: 'group',
    enabled: true,
    liveGrant: true,
    memberIds: ['phone-a', 'phone-b', 'phone-orphan'],
  }
  const members = [
    phone('phone-a', { ownerUserId: 'u-alice' }),
    phone('phone-b', { ownerUserId: 'u-bob' }),
    phone('phone-orphan'),
  ]

  it('each member that can show it gets the reference, and each owner may open it', async () => {
    const { sends, index } = await deliver({ targets: [group, ...members] })
    const perMember = sends[0]?.notification.memberAttachments ?? {}
    expect(Object.keys(perMember).sort()).toEqual(['phone-a', 'phone-b'])
    expect(perMember['phone-a']?.[0]?.url).toBe(`live/${index.refOf(entry.id)}`)
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-alice').ok).toBe(true)
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-bob').ok).toBe(true)
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-carol').ok).toBe(false)
  })
})

const STILL_ID = `art_${'S'.repeat(22)}`

describe('media through a group (planning#1285)', () => {
  const group: NcTargetRef = {
    id: 'tgt-1',
    addonId: 'core-notifier',
    name: 'Famiglia',
    kind: 'group',
    enabled: true,
    memberIds: ['phone-a', 'phone-b', 'chat'],
  }
  const members = [
    phone('phone-a', { ownerUserId: 'u-alice' }),
    phone('phone-b', { ownerUserId: 'u-bob' }),
    { id: 'chat', addonId: 'zentik', name: 'chat', kind: 'zentik', enabled: true },
  ] satisfies NcTargetRef[]
  const row: NcOutboxEntry = {
    ...entry,
    payload: { ...entry.payload, media: 'best', mediaLive: undefined },
  }

  async function run() {
    const sends: NcSendInput[] = []
    const index = new NcDeliveryIndex(() => T0)
    const dispatcher = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () => [group, ...members],
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [
        {
          mediaId: 1,
          kind: 'keyFrame',
          base64: Buffer.from([1, 2, 3]).toString('base64'),
          mime: 'image/jpeg',
          sizeBytes: 3,
          timestamp: T0,
        },
      ],
      getDeviceName: async () => 'Gate',
      indexArtifact: async () => ({ artifactId: STILL_ID }),
      deliveryIndex: index,
      now: () => T0,
      sleep: async () => undefined,
    })
    await dispatcher.deliver(row)
    return { sends, index }
  }

  it('each app member names the media by artifact id and only its own owner opens it', async () => {
    const { sends, index } = await run()
    const sent = sends[0]?.notification
    const own = sent?.memberAttachments ?? {}
    expect(Object.keys(own).sort()).toEqual(['phone-a', 'phone-b'])
    for (const id of ['phone-a', 'phone-b']) {
      expect(own[id]?.map((a) => a.artifactId)).toEqual([STILL_ID])
      expect(own[id]?.map((a) => a.url)).toEqual([undefined])
    }
    // The member that is not an app keeps the group's own attachments, which name the same body.
    expect(sent?.attachments?.map((a) => a.artifactId)).toEqual([STILL_ID])
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-alice').ok).toBe(true)
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-bob').ok).toBe(true)
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-carol')).toMatchObject({
      ok: false,
      reason: 'not-owner',
    })
  })
})
