/**
 * A notification's linked devices (planning#1336): the controls reference rides every app
 * delivery unless the rule says `devices: false`, independent of the live view.
 *
 * Disarm: treat an absent `mediaDevices` as off -> the default-on case fails; ignore
 * `mediaDevices === false` -> the opt-out case ships a reference.
 */
import { describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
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
  controlsGrant: true,
}

type ControlsVersionPort = NonNullable<
  ConstructorParameters<typeof NcDispatcher>[0]['controlsVersion']
>

async function deliver(
  row: NcOutboxEntry,
  target: NcTargetRef = app,
  logs: LogLine[] = [],
  controlsVersion?: ControlsVersionPort,
) {
  const sends: NcSendInput[] = []
  const index = new NcDeliveryIndex(() => T0)
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => [target],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Gate',
    deliveryIndex: index,
    now: () => T0,
    sleep: async () => undefined,
    ...(controlsVersion === undefined ? {} : { controlsVersion }),
  })
  await dispatcher.deliver(row)
  const attachments = sends[0]?.notification.attachments ?? []
  return { attachments, index }
}

const withPayload = (over: Partial<NcOutboxEntry['payload']>): NcOutboxEntry => ({
  ...entry,
  payload: { ...entry.payload, ...over },
})

describe('controls reference at send', () => {
  it('is attached by default, without media.live, and registers the delivery for its owner', async () => {
    const logs: LogLine[] = []
    const { attachments, index } = await deliver(entry, app, logs)
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}` },
    ])
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-alice')).toMatchObject({
      ok: true,
      record: { cameraDeviceId: 101 },
    })
    expect(index.lookup(index.refOf(entry.id) ?? '', 'u-bob')).toMatchObject({
      ok: false,
      reason: 'not-owner',
    })
    const line = logs.find((l) => l.message === 'notification carries a controls reference')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 } })
  })

  it('carries the controls version as #<v>, read for the camera and the OWNER', async () => {
    const asked: [number, string][] = []
    const { attachments, index } = await deliver(entry, app, [], async (camera, owner) => {
      asked.push([camera, owner])
      return 'abcdefghijk'
    })
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}#abcdefghijk` },
    ])
    expect(asked).toEqual([[101, 'u-alice']])
  })

  it('a version that cannot be read still sends the reference, without #, and says so on the camera', async () => {
    const logs: LogLine[] = []
    const { attachments, index } = await deliver(entry, app, logs, async () => {
      throw new Error('cap down')
    })
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}` },
    ])
    const line = logs.find((l) => l.message.includes('controls version unreadable'))
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 } })
  })

  it('a recipient the read refuses (null) sends the reference without a version', async () => {
    const { attachments, index } = await deliver(entry, app, [], async () => null)
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}` },
    ])
  })

  it('devices: false attaches no controls reference', async () => {
    const { attachments } = await deliver(withPayload({ mediaDevices: false }))
    expect(attachments).toEqual([])
  })

  it('rides next to the live reference, each independent', async () => {
    const { attachments } = await deliver(withPayload({ mediaLive: true }))
    expect(attachments.map((a) => a.mediaType)).toEqual(['live-grant', 'controls-grant'])
    const off = await deliver(withPayload({ mediaLive: true, mediaDevices: false }))
    expect(off.attachments.map((a) => a.mediaType)).toEqual(['live-grant'])
  })

  it('a group with live off and a missing member records no liveOmitted and no live-view log', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Famiglia',
      kind: 'group',
      enabled: true,
      memberIds: ['phone-a', 'ghost'],
    }
    const logs: LogLine[] = []
    const sends: NcSendInput[] = []
    const dispatcher = new NcDispatcher({
      logger: makeRecordingLogger(logs),
      listTargets: async () => [group, { ...app, id: 'phone-a' }],
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Gate',
      deliveryIndex: new NcDeliveryIndex(() => T0),
      now: () => T0,
      sleep: async () => undefined,
    })
    const result = await dispatcher.deliver(entry)
    expect(result).not.toHaveProperty('liveOmitted')
    expect(logs.some((l) => l.message === 'notification goes without its live view')).toBe(false)
    expect(sends[0]?.notification.memberAttachments?.['phone-a']?.[0]?.mediaType).toBe(
      'controls-grant',
    )
  })

  it('a group with live ON and a missing member still names the omission', async () => {
    const group: NcTargetRef = {
      id: 'tgt-1',
      addonId: 'core-notifier',
      name: 'Famiglia',
      kind: 'group',
      enabled: true,
      memberIds: ['ghost'],
    }
    const logs: LogLine[] = []
    const dispatcher = new NcDispatcher({
      logger: makeRecordingLogger(logs),
      listTargets: async () => [group],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Gate',
      deliveryIndex: new NcDeliveryIndex(() => T0),
      now: () => T0,
      sleep: async () => undefined,
    })
    const result = await dispatcher.deliver(withPayload({ mediaLive: true }))
    expect(result).toMatchObject({ liveOmitted: 'member-missing' })
    expect(logs.some((l) => l.message === 'notification goes without its live view')).toBe(true)
  })

  it.each([
    ['kind without controls-grant', { ...app, controlsGrant: undefined }],
    ['no owner', { ...app, ownerUserId: undefined }],
  ] as const)('goes without it for a target with %s', async (_name, target) => {
    const { attachments } = await deliver(entry, target)
    expect(attachments).toEqual([])
  })
})
