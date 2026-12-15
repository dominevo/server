/**
 * A live view through a group (planning#1259): every member that can show one gets its OWN grant,
 * minted for that member's owner; the group carries none itself, and a member that cannot is named.
 *
 * Disarm: drop the `memberIds` branch of `liveGrantAttachment` and the group row ships no member
 * grant (the group kind has no owner); key the held grant by row only and the two members share one.
 */
import { describe, expect, it } from 'vitest'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcActionTokenRegistry, signActionToken } from '../action-token.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import { mintLiveViewGrant } from '../live-view-grant.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282
const SECRET = 'sec'

const entry: NcOutboxEntry = {
  id: 'rule-1:trk-1:grp-1',
  ruleId: 'rule-1',
  targetId: 'grp-1',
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

const group: NcTargetRef = {
  id: 'grp-1',
  addonId: 'core-notifier',
  name: 'Famiglia',
  kind: 'group',
  enabled: true,
  liveGrant: true,
  memberIds: ['phone-a', 'phone-b', 'phone-orphan', 'chat'],
}

const members: readonly NcTargetRef[] = [
  phone('phone-a', { ownerUserId: 'u-alice' }),
  phone('phone-b', { ownerUserId: 'u-bob' }),
  phone('phone-orphan'),
  { id: 'chat', addonId: 'telegram', name: 'chat', kind: 'telegram', enabled: true },
]

async function deliver(
  logs: LogLine[] = [],
  world: {
    readonly group?: NcTargetRef
    readonly catalog?: readonly NcTargetRef[]
    readonly failAfterFirstRead?: boolean
  } = {},
) {
  const askedGroup = world.group ?? group
  const catalog = world.catalog ?? [group, ...members]
  let reads = 0
  const sends: NcSendInput[] = []
  const registry = new NcActionTokenRegistry(() => T0)
  const dispatcher = new NcDispatcher({
    logger: makeRecordingLogger(logs),
    listTargets: async () => {
      reads += 1
      if (world.failAfterFirstRead === true && reads > 1) throw new Error('catalog down')
      return catalog
    },
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Gate',
    buildLiveGrant: (input) =>
      mintLiveViewGrant({
        registry,
        mintUrl: async ({ id, expMs }) =>
          `https://hub.example.com/addon/pa/nc-action/${id}?exp=${expMs}&sig=${signActionToken(SECRET, id, expMs)}`,
        deviceId: input.deviceId,
        userId: input.userId,
        notificationId: input.notificationId,
        targetId: input.targetId,
        now: () => T0,
      }),
    now: () => T0,
    sleep: async () => undefined,
  })
  const result = await dispatcher.deliver({ ...entry, targetId: askedGroup.id })
  return { sends, result, registry }
}

function omissionOf(logs: readonly LogLine[], targetId: string): LogLine | undefined {
  return logs.find(
    (l) =>
      l.message === 'notification goes without its live view' &&
      JSON.stringify(l.extras).includes(`"targetId":"${targetId}"`),
  )
}

function grantIdOf(url: string | undefined): string {
  return new URL(url ?? '').pathname.split('/').pop() ?? ''
}

describe('live view through a group', () => {
  it('mints one grant per member that can show it, each for that member own owner', async () => {
    const { sends, registry } = await deliver()
    expect(sends).toHaveLength(1)
    const sent = sends[0]?.notification
    expect(sent?.attachments ?? []).toEqual([])
    const perMember = sent?.memberAttachments ?? {}
    expect(Object.keys(perMember).sort()).toEqual(['phone-a', 'phone-b'])
    const a = registry.peek(grantIdOf(perMember['phone-a']?.[0]?.url))
    const b = registry.peek(grantIdOf(perMember['phone-b']?.[0]?.url))
    expect(a.ok && a.grant).toMatchObject({ kind: 'live-view', deviceId: 101, userId: 'u-alice' })
    expect(b.ok && b.grant).toMatchObject({ kind: 'live-view', deviceId: 101, userId: 'u-bob' })
    expect(grantIdOf(perMember['phone-a']?.[0]?.url)).not.toBe(
      grantIdOf(perMember['phone-b']?.[0]?.url),
    )
  })

  it('gives a member without an owner no grant and logs why, tagged with the device', async () => {
    const logs: LogLine[] = []
    const { sends } = await deliver(logs)
    expect(Object.keys(sends[0]?.notification.memberAttachments ?? {})).not.toContain(
      'phone-orphan',
    )
    expect(omissionOf(logs, 'phone-orphan')?.extras).toMatchObject({
      tags: { deviceId: 101 },
      meta: { reason: 'no-owner' },
    })
  })

  it('leaves a member whose kind has no live view out, with its reason', async () => {
    const logs: LogLine[] = []
    const { sends } = await deliver(logs)
    expect(Object.keys(sends[0]?.notification.memberAttachments ?? {})).not.toContain('chat')
    expect(omissionOf(logs, 'chat')?.extras).toMatchObject({
      meta: { reason: 'kind-not-supported' },
    })
  })

  it('names a member the catalog no longer has, a disabled one, and a failed lookup, each tagged with the device', async () => {
    const wanted: NcTargetRef = {
      ...group,
      memberIds: ['phone-a', 'ghost', 'phone-off'],
    }
    const cases = [
      {
        world: {
          group: wanted,
          catalog: [
            wanted,
            phone('phone-a', { ownerUserId: 'u-alice' }),
            phone('phone-off', { enabled: false, ownerUserId: 'u-bob' }),
          ],
        },
        id: 'ghost',
        reason: 'member-missing',
      },
      {
        world: {
          group: wanted,
          catalog: [
            wanted,
            phone('phone-a', { ownerUserId: 'u-alice' }),
            phone('phone-off', { enabled: false, ownerUserId: 'u-bob' }),
          ],
        },
        id: 'phone-off',
        reason: 'member-disabled',
      },
      {
        world: {
          group: wanted,
          catalog: [wanted, phone('phone-off', { ownerUserId: 'u-bob' })],
          failAfterFirstRead: true,
        },
        id: 'phone-a',
        reason: 'member-lookup-failed',
      },
    ] as const
    for (const c of cases) {
      const logs: LogLine[] = []
      await deliver(logs, c.world)
      expect(omissionOf(logs, c.id)?.extras).toMatchObject({
        tags: { deviceId: 101 },
        meta: { reason: c.reason },
      })
    }
  })
})
