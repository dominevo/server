/**
 * `services` (planning#1662) through the live router: WHO the door is told is calling comes from
 * the session only, and a phone or watch credential never gets that far.
 */
import { builderMountedCapNames, type DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { DEVICE_EXTENSION_GRANTS, WATCH_EXTENSION_GRANTS } from '../../auth/device-credential.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}
const CATALOG = { services: [], complete: true, unavailable: [] }

function person(): TrpcContext {
  return {
    ...makeCtx('user', { interactive: true, scopes: [{ type: 'grants', items: [] }] }),
    deviceScopeLookup: lookup,
  }
}

function router(callers: unknown[]) {
  const seen = (input: unknown): void => {
    callers.push(typeof input === 'object' && input !== null ? Reflect.get(input, 'caller') : null)
  }
  return buildMountedCapRouterForTest('services', () => ({
    describe: async (input: unknown) => {
      seen(input)
      return CATALOG
    },
    usage: async (input: unknown) => {
      seen(input)
      return { uses: [], unread: [] }
    },
    readForOwner: async (input: unknown) => {
      seen(input)
      return { answers: [] }
    },
  }))
}

describe('services: the caller is the session', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('a caller field sent by the client is discarded', async () => {
    const callers: unknown[] = []
    const ctx = person()
    const answer = await invokeProcedure(router(callers), 'describe', ctx, {
      caller: { userId: 'somebody-else', isAdmin: true },
    })
    expect(answer.ok, JSON.stringify(answer)).toBe(true)
    expect(callers).toMatchObject([{ userId: ctx.user?.id, isAdmin: false }])
  })

  it('who uses an item is for administrators', async () => {
    const callers: unknown[] = []
    const input = { service: 'tides', item: 'house-1' }
    expect((await invokeProcedure(router(callers), 'usage', person(), input)).ok).toBe(false)
    expect((await invokeProcedure(router(callers), 'usage', makeCtx('admin'), input)).ok).toBe(true)
    expect(callers).toHaveLength(1)
  })

  it('reading as somebody else always says which session asked, so the door can refuse', async () => {
    const callers: unknown[] = []
    const input = { userId: 'anna', refs: [], caller: undefined }
    expect((await invokeProcedure(router(callers), 'readForOwner', person(), input)).ok).toBe(false)
    const admin = makeCtx('admin')
    await invokeProcedure(router(callers), 'readForOwner', admin, input)
    expect(callers).toMatchObject([{ userId: admin.user?.id, isAdmin: true }])
  })

  it.each([
    ['phone', DEVICE_EXTENSION_GRANTS],
    ['watch', WATCH_EXTENSION_GRANTS],
  ])('a %s credential does not reach the door', async (_surface, grants) => {
    const callers: unknown[] = []
    const ctx = {
      ...makeCtx('user', { interactive: false, deviceBinding: 7, scopes: [...grants] }),
      deviceScopeLookup: lookup,
    }
    expect((await invokeProcedure(router(callers), 'describe', ctx, {})).ok).toBe(false)
    expect(callers).toEqual([])
  })

  it('nobody calls a source over the API, an administrator included', () => {
    const mounted = builderMountedCapNames()
    expect(mounted).toContain('services')
    expect(mounted).not.toContain('serviceSource')
  })
})
