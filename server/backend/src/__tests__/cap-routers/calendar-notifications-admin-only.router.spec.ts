/**
 * `calendar-notifications` (planning#1452): `listAll` and `setFor` read and write EVERY person's
 * reminder rule, so they are for administrators. A person who holds the `calendars.view` feature
 * reaches their own rule (`getMine` / `setMine`) and nothing else.
 *
 * Through the live router: the admin tier lets a feature holder through on a method whose role is
 * that feature, so a method that is `auth: 'admin'` without `role: 'admin'` is open to them.
 *
 * Disarm: drop `role: 'admin'` from `listAll` / `setFor` in the cap and regenerate; the holder of
 * `calendars.view` then reaches both.
 */
import {
  CALENDARS_VIEW_FEATURE,
  defaultCalendarNotifications,
  type GrantItem,
  type UserScope,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}

function personCtx(items: readonly GrantItem[]): TrpcContext {
  const scopes: readonly UserScope[] = [{ type: 'grants', items: [...items] }]
  return { ...makeCtx('user', { scopes: [...scopes] }), deviceScopeLookup: lookup }
}

const CALENDARS: GrantItem = { kind: 'feature', featureId: CALENDARS_VIEW_FEATURE, effect: 'grant' }

const ANSWER = {
  settings: defaultCalendarNotifications(),
  destinationOptions: [],
  suggestedReminders: [],
}

function provider(reached: string[]): Readonly<Record<string, () => Promise<unknown>>> {
  return new Proxy(
    {},
    {
      get: (_t, name) => async () => {
        reached.push(String(name))
        return name === 'listAll' ? [] : ANSWER
      },
    },
  )
}

describe('calendar-notifications: everybody’s rules are for administrators', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('a person with only calendars.view is refused on listAll and setFor, and the provider is not reached', async () => {
    const reached: string[] = []
    const router = buildMountedCapRouterForTest('calendar-notifications', () => provider(reached))
    const ctx = personCtx([CALENDARS])
    const list = await invokeProcedure(router, 'listAll', ctx, {})
    const set = await invokeProcedure(router, 'setFor', ctx, {
      userId: 'someone-else',
      remindersEnabled: false,
    })
    expect(list.ok, JSON.stringify(list)).toBe(false)
    expect(set.ok, JSON.stringify(set)).toBe(false)
    if (!list.ok) expect(list.code).toBe('FORBIDDEN')
    if (!set.ok) expect(set.code).toBe('FORBIDDEN')
    expect(reached).toEqual([])
  })

  it('the same person still reads and changes their own rule', async () => {
    const reached: string[] = []
    const router = buildMountedCapRouterForTest('calendar-notifications', () => provider(reached))
    const ctx = personCtx([CALENDARS])
    const mine = await invokeProcedure(router, 'getMine', ctx, {})
    const changed = await invokeProcedure(router, 'setMine', ctx, { remindersEnabled: false })
    expect(mine.ok, JSON.stringify(mine)).toBe(true)
    expect(changed.ok, JSON.stringify(changed)).toBe(true)
    expect(reached).toEqual(['getMine', 'setMine'])
  })

  it('an administrator reaches listAll and setFor', async () => {
    const reached: string[] = []
    const router = buildMountedCapRouterForTest('calendar-notifications', () => provider(reached))
    const admin = makeCtx('admin')
    const list = await invokeProcedure(router, 'listAll', admin, {})
    const set = await invokeProcedure(router, 'setFor', admin, {
      userId: 'someone-else',
      remindersEnabled: false,
    })
    expect(list.ok, JSON.stringify(list)).toBe(true)
    expect(set.ok, JSON.stringify(set)).toBe(true)
    expect(reached).toEqual(['listAll', 'setFor'])
  })
})
