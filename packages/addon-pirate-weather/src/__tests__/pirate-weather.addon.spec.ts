import {
  type AddonContext,
  type IIntegrationInstancesProvider,
  integrationInstancesCapability,
  type IWeatherForecastSourceProvider,
  makeInMemoryRecords,
  weatherForecastSourceCapability,
} from '@dominevo/types'
import { afterEach, expect, it, vi } from 'vitest'
import { PirateWeatherAddon } from '../pirate-weather.addon.js'

const KEY = 'invented-key-of-this-spec'
const POSITION = { latitude: 48.86, longitude: 2.29, timeZone: 'Europe/Paris' }

async function boot(status: () => number) {
  const calls: { url: string; key: string | null }[] = []
  vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), key: new Headers(init?.headers).get('apikey') })
    const body = status() === 200 ? { hourly: { data: [] }, daily: { data: [] } } : `no ${KEY}`
    return Promise.resolve(new Response(JSON.stringify(body), { status: status() }))
  })
  const log = vi.fn()
  const logger = {
    debug: log,
    info: log,
    warn: log,
    error: log,
    child: () => logger,
    withTags: () => logger,
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- documented type boundary: the parts of the context this addon reads
  const ctx = {
    id: 'pirate-weather',
    logger,
    records: makeInMemoryRecords('pirate-weather').records,
    settings: {
      readAddonStore: async () => ({}),
      readAddonStoreResult: async () => ({ kind: 'value', value: {} }),
      writeAddonStore: async () => undefined,
    },
    eventBus: { emit: vi.fn(), subscribe: () => () => undefined },
    kernel: { localNodeId: 'hub' },
    api: {
      integrations: {
        listByAddon: { query: async () => [] },
        adoptInstanceRows: { mutate: async () => ({ created: 0, updated: 0, conflicts: [] }) },
      },
    },
  } as unknown as AddonContext
  const result = await new PirateWeatherAddon().initialize(ctx)
  const registrations = result && 'providers' in result ? (result.providers ?? []) : []
  const providerOf = (name: string) =>
    registrations.find((r) => r.capability.name === name)?.provider
  return {
    calls,
    log,
    instances: providerOf(integrationInstancesCapability.name) as IIntegrationInstancesProvider,
    source: providerOf(weatherForecastSourceCapability.name) as IWeatherForecastSourceProvider,
  }
}

afterEach(() => vi.unstubAllGlobals())

it('an account becomes a source, its key is a password nobody reads back, and a new key counts at once', async () => {
  const { instances, source, calls, log } = await boot(() => 200)
  const form = JSON.stringify(await instances.instanceFormSchema({ id: null }))
  expect(form).toMatch(/"type":"password","key":"apiKey"/)
  const created = await instances.createInstance({ name: 'Mine', values: {} })
  const [blank] = await source.listSources()
  expect(blank).toMatchObject({ id: created.id, name: 'Mine', blocked: 'key-missing' })

  await instances.updateInstance({ id: created.id, values: { apiKey: KEY } })
  expect((await source.listSources())[0]?.blocked).toBeNull()
  expect((await source.getForecast({ sourceId: created.id, position: POSITION })).ok).toBe(true)
  expect(calls.map((c) => c.key)).toEqual([KEY])
  const shown = JSON.stringify([
    await instances.listInstances({}),
    await instances.getInstance({ id: created.id }),
  ])
  expect(shown).not.toContain(KEY)
  expect(JSON.stringify(log.mock.calls)).not.toContain(KEY)
})

it('the test asks for a landmark, falls back to the stored key, and repeats nothing the service said', async () => {
  let status = 200
  const { instances, calls } = await boot(() => status)
  const { id } = await instances.createInstance({ name: 'Mine', values: { apiKey: KEY } })
  expect((await instances.testInstance?.({ id, values: {} }))?.success).toBe(true)
  expect(calls[0]?.key).toBe(KEY)
  expect(calls[0]?.url).toContain('/51.48,0?')
  status = 401
  const refused = await instances.testInstance?.({ id, values: {} })
  expect(refused).toMatchObject({ success: false, status: 'rejected' })
  expect(JSON.stringify(refused)).not.toContain(KEY)
})
