/**
 * A group stamps its id on what each member receives, and a member that answers
 * "accepted, deliberately not sent" is a skip, never a delivery (planning#1259 S2.2).
 */
import {
  type IScopedLogger,
  NOTIFICATION_META_GROUP_ID,
  type Notification,
  type NotificationTargetRef,
  type SendResult,
  type Target,
  type TargetKindCaps,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createGroupNotificationOutputProvider } from '../group-notification-output.js'
import { MemberLedger } from '../member-ledger.js'
import { GROUP_CAPS } from '../group-descriptor.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

const APP_CAPS: TargetKindCaps = { ...GROUP_CAPS, senderFace: true }

const NOTIFICATION: Notification = {
  title: 'Door',
  body: 'Papa is back',
  format: 'text',
  priority: 3,
  eventId: 'evt-1',
  metadata: { ruleId: 'r1' },
}

function ref(id: string, kind: string): NotificationTargetRef {
  return { id, name: id, kind, addonId: `addon-${kind}`, enabled: true }
}

function group(config: Target['config']): Target {
  return {
    id: 'grp-1',
    name: 'Famiglia',
    kind: 'group',
    addonId: 'core-notifier',
    enabled: true,
    config,
  }
}

async function run(
  config: Target['config'],
  answer: (targetId: string) => SendResult,
): Promise<{
  sent: { targetId: string; notification: Notification }[]
  outcomes: readonly unknown[]
}> {
  const sent: { targetId: string; notification: Notification }[] = []
  const g = group(config)
  const { provider } = createGroupNotificationOutputProvider({
    store: { list: async () => [g], getById: async () => g },
    listTargets: async () => ({
      targets: [
        ref('phone-a', 'dominevo-app'),
        ref('phone-b', 'dominevo-app'),
        ref('chat', 'zentik'),
      ],
      unreadable: [],
    }),
    listMemberKinds: async () => [
      { kind: 'dominevo-app', caps: APP_CAPS },
      { kind: 'zentik', caps: { ...GROUP_CAPS } },
    ],
    sendToMember: async (input): Promise<SendResult> => {
      sent.push({ targetId: input.targetId, notification: input.notification })
      return answer(input.targetId)
    },
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger,
  })
  const out = await provider.send({ targetId: g.id, notification: NOTIFICATION })
  return { sent, outcomes: out.members ?? [] }
}

describe('group member stamps and mute skips', () => {
  it('a group with NO look still carries its id in metadata, next to what the sender stamped', async () => {
    const { sent } = await run(
      { members: [{ targetId: 'phone-a' }, { targetId: 'chat' }] },
      () => ({
        success: true,
      }),
    )
    expect(sent).toHaveLength(2)
    for (const s of sent) {
      expect(s.notification.metadata).toEqual({
        ruleId: 'r1',
        [NOTIFICATION_META_GROUP_ID]: 'grp-1',
      })
      expect(s.notification).not.toHaveProperty('face')
    }
  })

  it('a member that accepted and skipped is recorded as skipped with its reason, not sent', async () => {
    const { outcomes } = await run(
      { members: [{ targetId: 'phone-a' }, { targetId: 'phone-b' }] },
      (id): SendResult =>
        id === 'phone-a' ? { success: true, skipped: 'recipient-muted' } : { success: true },
    )
    expect(outcomes).toEqual([
      { targetId: 'phone-a', status: 'skipped', reason: 'recipient-muted' },
      { targetId: 'phone-b', status: 'sent' },
    ])
  })

  it('a fallback fires when its primary was muted', async () => {
    const { sent, outcomes } = await run(
      {
        members: [{ targetId: 'phone-a' }, { targetId: 'chat', onlyIfUndelivered: ['phone-a'] }],
      },
      (id): SendResult =>
        id === 'phone-a' ? { success: true, skipped: 'recipient-muted' } : { success: true },
    )
    expect(sent.map((s) => s.targetId)).toEqual(['phone-a', 'chat'])
    expect(outcomes).toEqual([
      { targetId: 'phone-a', status: 'skipped', reason: 'recipient-muted' },
      { targetId: 'chat', status: 'sent' },
    ])
  })
})
