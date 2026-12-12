/**
 * A retry of one outbox row reuses the live grant it already carries (planning#1169): a relay
 * answering 500 left 5 to 8 live grants per notification. A grant that ran out is replaced and
 * the replaced one is revoked, so a row never leaves more than one behind.
 *
 * Disarm: drop the per-row reuse in `liveGrantAttachment` -> the same-grant case fails; drop the
 * `revokeLiveGrant` call -> the replacement case sees two grants.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionTokenRegistry, signActionToken } from '../action-token.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import { mintLiveViewGrant } from '../live-view-grant.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282
const WINDOW = 30 * 60_000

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

const phone: NcTargetRef = {
  id: 'tgt-1',
  addonId: 'personal',
  name: 'phone',
  kind: 'dominevo-app',
  enabled: true,
  ownerUserId: 'u-alice',
  liveGrant: true,
}

function setup() {
  const clock = { now: T0 }
  const sends: NcSendInput[] = []
  const registry = new NcActionTokenRegistry(() => clock.now)
  const dispatcher = new NcDispatcher({
    logger: makeSilentLogger(),
    listTargets: async () => [phone],
    send: async (input) => {
      sends.push(input)
      return { success: false, error: 'relay 500' }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Gate',
    buildLiveGrant: (input) =>
      mintLiveViewGrant({
        registry,
        mintUrl: async ({ id, expMs }) =>
          `https://hub.example.com/addon/pa/nc-action/${id}?exp=${expMs}&sig=${signActionToken('sec', id, expMs)}`,
        deviceId: input.deviceId,
        userId: input.userId,
        notificationId: input.notificationId,
        targetId: input.targetId,
        now: () => clock.now,
      }),
    revokeLiveGrant: (grantId) => {
      registry.revoke(grantId)
    },
    now: () => clock.now,
    sleep: async () => undefined,
  })
  const liveUrl = (i: number): string =>
    sends[i]?.notification.attachments?.find((a) => a.mediaType === 'live-grant')?.url ?? ''
  return { clock, sends, registry, dispatcher, liveUrl }
}

describe('live grant across retries of one row', () => {
  it('a retry carries the same grant and mints no second one', async () => {
    const { sends, registry, dispatcher, liveUrl, clock } = setup()
    await dispatcher.deliver(entry)
    clock.now += 5 * 60_000
    await dispatcher.deliver({ ...entry, attempts: 1 })
    await dispatcher.deliver({ ...entry, attempts: 2 })
    expect(sends).toHaveLength(3)
    expect(liveUrl(0)).not.toBe('')
    expect(liveUrl(1)).toBe(liveUrl(0))
    expect(liveUrl(2)).toBe(liveUrl(0))
    expect(registry.liveCount).toBe(1)
  })

  it('a grant that ran out is replaced and the replaced one is revoked', async () => {
    const { registry, dispatcher, liveUrl, clock } = setup()
    await dispatcher.deliver(entry)
    const firstId = new URL(liveUrl(0)).pathname.split('/').pop() ?? ''
    clock.now += WINDOW - 30_000 // alive, but too close to its end to ship
    await dispatcher.deliver({ ...entry, attempts: 1 })
    expect(liveUrl(1)).not.toBe(liveUrl(0))
    expect(registry.peek(firstId)).toMatchObject({ ok: false, reason: 'unknown' })
    expect(registry.liveCount).toBe(1)
  })

  it('two rows keep their own grants', async () => {
    const { registry, dispatcher } = setup()
    await dispatcher.deliver(entry)
    await dispatcher.deliver({ ...entry, id: 'rule-1:trk-2:tgt-1' })
    expect(registry.liveCount).toBe(2)
  })
})
