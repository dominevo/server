/**
 * planning#1481: `delivered: true` is the positive mark a covered rule's judge reads. It comes
 * only from a send that REACHED its recipient: a snooze, an opt-out, a throttle, a refusal, a
 * failure, a kind that accepted and deliberately sent nothing, and a group where a member got
 * nothing all answer without it.
 */
import { describe, expect, it } from 'vitest'
import type { SendResult } from '@dominevo/types'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher, type NcSendInput } from '../dispatcher.js'
import { deliveredEverywhere } from '../replace-cover.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'

const STILL = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3]).toString('base64')

function makeEntry(payload: Partial<NcOutboxPayload> = {}): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 102,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 100,
    updatedAt: 100,
    payload: {
      ruleName: 'Parking',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      subject: {
        deviceId: 102,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'vehicle',
        zones: [],
        timestamp: 1_753_000_000_000,
      },
      ...payload,
    },
  }
}

function dispatcherFor(
  result: SendResult,
  enabled = true,
): { d: NcDispatcher; sends: NcSendInput[] } {
  const sends: NcSendInput[] = []
  const d = new NcDispatcher({
    logger: makeSilentLogger(),
    listTargets: async () => [
      { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled },
    ],
    send: async (input) => {
      sends.push(input)
      return result
    },
    getMediaForOwner: async () => [
      makeTestMediaFile({ kind: 'keyFrame', base64: STILL, sizeBytes: 7, timestamp: 1 }),
    ],
    getDeviceName: async () => 'Parking',
    now: () => 1_753_000_001_000,
    sleep: async () => undefined,
  })
  return { d, sends }
}

describe('NcDispatcher - delivered is the positive mark of one real send', () => {
  it('stamps delivered on a send that arrived', async () => {
    const { d, sends } = dispatcherFor({ success: true })
    const r = await d.deliver(makeEntry())
    expect(sends).toHaveLength(1)
    expect(r).toMatchObject({ ok: true, delivered: true })
  })

  it('does not stamp a refusal or failure', async () => {
    const { d } = dispatcherFor({ success: false, error: 'boom' })
    const r = await d.deliver(makeEntry())
    expect(r.ok).toBe(false)
    expect('delivered' in r ? r.delivered : undefined).toBeUndefined()
  })

  it('does not stamp a send the kind accepted and skipped (recipient muted)', async () => {
    const { d, sends } = dispatcherFor({ success: true, skipped: 'recipient-muted' })
    const r = await d.deliver(makeEntry())
    expect(sends).toHaveLength(1)
    expect(r).toMatchObject({ ok: true })
    expect('delivered' in r ? r.delivered : undefined).toBeUndefined()
  })

  it('does not stamp a throttled send', async () => {
    const { d } = dispatcherFor({ success: true, skipped: 'throttled' })
    const r = await d.deliver(makeEntry())
    expect('delivered' in r ? r.delivered : undefined).toBeUndefined()
  })

  it('does not stamp a send to a disabled target (nothing was sent)', async () => {
    const { d, sends } = dispatcherFor({ success: true }, false)
    const r = await d.deliver(makeEntry())
    expect(sends).toHaveLength(0)
    expect('delivered' in r ? r.delivered : undefined).toBeUndefined()
  })

  it('does not stamp a group where one member got nothing', async () => {
    const { d } = dispatcherFor({
      success: true,
      members: [
        { targetId: 'a', status: 'sent' },
        { targetId: 'b', status: 'skipped', reason: 'throttled' },
      ],
    })
    const r = await d.deliver(makeEntry())
    expect('delivered' in r ? r.delivered : undefined).toBeUndefined()
  })
})

describe('deliveredEverywhere', () => {
  it('counts a group whose members all arrived, and an unneeded fallback', () => {
    expect(
      deliveredEverywhere({
        success: true,
        members: [
          { targetId: 'a', status: 'sent' },
          { targetId: 'b', status: 'skipped', reason: 'escalation-not-needed' },
        ],
      }),
    ).toBe(true)
  })
  it('counts a member whose person stopped the camera: the replaced rule would send twice', () => {
    expect(
      deliveredEverywhere({
        success: true,
        members: [
          { targetId: 'a', status: 'sent' },
          { targetId: 'b', status: 'skipped', reason: 'stopped' },
        ],
      }),
    ).toBe(true)
  })
  it('refuses failed, pending and empty member lists', () => {
    expect(
      deliveredEverywhere({ success: true, members: [{ targetId: 'a', status: 'pending' }] }),
    ).toBe(false)
    expect(
      deliveredEverywhere({
        success: true,
        members: [{ targetId: 'a', status: 'failed', error: 'x' }],
      }),
    ).toBe(false)
    expect(deliveredEverywhere({ success: true, members: [] })).toBe(false)
  })
})
