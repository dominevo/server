import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueDescriptionGaps } from '@dominevo/develop'
import {
  API_CATALOGUE_SNAPSHOT_MAX_BYTES,
  bundledApiCatalogue,
  createApiCatalogueProvider,
} from '../api-catalogue/provider.js'
import { apiCall, apiDescribe, apiSearch, capabilityDescribe } from '../mcp/api-tools.js'
import { SERVER_INSTRUCTIONS } from '../mcp/get-started-prompt.js'
import { dryRunOf, gatedHub, writes } from './configure-fixtures.js'
import { noSessionContext } from './ops-fake-hub.js'

const QUERY = 'actions.list'
const MUTATION = 'accessories.setChildHidden'
const MUTATION_INPUT = { deviceId: 5, childId: 6, hidden: true }

function nonStatusCalls(calls: readonly { path: string }[]): readonly { path: string }[] {
  return calls.filter((c) => c.path !== 'serverManagement.getServerPackageStatus')
}

describe('the bundled catalogue', () => {
  it('parses, holds every method with its input schema, and stays under the size cap', () => {
    const catalogue = bundledApiCatalogue()
    expect(catalogue.methods.length).toBeGreaterThan(1500)
    expect(catalogue.detail).toBe('inputs')
    const bytes = fs.statSync(
      new URL('../api-catalogue/api-catalogue.snapshot.json', import.meta.url),
    ).size
    expect(bytes).toBeLessThan(API_CATALOGUE_SNAPSHOT_MAX_BYTES)
    const setHidden = catalogue.methods.find((m) => m.path === MUTATION)
    expect(setHidden?.input).not.toBeNull()
    expect(catalogueDescriptionGaps(catalogue).length).toBeLessThan(40)
  })
})

describe('the catalogue provider', () => {
  const fullCatalogue = {
    catalogueVersion: 1,
    detail: 'full',
    serverVersion: '1.2.3',
    capabilities: [],
    methods: [],
  }

  it('prefers the live catalogue of the hub version, says so, and falls back to the snapshot with the reason', async () => {
    const urls: string[] = []
    const live = createApiCatalogueProvider({
      live: true,
      fetch: async (url) => {
        urls.push(url)
        return new Response(JSON.stringify(fullCatalogue))
      },
    })
    const got = await live('1.2.3')
    expect(got.source).toBe('live')
    expect(urls[0]).toMatch(/\/1\.2\.3\.json$/)

    const down = createApiCatalogueProvider({
      live: true,
      fetch: async () => new Response('nope', { status: 503 }),
    })
    const fallback = await down('1.2.3')
    expect(fallback.source).toBe('bundled')
    expect(fallback.note).toContain('503')

    const off = createApiCatalogueProvider({ live: false, fetch: async () => new Response('{}') })
    expect((await off(null)).note).toContain('turned off')
  })

  it('treats a document that is not a catalogue as a failed read', async () => {
    const odd = createApiCatalogueProvider({
      live: true,
      fetch: async () => new Response(JSON.stringify({ hello: 1 })),
    })
    expect((await odd(null)).source).toBe('bundled')
  })
})

describe('api_search / api_describe / capability_describe', () => {
  it('finds a method by what an operator would say, with tier and kind', async () => {
    const { ctx } = gatedHub({})
    const out = JSON.stringify(await apiSearch(ctx, { query: 'accessory child hidden' }))
    expect(out).toContain(MUTATION)
    expect(out).toContain('"tier":"admin"')
    expect(out).toContain('docs_read')
  })

  it('describes one method with its input schema, and refuses a path that is not there', async () => {
    const { ctx } = gatedHub({})
    const out = JSON.stringify(await apiDescribe(ctx, MUTATION))
    expect(out).toContain('"kind":"mutation"')
    expect(out).toContain('"deviceId"')
    expect(await apiDescribe(ctx, 'devices.imagined')).toMatchObject({ status: 'not-found' })
  })

  it('names who provides a capability on THIS hub, and says unknown (not none) when the registry cannot be read', async () => {
    const ok = gatedHub({ 'capabilities.getCapability': { providers: ['addon-accessories'] } })
    expect(await capabilityDescribe(ok.ctx, 'accessories')).toMatchObject({
      status: 'ok',
      providersOnThisHub: ['addon-accessories'],
    })
    const down = gatedHub({})
    const unknown = await capabilityDescribe(down.ctx, 'accessories')
    expect(unknown).toMatchObject({ status: 'ok' })
    expect(JSON.stringify(unknown)).toContain('"unknown"')
    expect(await capabilityDescribe(down.ctx, 'no-such-cap')).toMatchObject({
      status: 'not-found',
    })
  })
})

