/**
 * planning#1013 (D391) — whether a notification left the hub with a tap link
 * must be readable off the delivery line: `tap` is `none`, or the origin plus
 * path of the clickUrl actually HANDED to the notifier, never its query.
 */
import { type IScopedLogger, type NotificationField } from '@dominevo/types'
import { describe, expect, it, type MockInstance, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher, type NcDispatcherDeps } from '../dispatcher.js'
import type { NcOutboxEntry } from '../outbox.js'

function entry(params: Record<string, unknown> = {}): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 617,
    recordKind: 'device-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 100,
    updatedAt: 100,
    payload: {
      ruleName: 'Door opening',
      delivery: 'immediate',
      priority: 4,
      media: 'none',
      template: { title: 'Door', body: 'opened' },
      params,
      subject: {
        deviceId: 617,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'contact',
        zones: [],
        timestamp: 1_753_000_000_000,
      },
    },
  }
}

interface Run {
  readonly infoCalls: MockInstance<IScopedLogger['info']>
  readonly debugCalls: MockInstance<IScopedLogger['debug']>
}

async function run(
  extra: Partial<NcDispatcherDeps>,
  fields?: readonly NotificationField[],
  params: Record<string, unknown> = {},
): Promise<Run> {
  const logger = makeSilentLogger()
  const infoCalls = vi.spyOn(logger, 'info')
  const debugCalls = vi.spyOn(logger, 'debug')
  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () => [
      {
        id: 'tgt-1',
        addonId: 'x',
        name: 'phone',
        kind: 'k',
        enabled: true,
        ...(fields !== undefined ? { fields } : {}),
      },
    ],
    send: async () => ({ success: true }),
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'Cancello',
    now: () => 1_800_000_000_000,
    ...extra,
  })
  await dispatcher.deliver(entry(params))
  return { infoCalls, debugCalls }
}

function deliveredMeta(r: Run): Record<string, unknown> {
  const line = r.infoCalls.mock.calls.find(([msg]) => msg === 'notification delivered')
  const meta = line?.[1]?.meta
  if (meta === undefined) throw new Error('no delivered line')
  return meta
}

describe('NcDispatcher — tap trace on the delivery line (#1013)', () => {
  it('tap is none when the notification carries no clickUrl', async () => {
    const r = await run({})
    expect(deliveredMeta(r)).toMatchObject({ tap: 'none' })
  })

  it('tap is origin + path of the clickUrl, the query removed', async () => {
    const r = await run({
      publicUrlBase: async () => 'https://hub.example.com',
      tapBase: async () => ({ form: 'hub', hubBaseUrl: 'https://hub.example.com' }),
    })
    const tap = deliveredMeta(r)['tap']
    expect(tap).toBe('https://hub.example.com/viewer/dominevo/camera/617')
    expect(String(tap)).not.toContain('?')
  })

  it('an authored clickUrl is logged without its signed query', async () => {
    const r = await run({}, undefined, { clickUrl: 'https://x.example.org/a/b?sig=SECRET#frag' })
    expect(deliveredMeta(r)['tap']).toBe('https://x.example.org/a/b')
  })

  it('a clickUrl the target kind does not deliver reads none and says it was dropped', async () => {
    const r = await run(
      {
        publicUrlBase: async () => 'https://hub.example.com',
        tapBase: async () => ({ form: 'hub', hubBaseUrl: 'https://hub.example.com' }),
      },
      ['title', 'body'],
    )
    expect(deliveredMeta(r)).toMatchObject({ tap: 'none', tapDropped: true })
  })

  it('a camera subject with no tap logs why, once, with the device tag', async () => {
    const r = await run({})
    const why = r.debugCalls.mock.calls.find(([msg]) => msg === 'notification has no tap link')
    expect(why?.[1]).toMatchObject({
      tags: { deviceId: 617 },
      meta: { reason: 'no-public-url-source' },
    })
  })
})
