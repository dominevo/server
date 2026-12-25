/**
 * The generated `dashboards` router (planning#765): the mount never judges a document, the feature
 * gates every method, and the caller is the session's.
 */
import type { GrantItem, UserScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const REFUSED = { status: 'refused', code: 'invalid', message: 'no' } as const
const spy = vi.fn(async (_input: unknown): Promise<unknown> => REFUSED)
const router = buildMountedCapRouterForTest('dashboards', () => new Proxy({}, { get: () => spy }))
const FEATURE: GrantItem = { kind: 'feature', featureId: 'dashboards', effect: 'grant' }
const DENIED: GrantItem = { kind: 'feature', featureId: 'dashboards', effect: 'revoke' }

function person(items: readonly GrantItem[]): TrpcContext {
  const scopes: readonly UserScope[] = [{ type: 'grants', items: [...items] }]
  return makeCtx('user', { scopes: [...scopes] })
}

const CALLS = [
  ['list', {}],
  ['get', { id: 'board0001' }],
  ['create', { content: {} }],
  ['update', { id: 'board0001', baseRevision: 1, content: {} }],
  ['duplicate', { id: 'board0001', title: 'Copy' }],
  ['delete', { id: 'board0001' }],
  ['listPeople', { id: 'board0001' }],
  ['judgeConditions', { conditions: [{ widgetId: 'w', when: null }] }],
] as const

describe('dashboards router', () => {
  beforeEach(async () => {
    spy.mockClear()
    await installPolicy()
  })
  afterEach(removePolicy)

  it('hands an invalid document to the provider and returns its answer', async () => {
    for (const content of [{ pages: 'no' }, 'text', null]) {
      const answer = await invokeProcedure(router, 'create', makeCtx('admin'), { content })
      expect(answer).toEqual({ ok: true, value: REFUSED })
      expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({ content })
    }
  })

  it('hands a title over the limit to the provider too, and returns its answer', async () => {
    const input = { id: 'board0001', title: 'x'.repeat(500) }
    expect(await invokeProcedure(router, 'duplicate', makeCtx('admin'), input)).toEqual({
      ok: true,
      value: REFUSED,
    })
    expect(spy.mock.calls[0]?.[0]).toMatchObject(input)
  })

  it('is open to a person with the feature, and refused on every method without it', async () => {
    for (const [method, input] of CALLS) {
      const call = (items: readonly GrantItem[]) =>
        invokeProcedure(router, method, person([{ kind: 'all-devices' }, ...items]), input)
      spy.mockClear()
      expect(await call([DENIED])).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(spy).not.toHaveBeenCalled()
      // The same person without the denial: the viewer role holds the feature. What the provider
      // answers here is no list or document, so only the call itself says it was let in.
      await call([])
      expect(spy).toHaveBeenCalledTimes(1)
    }
  })

  it('takes one condition for each widget of a dashboard, and no more', async () => {
    const ask = (count: number) =>
      invokeProcedure(router, 'judgeConditions', makeCtx('admin'), {
        conditions: Array.from({ length: count }, (_, i) => ({ widgetId: `w${i}`, when: null })),
      })
    spy.mockResolvedValueOnce([{ widgetId: 'w0', verdict: 'unknown' }])
    expect(await ask(300)).toMatchObject({ ok: true })
    expect(await ask(301)).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
  })

  it('stamps the caller of the session over the one in the input', async () => {
    const ctx = makeCtx('admin')
    await invokeProcedure(router, 'create', ctx, {
      content: {},
      caller: { userId: 'victim', isAdmin: false },
    })
    expect(spy.mock.calls[0]?.[0]).toMatchObject({
      caller: { userId: ctx.user?.id, isAdmin: true },
    })
  })

  it('counting the dashboards of a user is for an administrator, feature or not', async () => {
    const input = { userId: 'ann' }
    expect(await invokeProcedure(router, 'countForUser', person([FEATURE]), input)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    spy.mockResolvedValueOnce({ total: 2, shared: 1 })
    expect(await invokeProcedure(router, 'countForUser', makeCtx('admin'), input)).toEqual({
      ok: true,
      value: { total: 2, shared: 1 },
    })
  })
})