describe('api_call', () => {
  it('runs a query at once through the hub and returns its answer', async () => {
    const { ctx, calls } = gatedHub({ [QUERY]: [{ id: 'a1' }] })
    const out = await apiCall(ctx, { path: QUERY, input: {} }, undefined)
    expect(out).toMatchObject({ status: 'ok', result: [{ id: 'a1' }] })
    expect(nonStatusCalls(calls)).toEqual([{ method: 'GET', path: QUERY, input: {} }])
  })

  it('never calls a mutation on the first call: a preview with the method, the input and a token', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const out = await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, undefined)
    const dry = dryRunOf(out)
    expect(dry.token).toBeDefined()
    expect(JSON.stringify(dry.describe)).toContain(MUTATION)
    expect(JSON.stringify(dry.describe)).toContain('"childId":6')
    expect(writes(calls)).toEqual([])
  })

  it('executes the mutation once with the token and the SAME input, and the token is single-use', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const token = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, undefined),
    ).token
    const done = await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, token)
    expect(done).toMatchObject({ status: 'executed' })
    expect(writes(calls)).toEqual([{ method: 'POST', path: MUTATION, input: MUTATION_INPUT }])
    const again = await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, token)
    expect(again).toMatchObject({ status: 'refused' })
    expect(writes(calls)).toHaveLength(1)
  })

  it('refuses a token presented with a different input, and does not write', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const token = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, undefined),
    ).token
    const out = await apiCall(
      ctx,
      { path: MUTATION, input: { ...MUTATION_INPUT, hidden: false } },
      token,
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(writes(calls)).toEqual([])
  })

  it('refuses a path that is not in the catalogue, before any call', async () => {
    const { ctx, calls } = gatedHub({})
    const out = await apiCall(ctx, { path: 'devices.imagined', input: {} }, undefined)
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('api_search')
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('refuses an input that carries a secret field, never echoing the value', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const out = await apiCall(
      ctx,
      { path: MUTATION, input: { ...MUTATION_INPUT, cfg: { apiKey: 'sk-live-123' } } },
      undefined,
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('cfg.apiKey')
    expect(JSON.stringify(out)).not.toContain('sk-live-123')
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('refuses the destructive denylist, naming the curated tool or saying operator-only', async () => {
    const { ctx, calls } = gatedHub({})
    const uninstall = await apiCall(ctx, { path: 'addons.uninstallPackage', input: {} }, undefined)
    expect(uninstall).toMatchObject({ status: 'refused', useInstead: 'configure_addon_uninstall' })
    const restore = await apiCall(ctx, { path: 'backup.restore', input: {} }, undefined)
    expect(restore).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(restore)).toContain('operator-only')
    const deleteUser = await apiCall(
      ctx,
      { path: 'userManagement.deleteUser', input: {} },
      undefined,
    )
    expect(deleteUser).toMatchObject({ status: 'refused' })
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('refuses a subscription', async () => {
    const { ctx } = gatedHub({})
    expect(await apiCall(ctx, { path: 'toast.onToast', input: {} }, undefined)).toMatchObject({
      status: 'refused',
    })
  })

  it('answers no-session without a hub login', async () => {
    expect(await apiCall(noSessionContext(), { path: QUERY, input: {} }, undefined)).toMatchObject({
      status: 'no-session',
    })
  })
})

describe('the server instructions', () => {
  it('say: curated tools first, then api_search, api_describe, api_call, and always ground on the docs', () => {
    expect(SERVER_INSTRUCTIONS).toContain('api_search')
    expect(SERVER_INSTRUCTIONS).toContain('api_describe')
    expect(SERVER_INSTRUCTIONS).toContain('api_call')
    expect(SERVER_INSTRUCTIONS).toContain('Prefer the curated tools')
    expect(SERVER_INSTRUCTIONS).toContain('docs_search')
  })
})
