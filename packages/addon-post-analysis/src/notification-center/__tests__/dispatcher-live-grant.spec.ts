/**
 * A rule's live view (planning#971): the exchange grant is minted per delivery, at SEND, only
 * where the target can show it, and every refusal is named.
 *
 * Disarm: mint at enqueue instead of send -> the "fresh exp" case fails; drop the kind check ->
 * the kind-not-supported case ships an attachment.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  type LogLine,
  makeRecordingLogger,
} from '../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcActionTokenRegistry, verifyActionSignature, signActionToken } from '../action-token.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import { mintLiveViewGrant } from '../live-view-grant.js'
import type { NcOutboxEntry } from '../outbox.js'

const T0 = 1_787_331_449_282
const SECRET = 'sec'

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

async function deliver(opts: {
  target?: NcTargetRef
  base?: string | null
  row?: NcOutboxEntry
  clock?: { now: number }
  logs?: LogLine[]
}) {
  const sends: NcSendInput[] = []
  const registry = new NcActionTokenRegistry(() => opts.clock?.now ?? T0)
  const base = opts.base === undefined ? 'https://hub.example.com' : opts.base
  const dispatcher = new NcDispatcher({
    logger: opts.logs === undefined ? makeSilentLogger() : makeRecordingLogger(opts.logs),
    listTargets: async () => [opts.target ?? phone],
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
          base === null
            ? null
            : `${base}/addon/pa/nc-action/${id}?exp=${expMs}&sig=${signActionToken(SECRET, id, expMs)}`,
        deviceId: input.deviceId,
        userId: input.userId,
        notificationId: input.notificationId,
        targetId: input.targetId,
        now: () => opts.clock?.now ?? T0,
      }),
    now: () => opts.clock?.now ?? T0,
    sleep: async () => undefined,
  })
  const result = await dispatcher.deliver(opts.row ?? entry)
  return { sends, result, registry }
}

describe('live view grant at send', () => {
  it('ships one live-grant attachment whose url verifies, for a kind that declares it, with owner and https', async () => {
    const { sends, registry } = await deliver({})
    const live =
      sends[0]?.notification.attachments?.filter((a) => a.mediaType === 'live-grant') ?? []
    expect(live).toHaveLength(1)
    const url = new URL(live[0]?.url ?? '')
    const id = url.pathname.split('/').pop() ?? ''
    expect(
      verifyActionSignature({
        secret: SECRET,
        id,
        exp: Number(url.searchParams.get('exp')),
        sig: url.searchParams.get('sig') ?? '',
        nowMs: T0,
      }),
    ).toBe(true)
    const claim = registry.peek(id)
    expect(claim.ok && claim.grant).toMatchObject({
      kind: 'live-view',
      deviceId: 101,
      userId: 'u-alice',
    })
  })

  it.each([
    ['kind-not-supported', { target: { ...phone, liveGrant: undefined } }],
    ['no-owner', { target: { ...phone, ownerUserId: undefined } }],
    ['no-public-endpoint', { base: null }],
    ['not-https', { base: 'http://192.0.2.5:8080' }],
  ] as const)('goes without it and records %s', async (reason, opts) => {
    const { sends, result } = await deliver(opts)
    expect(sends).toHaveLength(1)
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
    expect(result).toMatchObject({ ok: true, liveOmitted: reason })
  })

  it('logs the grant it minted, tagged with the device, so a delivered live view is visible (D391)', async () => {
    const logs: LogLine[] = []
    const { sends } = await deliver({ logs })
    const live =
      sends[0]?.notification.attachments?.filter((a) => a.mediaType === 'live-grant') ?? []
    const grantId = new URL(live[0]?.url ?? '').pathname.split('/').pop()
    const line = logs.find((l) => l.message === 'notification carries a live view grant')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 101 }, meta: { grantId } })
    // The signed url redeems the grant: it never reaches a log line.
    const sig = new URL(live[0]?.url ?? '').searchParams.get('sig') ?? ''
    expect(sig).not.toBe('')
    expect(JSON.stringify(line?.extras)).not.toContain(sig)
  })

  it('a rule that did not ask mints nothing and records nothing', async () => {
    const row: NcOutboxEntry = { ...entry, payload: { ...entry.payload, mediaLive: undefined } }
    const { sends, result, registry } = await deliver({ row })
    expect(sends[0]?.notification.attachments ?? []).toEqual([])
    expect(result.ok).toBe(true)
    expect(result).not.toHaveProperty('liveOmitted')
    expect(registry.liveCount).toBe(0)
  })

  it('mints at send, not at enqueue: a row drained late carries a fresh exp', async () => {
    const clock = { now: T0 }
    const first = await deliver({ clock })
    clock.now = T0 + 3 * 60 * 60_000
    const late = await deliver({ clock })
    const exp = (s: typeof first) =>
      Number(new URL(s.sends[0]?.notification.attachments?.[0]?.url ?? '').searchParams.get('exp'))
    expect(exp(late)).toBe(clock.now + 30 * 60_000)
    expect(exp(late)).toBeGreaterThan(exp(first))
  })
})
