/**
 * A notification's linked devices (planning#1336): the controls reference rides every app
 * delivery unless the rule says `devices: false`, independent of the live view.
 *
 * Disarm: treat an absent `mediaDevices` as off -> the default-on case fails; ignore
 * `mediaDevices === false` -> the opt-out case ships a reference.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcDeliveryIndex } from '../delivery-index.js'
import {
  NC_CONTROLS_PRESENCE_TIMEOUT_MS,
  NcDispatcher,
  type NcSendInput,
  type NcTargetRef,
} from '../dispatcher.js'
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

type DeliverPorts = {
  readonly controlsVersion?: NonNullable<
    ConstructorParameters<typeof NcDispatcher>[0]['controlsVersion']
  >
  readonly hasLinkedControls?: NonNullable<
    ConstructorParameters<typeof NcDispatcher>[0]['hasLinkedControls']
  >
}

async function deliver(
  row: NcOutboxEntry,
  target: NcTargetRef = app,
  logs: LogLine[] = [],
  controlsVersion?: ControlsVersionPort,
  hasLinkedControls?: (deviceId: number) => Promise<boolean>,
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
    ...(hasLinkedControls === undefined ? {} : { hasLinkedControls }),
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
  afterEach(() => vi.useRealTimers())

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
    const { attachments, index } = await deliver(entry, app, [], {
      controlsVersion: async (camera, owner) => {
        asked.push([camera, owner])
        return 'abcdefghijk'
      },
    })
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}#abcdefghijk` },
    ])
    expect(asked).toEqual([[101, 'u-alice']])
  })

  it('a version that cannot be read still sends the reference, without #, and says so on the camera', async () => {
    const logs: LogLine[] = []
    const { attachments, index } = await deliver(entry, app, logs, {
      controlsVersion: async () => {
        throw new Error('cap down')
      },
    })
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}` },
    ])
    const line = logs.find((l) => l.message.includes('controls version unreadable'))
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 } })
  })

  it('a recipient the read refuses (null) sends the reference without a version', async () => {
    const { attachments, index } = await deliver(entry, app, [], { controlsVersion: async () => null })
    expect(attachments).toEqual([
      { mediaType: 'controls-grant', url: `controls/${index.refOf(entry.id)}` },
    ])
  })

  // planning#1442: a reference with nothing behind it reserves an empty block on the phone.
  it('a system event (device 0) carries no controls reference, and says why with its tag', async () => {
    const logs: LogLine[] = []
    const asked: number[] = []
    const { attachments } = await deliver({ ...entry, deviceId: 0 }, app, logs, {
      hasLinkedControls: async (id) => {
        asked.push(id)
        return true
      },
    })
    expect(attachments).toEqual([])
    expect(asked).toEqual([])
    const line = logs.find((l) => l.message === 'notification goes without its controls reference')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 0 }, meta: { reason: 'no-device' } })
  })

  it('a device with no linked controls carries no reference; one with controls carries it', async () => {
    const logs: LogLine[] = []
    const none = await deliver(entry, app, logs, { hasLinkedControls: async () => false })
    expect(none.attachments).toEqual([])
    expect(
      logs.find((l) => l.message === 'notification goes without its controls reference')?.extras,
    ).toMatchObject({ tags: { deviceId: 101 }, meta: { reason: 'no-linked-controls' } })
    const some = await deliver(entry, app, [], { hasLinkedControls: async (id) => id === 101 })
    expect(some.attachments.map((a) => a.mediaType)).toEqual(['controls-grant'])
  })

  it('a presence read that fails is unknown, not "none": the reference still rides', async () => {
    const { attachments } = await deliver(entry, app, [], {
      hasLinkedControls: async () => {
        throw new Error('hub busy')
      },
    })
    expect(attachments.map((a) => a.mediaType)).toEqual(['controls-grant'])
  })

  it('a device with no linked controls reads no version; one with controls carries both', async () => {
    const asked: number[] = []
    const none = await deliver(entry, app, [], {
      hasLinkedControls: async () => false,
      controlsVersion: async (camera) => {
        asked.push(camera)
        return 'v1'
      },
    })
    expect(none.attachments).toEqual([])
    expect(asked).toEqual([])
    const some = await deliver(entry, app, [], {
      hasLinkedControls: async () => true,
      controlsVersion: async () => 'v1',
    })
    expect(some.attachments.map((a) => a.url)).toEqual([
      `controls/${some.index.refOf(entry.id)}#v1`,
    ])
  })

  it('a presence read that never answers does not hold the delivery: the reference rides, named at warn', async () => {
    vi.useFakeTimers()
    const logs: LogLine[] = []
    const pending = deliver(entry, app, logs, {
      hasLinkedControls: () => new Promise<boolean>(() => undefined),
    })
    await vi.advanceTimersByTimeAsync(NC_CONTROLS_PRESENCE_TIMEOUT_MS + 1)
    const { attachments } = await pending
    expect(attachments.map((a) => a.mediaType)).toEqual(['controls-grant'])
    const line = logs.find((l) => l.message === 'controls presence unreadable — the reference rides')
    expect(line?.level).toBe('warn')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 }, meta: { reason: 'timeout' } })
  })

  it('a presence read that throws is named at warn with its tag', async () => {
    const logs: LogLine[] = []
    await deliver(entry, app, logs, {
      hasLinkedControls: async () => {
        throw new Error('hub busy')
      },
    })
    const line = logs.find((l) => l.message === 'controls presence unreadable — the reference rides')
    expect(line?.level).toBe('warn')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 }, meta: { reason: 'read-failed' } })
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
