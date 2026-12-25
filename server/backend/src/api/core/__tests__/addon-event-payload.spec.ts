/* eslint-disable @typescript-eslint/no-explicit-any -- mock EventBusService crosses a typed boundary */
/**
 * What an addon says in its own event can name a title hidden from the reader (planning#1589): only an
 * administrator is given it, from the history and live, on every procedure that serves events. That
 * the event happened reaches everybody it reached before, so a screen still refreshes on it.
 */
import { EventCategory, type GrantItem, type SystemEvent } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeCtx } from '../../../__tests__/cap-routers/harness.js'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import type { TrpcContext } from '../../trpc/trpc.context.js'
import { createEventBusProxyRouter } from '../event-bus-proxy.router.js'
import { createLiveEventsRouter } from '../live-events.router.js'
import { createSystemEventsRouter } from '../system-events.router.js'

const PAYLOAD = { title: 'Night Film', episodeTitle: 'The Door', itemId: 'm-adult' }
const READY: SystemEvent = {
  id: 'ready-1',
  timestamp: new Date('2026-12-25T10:00:00Z'),
  source: { type: 'addon', id: 'media-library', addonId: 'media-library' },
  category: EventCategory.AddonEvent,
  data: { kind: 'ready', payload: PAYLOAD, label: { en: 'Ready to watch' } },
}

const eb = {
  getRecent: () => [READY],
  subscribe: (_filter: unknown, listener: (evt: SystemEvent) => void) => {
    listener(READY)
    return () => undefined
  },
} as any

const ALL: GrantItem = { kind: 'all-devices' }
const person = (): TrpcContext =>
  makeCtx('user', { id: 'kid', interactive: true, scopes: [{ type: 'grants', items: [ALL] }] })

async function heardBy(ctx: TrpcContext): Promise<readonly SystemEvent[]> {
  const live = createLiveEventsRouter(eb, {} as any).createCaller(ctx)
  const system = createSystemEventsRouter(eb).createCaller(ctx)
  const proxy = createEventBusProxyRouter(eb).createCaller(ctx)
  const first = async (stream: unknown): Promise<SystemEvent> =>
    (await (stream as AsyncIterable<SystemEvent>)[Symbol.asyncIterator]().next()).value
  const only = (rows: unknown): SystemEvent => (rows as SystemEvent[])[0]!
  return [
    only(await live.recentSystemEvents({})),
    only(await system.getRecent({})),
    only(await proxy.getRecent({})),
    await first(await live.onEvent({})),
    await first(await system.subscribe({})),
  ]
}

describe('the payload of an addon event', () => {
  beforeEach(installPolicy)
  afterEach(removePolicy)

  it('is not given to a person with all devices, who still hears the event', async () => {
    const heard = await heardBy(person())
    expect(heard).toHaveLength(5)
    for (const event of heard) {
      expect(JSON.stringify(event)).not.toMatch(/Night Film|The Door|m-adult/)
      expect(event).toMatchObject({
        id: READY.id,
        category: EventCategory.AddonEvent,
        data: { kind: 'ready', payload: {} },
      })
    }
  })

  it('is given to an administrator, and the event itself is left as it was', async () => {
    await heardBy(person())
    for (const event of await heardBy(makeCtx('admin')))
      expect(event.data).toMatchObject({ payload: PAYLOAD })
  })
})
