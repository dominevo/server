/**
 * planning#1406: what a group send tells the outbox, whatever `success` the group answered. Members whose push certainly never left are
 * named for a retry (and the next attempt names them to the group); a failure of unknown outcome is
 * never named; a row whose other members got it is not failed because of one.
 */
import { describe, expect, it } from 'vitest'
import { NOTIFICATION_META_RETRY_MEMBERS, type SendResult } from '@dominevo/types'
import { makeTestMediaFile } from '../../__tests__/support/media-file.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher, type NcSendInput } from '../dispatcher.js'
import type { NcDeliverResult, NcOutboxEntry, NcOutboxPayload } from '../outbox.js'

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

const SENT = { targetId: 'a', status: 'sent' } as const
const NEVER_LEFT = { targetId: 'b', status: 'failed', error: 'refused', neverLeft: true } as const
const UNKNOWN = { targetId: 'c', status: 'failed', error: 'timeout' } as const
const ALREADY = { targetId: 'a', status: 'skipped', reason: 'already-delivered' } as const
const RETRY_B = { members: ['b'], reached: true, clean: true }

function deliveredOf(r: NcDeliverResult): boolean {
  return r.ok && r.delivered === true
}

describe('a group send that left members unsent', () => {
  it('names the never-left members even when the group answered a success', async () => {
    const { d } = dispatcherFor({ success: true, members: [SENT, NEVER_LEFT, UNKNOWN] })
    expect(await d.deliver(makeEntry())).toMatchObject({
      ok: false,
      permanent: false,
      error: 'b: refused',
      retry: { members: ['b'], reached: true, clean: false },
    })
  })

  it('a pending member counts as reached and is never named', async () => {
    const { d } = dispatcherFor({
      success: true,
      members: [{ targetId: 'p', status: 'pending' }, NEVER_LEFT],
    })
    expect(await d.deliver(makeEntry())).toMatchObject({ retry: { members: ['b'], reached: true } })
  })

  it('nobody reached: the retry says so', async () => {
    const { d } = dispatcherFor({ success: false, error: 'x', members: [NEVER_LEFT] })
    expect(await d.deliver(makeEntry())).toMatchObject({
      retry: { members: ['b'], reached: false },
    })
  })

  it('a failure of unknown outcome is not named: the row fails as before', async () => {
    const { d } = dispatcherFor({ success: false, error: 'x', members: [UNKNOWN] })
    const r = await d.deliver(makeEntry())
    expect(r).toMatchObject({ ok: false })
    expect(r).not.toHaveProperty('retry')
  })

  it('the retry names its members to the group and keeps what an earlier attempt reached', async () => {
    const { d, sends } = dispatcherFor({ success: false, error: 'x', members: [NEVER_LEFT] })
    const r = await d.deliver(makeEntry({ memberRetry: RETRY_B }))
    expect(sends[0]?.notification.metadata?.[NOTIFICATION_META_RETRY_MEMBERS]).toEqual(['b'])
    expect(r).toMatchObject({ retry: { members: ['b'], reached: true } })
  })

  it('a first attempt carries no members to the group', async () => {
    const { d, sends } = dispatcherFor({ success: true })
    await d.deliver(makeEntry())
    expect(sends[0]?.notification.metadata).not.toHaveProperty(NOTIFICATION_META_RETRY_MEMBERS)
  })
})

describe('a retry that ends (planning#1481: only a send that reached everyone covers)', () => {
  it('succeeds with every other member already delivered: it covers another rule', async () => {
    const { d } = dispatcherFor({
      success: true,
      members: [ALREADY, { targetId: 'b', status: 'sent' }],
    })
    const r = await d.deliver(makeEntry({ memberRetry: RETRY_B }))
    expect(deliveredOf(r)).toBe(true)
    expect(r).not.toHaveProperty('unreached')
  })

  it('succeeds but a member of the first pass had failed unknown: it does not cover', async () => {
    const { d } = dispatcherFor({
      success: true,
      members: [ALREADY, { targetId: 'b', status: 'sent' }],
    })
    const r = await d.deliver(makeEntry({ memberRetry: { ...RETRY_B, clean: false } }))
    expect(r).toMatchObject({ ok: true })
    expect(deliveredOf(r)).toBe(false)
  })

  it('a named member skipped on the retry leaves its reason on the row and does not cover', async () => {
    const { d } = dispatcherFor({
      success: true,
      members: [ALREADY, { targetId: 'b', status: 'skipped', reason: 'target-disabled' }],
    })
    const r = await d.deliver(makeEntry({ memberRetry: RETRY_B }))
    expect(r).toMatchObject({ ok: true, unreached: 'b: skipped (target-disabled)' })
    expect(deliveredOf(r)).toBe(false)
  })

  it('a named member failing unknown keeps the row sent when an earlier attempt reached, and does not cover', async () => {
    const { d } = dispatcherFor({
      success: false,
      error: 'x',
      members: [ALREADY, { targetId: 'b', status: 'failed', error: 'timeout' }],
    })
    const r = await d.deliver(makeEntry({ memberRetry: RETRY_B }))
    expect(r).toMatchObject({ ok: true, unreached: 'b: timeout' })
    expect(deliveredOf(r)).toBe(false)
  })

  it('nobody was reached before and the named member now fails unknown: the row fails', async () => {
    const { d } = dispatcherFor({
      success: false,
      error: 'x',
      members: [{ targetId: 'b', status: 'failed', error: 'timeout' }],
    })
    const r = await d.deliver(makeEntry({ memberRetry: { ...RETRY_B, reached: false } }))
    expect(r).toMatchObject({ ok: false, error: 'b: timeout' })
  })
})

describe('a group send about what some of its people may not see (planning#1589)', () => {
  it('files the stored picture for no barred person: a member, the rule owner', async () => {
    const readers: (readonly string[] | undefined)[] = []
    const app = { addonId: 'notifiers', kind: 'app', enabled: true }
    const d = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () => [
        { ...app, id: 'tgt-1', name: 'Family', kind: 'group', memberIds: ['a', 'b'] },
        { ...app, id: 'a', name: 'A', ownerUserId: 'alice' },
        { ...app, id: 'b', name: 'B', ownerUserId: 'bob' },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [
        makeTestMediaFile({ kind: 'keyFrame', base64: STILL, sizeBytes: 7, timestamp: 1 }),
      ],
      getDeviceName: async () => 'Parking',
      ruleOwnerOf: async () => 'carol',
      audience: {
        judge: async () => ({ kind: 'judged', allowed: new Set(['alice']), everyone: false }),
      },
      indexArtifact: async (_bytes, _mime, meta) => {
        readers.push(meta.readerUserIds)
        return { artifactId: '0b0f6f0e-9a53-4c8e-8a3e-1f2d3c4b5a69' }
      },
      now: () => 1_753_000_001_000,
      sleep: async () => undefined,
    })
    await d.deliver(makeEntry())
    expect(readers).toEqual([['alice']])
  })
})
