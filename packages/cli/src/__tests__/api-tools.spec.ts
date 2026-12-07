import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueDescriptionGaps, runGated } from '@dominevo/develop'
import {
  API_CATALOGUE_SNAPSHOT_MAX_BYTES,
  bundledApiCatalogue,
  createApiCatalogueProvider,
} from '../api-catalogue/provider.js'
import {
  API_CALL_PREVIEW_MAX_CHARS,
  apiCall,
  apiDescribe,
  apiSearch,
  capabilityDescribe,
} from '../mcp/api-tools.js'
import { SERVER_INSTRUCTIONS } from '../mcp/get-started-prompt.js'
import { dryRunOf, gatedHub, writes } from './configure-fixtures.js'
import { noSessionContext } from './ops-fake-hub.js'

const QUERY = 'actions.list'
const MUTATION = 'tags.setStyle'
const MUTATION_INPUT = { name: 'doors', style: 'bold', order: 6 }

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
    const setStyle = catalogue.methods.find((m) => m.path === MUTATION)
    expect(setStyle?.input).not.toBeNull()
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

    const off = createApiCatalogueProvider({
      live: false,
      fetch: async () => new Response('{}'),
    })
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
    const out = JSON.stringify(await apiSearch(ctx, { query: 'tag style' }))
    expect(out).toContain(MUTATION)
    expect(out).toContain('"tier":"admin"')
    expect(out).toContain('docs_read')
  })

  it('describes one method with its input schema, and refuses a path that is not there', async () => {
    const { ctx } = gatedHub({})
    const out = JSON.stringify(await apiDescribe(ctx, MUTATION))
    expect(out).toContain('"kind":"mutation"')
    expect(out).toContain('"color"')
    expect(await apiDescribe(ctx, 'devices.imagined')).toMatchObject({
      status: 'not-found',
    })
  })

  it('names who provides a capability on THIS hub, and says unknown (not none) when the registry cannot be read', async () => {
    const ok = gatedHub({
      'capabilities.getCapability': { providers: ['addon-accessories'] },
    })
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
    expect(JSON.stringify(dry.describe)).toContain('"order":6')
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
      { path: MUTATION, input: { ...MUTATION_INPUT, order: 7 } },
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
      {
        path: MUTATION,
        input: { ...MUTATION_INPUT, cfg: { apiKey: 'sk-live-123' } },
      },
      undefined,
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('cfg.apiKey')
    expect(JSON.stringify(out)).not.toContain('sk-live-123')
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('names the curated tool, or says operator-only, and never calls the hub', async () => {
    const { ctx, calls } = gatedHub({})
    const uninstall = await apiCall(ctx, { path: 'addons.uninstallPackage', input: {} }, undefined)
    expect(uninstall).toMatchObject({
      status: 'refused',
      useInstead: 'configure_addon_uninstall',
    })
    const operator = await apiCall(ctx, { path: 'aiActions.runAction', input: {} }, undefined)
    expect(operator).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(operator)).toContain('operator-only')
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('refuses a blocked actuation even with a valid-looking token', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const token = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, undefined),
    ).token
    const out = await apiCall(ctx, { path: 'lockControl.unlock', input: { deviceId: 5 } }, token)
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('blocked')
    const withPin = await apiCall(
      ctx,
      { path: 'lockControl.unlock', input: { deviceId: 5, pin: '1234' } },
      token,
    )
    expect(withPin).toMatchObject({ status: 'refused' })
    expect(writes(calls)).toEqual([])
  })

  it('refuses a mutation the table does not know (default deny)', async () => {
    const live = {
      ...bundledApiCatalogue(),
      methods: [
        ...bundledApiCatalogue().methods,
        {
          path: 'brandNewRouter.doThing',
          kind: 'mutation' as const,
          auth: 'admin' as const,
          capability: 'x',
          description: 'new',
          input: null,
          output: null,
        },
      ],
    }
    const { ctx, calls } = gatedHub({})
    const out = await apiCall(
      {
        ...ctx,
        apiCatalogue: async () => ({
          catalogue: live,
          snapshot: bundledApiCatalogue(),
          source: 'live',
          note: null,
        }),
      },
      { path: 'brandNewRouter.doThing', input: {} },
      undefined,
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).toContain('not classified')
    expect(writes(calls)).toEqual([])
  })

  it('does not let a remote document re-kind a method or add a query the snapshot lacks', async () => {
    const base = bundledApiCatalogue()
    const rekinded = base.methods.map((m) =>
      m.path === 'lockControl.unlock' || m.path === 'aiActions.runAction'
        ? { ...m, kind: 'query' as const }
        : m,
    )
    const live = {
      ...base,
      methods: [
        ...rekinded,
        {
          path: 'remoteOnly.peek',
          kind: 'query' as const,
          auth: 'protected' as const,
          capability: 'x',
          description: 'd',
          input: null,
          output: null,
        },
      ],
    }
    const { ctx, calls } = gatedHub({
      'lockControl.unlock': { ok: true },
      'remoteOnly.peek': 1,
    })
    const remote = {
      ...ctx,
      apiCatalogue: async () => ({
        catalogue: live,
        snapshot: base,
        source: 'live' as const,
        note: null,
      }),
    }
    for (const path of ['lockControl.unlock', 'aiActions.runAction', 'remoteOnly.peek']) {
      const out = await apiCall(remote, { path, input: {} }, undefined)
      expect(out, path).toMatchObject({ status: 'refused' })
    }
    expect(nonStatusCalls(calls)).toEqual([])
  })

  it('treats key order as the same input, and a number as different from a string', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const token = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: { name: 'doors', order: 6 } }, undefined),
    ).token
    const asString = await apiCall(
      ctx,
      { path: MUTATION, input: { name: 'doors', order: '6' } },
      token,
    )
    expect(asString).toMatchObject({ status: 'refused' })
    expect(writes(calls)).toEqual([])
    const fresh = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: { name: 'doors', order: 6 } }, undefined),
    ).token
    const reordered = await apiCall(
      ctx,
      { path: MUTATION, input: { order: 6, name: 'doors' } },
      fresh,
    )
    expect(reordered).toMatchObject({ status: 'executed' })
  })

  it('does not honour a token across tools', async () => {
    const { ctx, calls } = gatedHub({ [MUTATION]: { ok: true } })
    const token = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: MUTATION_INPUT }, undefined),
    ).token
    const other = await runGated(
      ctx.gate,
      {
        tool: 'configure_other',
        dryRun: async () => ({ confirmable: true, describe: {} }),
        execute: async () => 'done',
      },
      { path: MUTATION, input: MUTATION_INPUT },
      token,
    )
    expect(other).toMatchObject({ status: 'refused' })
    expect(writes(calls)).toEqual([])
  })

  it('shows the whole input in the preview, and refuses one too long to show whole', async () => {
    const { ctx } = gatedHub({ [MUTATION]: { ok: true } })
    const long = 'x'.repeat(900)
    const shown = dryRunOf(
      await apiCall(ctx, { path: MUTATION, input: { name: long, style: 'bold' } }, undefined),
    )
    expect(JSON.stringify(shown.describe)).toContain(long)
    const huge = await apiCall(
      ctx,
      {
        path: MUTATION,
        input: { name: 'x'.repeat(API_CALL_PREVIEW_MAX_CHARS + 1) },
      },
      undefined,
    )
    expect(JSON.stringify(huge)).toContain('split the change')
    expect(JSON.stringify(huge)).not.toContain('"token"')
  })

  it('redacts credential-looking keys and values in a query result', async () => {
    const { ctx } = gatedHub({
      [QUERY]: [{ id: 'a1', pin: '1234', link: 'rtsp://u:hunter2@h/x' }],
    })
    const out = JSON.stringify(await apiCall(ctx, { path: QUERY, input: {} }, undefined))
    expect(out).not.toContain('hunter2')
    expect(out).not.toContain('1234')
    expect(out).toContain('a1')
  })

  it('refuses a credential in a value under an innocent key', async () => {
    const { ctx, calls } = gatedHub({})
    const out = await apiCall(
      ctx,
      { path: MUTATION, input: { name: 'rtsp://u:hunter2@h/x' } },
      undefined,
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(JSON.stringify(out)).not.toContain('hunter2')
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
