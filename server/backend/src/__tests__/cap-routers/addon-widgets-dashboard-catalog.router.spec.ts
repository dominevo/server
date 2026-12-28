/**
 * Who reads the widgets of addons (planning#1695), through the mounted router: any signed-in person
 * the catalogue of a dashboard, and administrators alone the full lists.
 */
import type { GrantItem, TokenScope } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const CATALOG = { widgets: [], addons: [] }

const person = (items: readonly GrantItem[]): TrpcContext =>
  makeCtx('user', { interactive: true, scopes: [{ type: 'grants', items: [...items] }] })

function mounted() {
  const getDashboardCatalog = vi.fn(async () => CATALOG)
  const listWidgets = vi.fn(async () => [])
  const router = buildMountedCapRouterForTest('addon-widgets', () => ({
    getDashboardCatalog,
    listWidgets,
  }))
  return { router, getDashboardCatalog, listWidgets }
}

describe('addon-widgets: who may read', () => {
  it('the catalogue answers an administrator and any signed-in person, with devices or without', async () => {
    const { router } = mounted()
    for (const ctx of [
      makeCtx('admin'),
      person([]),
      person([{ kind: 'device', deviceId: 7 }]),
      person([{ kind: 'all-devices' }]),
    ]) {
      const result = await invokeProcedure(router, 'getDashboardCatalog', ctx)
      expect(result).toMatchObject({ ok: true, value: CATALOG })
    }
  })

  it('the catalogue asks for a session', async () => {
    const { router, getDashboardCatalog } = mounted()
    const result = await invokeProcedure(router, 'getDashboardCatalog', makeCtx('anonymous'))
    expect(result).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(getDashboardCatalog).not.toHaveBeenCalled()
  })

  it('a limited token reads it when it may view the system, and not with another scope', async () => {
    const { router, getDashboardCatalog } = mounted()
    const token = (scope: TokenScope) =>
      invokeProcedure(router, 'getDashboardCatalog', makeCtx('user', { scopes: [scope] }))
    const refused: readonly TokenScope[] = [
      { type: 'device', selector: { kind: 'all' }, access: ['view'] },
      { type: 'capability', target: 'stream-broker', access: ['view'] },
    ]
    for (const scope of refused) {
      expect(await token(scope), scope.type).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    }
    expect(getDashboardCatalog).not.toHaveBeenCalled()
    expect(await token({ type: 'category', target: 'system', access: ['view'] })).toMatchObject({
      ok: true,
      value: CATALOG,
    })
  })

  it('a share link does not read it', async () => {
    const { router, getDashboardCatalog } = mounted()
    const ctx = makeCtx('user', {
      scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [7] } }],
    })
    const result = await invokeProcedure(router, 'getDashboardCatalog', ctx)
    expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(getDashboardCatalog).not.toHaveBeenCalled()
  })

  it('the full list of widgets and the addon roster stay with administrators', async () => {
    const { router, listWidgets } = mounted()
    const addons = buildMountedCapRouterForTest('addons', () => ({ list: async () => [] }))
    for (const ctx of [person([]), person([{ kind: 'all-devices' }])]) {
      expect(await invokeProcedure(router, 'listWidgets', ctx)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
      expect(await invokeProcedure(addons, 'list', ctx)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    }
    expect(listWidgets).not.toHaveBeenCalled()
    expect((await invokeProcedure(router, 'listWidgets', makeCtx('admin'))).ok).toBe(true)
    expect((await invokeProcedure(addons, 'list', makeCtx('admin'))).ok).toBe(true)
  })
})
