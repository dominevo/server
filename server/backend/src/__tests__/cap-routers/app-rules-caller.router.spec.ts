/**
 * `app-rules` (planning#1504) through the live router: WHO the front door is told is calling comes
 * from the session only, and a credential that is no person never looks like one.
 */
import { CALENDARS_VIEW_FEATURE, type GrantItem } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}
const CALENDARS: GrantItem = { kind: 'feature', featureId: CALENDARS_VIEW_FEATURE, effect: 'grant' }

function person(): TrpcContext {
  return {
    ...makeCtx('user', { interactive: true, scopes: [{ type: 'grants', items: [CALENDARS] }] }),
    deviceScopeLookup: lookup,
  }
}

function router(callers: unknown[]) {
  const record = async (input: unknown): Promise<unknown> => {
    callers.push(typeof input === 'object' && input !== null ? Reflect.get(input, 'caller') : null)
    return { rules: [], sources: [] }
  }
  return buildMountedCapRouterForTest('app-rules', () => ({ list: record, removeUser: record }))
}

describe('app-rules: the caller is the session', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('the calendar app lists the rules of an ordinary person', async () => {
    const callers: unknown[] = []
    // The input of `LIST_INPUT` in the calendar's notify context.
    const answer = await invokeProcedure(router(callers), 'list', person(), {
      addonId: 'calendars',
      mine: true,
    })
    expect(answer).toMatchObject({ ok: true })
    expect(callers).toHaveLength(1)
  })

  it('a caller field sent by the client is discarded', async () => {
    const callers: unknown[] = []
    const ctx = person()
    const answer = await invokeProcedure(router(callers), 'list', ctx, {
      caller: { userId: 'somebody-else', isAdmin: true },
    })
    expect(answer.ok, JSON.stringify(answer)).toBe(true)
    expect(callers).toEqual([
      {
        userId: ctx.user?.id,
        isAdmin: false,
        features: expect.arrayContaining([CALENDARS_VIEW_FEATURE]),
      },
    ])
  })

  it('a device credential arrives marked, a token arrives without features', async () => {
    const callers: unknown[] = []
    const scopes = [{ type: 'grants' as const, items: [CALENDARS] }]
    const base = { deviceScopeLookup: lookup }
    const device = await invokeProcedure(
      router(callers),
      'list',
      { ...makeCtx('user', { interactive: false, deviceBinding: 7, scopes }), ...base },
      {},
    )
    const token = await invokeProcedure(
      router(callers),
      'list',
      { ...makeCtx('user', { interactive: false, scopes }), ...base },
      {},
    )
    expect([device.ok, token.ok]).toEqual([true, true])
    // Exactly the two shapes the front door refuses (`app-rules-access.spec.ts`).
    expect(callers).toEqual([
      { userId: 'user-user', isAdmin: false, deviceBinding: 7 },
      { userId: 'user-user', isAdmin: false },
    ])
  })

  it('a share link does not reach the provider', async () => {
    const callers: unknown[] = []
    const ctx = makeCtx('user', {
      interactive: false,
      scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [1] } }],
    })
    const answer = await invokeProcedure(router(callers), 'list', ctx, {})
    expect(answer.ok).toBe(false)
    expect(callers).toEqual([])
  })

  it('removing a deleted person’s rules is for administrators', async () => {
    const callers: unknown[] = []
    const answer = await invokeProcedure(router(callers), 'removeUser', person(), { userId: 'x' })
    expect(answer.ok).toBe(false)
    expect(callers).toEqual([])
  })
})
