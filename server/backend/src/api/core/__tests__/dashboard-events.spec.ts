/* eslint-disable @typescript-eslint/no-explicit-any -- mock EventBusService crosses a typed boundary */
/**
 * `dashboards.changed` reaches only the people who may open that dashboard, or could before the
 * change (planning#765), whatever devices they see: from the history and live, on every procedure
 * that serves events.
 */
import { EventCategory, type GrantItem, type SystemEvent } from '@dominevo/types'
import { noteDashboardEvent } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeCtx } from '../../../__tests__/cap-routers/harness.js'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { scopedEventVisibility } from '../../trpc/principal-visibility.js'
import type { TrpcContext } from '../../trpc/trpc.context.js'
import { createEventBusProxyRouter } from '../event-bus-proxy.router.js'
import { createLiveEventsRouter } from '../live-events.router.js'
import { createSystemEventsRouter } from '../system-events.router.js'

function changed(eventId: string): SystemEvent {
  return {
    id: eventId,
    timestamp: new Date('2026-08-13T10:00:00Z'),
    source: { type: 'addon', id: 'local-auth' },
    category: EventCategory.DashboardsChanged,
    data: { id: 'board0001', revision: 2 },
  }
}

const ALL: GrantItem = { kind: 'all-devices' }
const ONE: GrantItem = { kind: 'device', deviceId: 5 }
const DENIED: GrantItem = { kind: 'feature', featureId: 'dashboards', effect: 'revoke' }

const NOTED = changed('event-noted')
const UNNOTED = changed('event-nobody-noted')

const person = (id: string, ...items: GrantItem[]): TrpcContext =>
  makeCtx('user', { id, interactive: true, scopes: [{ type: 'grants', items }] })

const eb = {
  getRecent: () => [NOTED, UNNOTED],
  subscribe: (_filter: unknown, listener: (evt: SystemEvent) => void) => {
    listener(NOTED)
    listener(UNNOTED)
    return () => undefined
  },
} as any

async function firstOf(stream: unknown): Promise<string | null> {
  const events = stream as AsyncIterable<{ id: string }>
  const next = events[Symbol.asyncIterator]().next()
  const none = new Promise<null>((resolve) => setTimeout(() => resolve(null), 20))
  const got = await Promise.race([next, none])
  return got === null || got.done === true ? null : got.value.id
}

async function heardBy(ctx: TrpcContext): Promise<readonly (string | null)[]> {
  const live = createLiveEventsRouter(eb, {} as any).createCaller(ctx)
  const system = createSystemEventsRouter(eb).createCaller(ctx)
  const proxy = createEventBusProxyRouter(eb).createCaller(ctx)
  const ids = (rows: unknown): string | null =>
    (rows as { id: string }[]).map((row) => row.id).join() || null
  return [
    ids(await live.recentSystemEvents({})),
    ids(await system.getRecent({})),
    ids(await proxy.getRecent({})),
    await firstOf(await live.onEvent({})),
    await firstOf(await system.subscribe({})),
  ]
}

const everywhere = (id: string | null): readonly (string | null)[] => Array(5).fill(id)

describe('dashboards.changed', () => {
  beforeEach(async () => {
    await installPolicy()
    noteDashboardEvent(NOTED.id, new Set(['ann']))
  })
  afterEach(removePolicy)

  it('reaches a person it is for, with one device or with all of them', async () => {
    expect(await heardBy(person('ann', ONE))).toEqual(everywhere(NOTED.id))
    expect(await heardBy(person('ann', ALL))).toEqual(everywhere(NOTED.id))
  })

  it('never reaches anybody else, not even somebody who sees every device', async () => {
    expect(await heardBy(person('bob', ALL))).toEqual(everywhere(null))
    expect(await heardBy(person('bob', ONE))).toEqual(everywhere(null))
    const operator = makeCtx('user', {
      id: 'bob',
      scopes: [{ type: 'category', target: 'device', access: ['view'] }],
    })
    expect(await heardBy(operator)).toEqual(everywhere(null))
  })

  it('does not reach somebody it is for whose account or token opens no dashboard', async () => {
    expect(await heardBy(person('ann', ALL, DENIED))).toEqual(everywhere(null))
    const token = makeCtx('user', {
      id: 'ann',
      scopes: [{ type: 'device', selector: { kind: 'ids', ids: [5] }, access: ['view'] }],
    })
    expect(await heardBy(token)).toEqual(everywhere(null))
  })

  it('reaches an administrator, noted or not', async () => {
    const [history] = await heardBy(makeCtx('admin'))
    expect(history).toBe(`${NOTED.id},${UNNOTED.id}`)
  })

  it('leaves the other events of somebody who sees every device as they were', () => {
    const keep = scopedEventVisibility({
      id: 'bob',
      isAdmin: false,
      scopes: [{ type: 'category', target: 'device', access: ['view'] }],
    })
    expect(keep?.({ ...changed('x'), category: 'system.something' })).toBe(true)
  })
})
