import type { AddonContext, IServicesProvider, IServiceSourceProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createTestLogger } from '../../app-rules/__tests__/test-logger.js'
import {
  makeAddonContext,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { ServicesAddon } from '../services.addon.js'
import { serviceSourcesOf } from '../service-sources.js'
import { ADMIN, tidesSource } from './door-world.js'

function isServices(value: unknown): value is IServicesProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'readList') === 'function'
  )
}

const TIDES_ADDON = {
  manifest: { id: 'tides-addon', capabilities: [{ name: 'service-source' }] },
}

async function boot(
  roster: () => Promise<unknown>,
  registered: () => readonly (readonly [string, IServiceSourceProvider])[],
) {
  const { logger, lines } = createTestLogger()
  const base = makeAddonContext({
    id: 'services',
    logger,
    settings: {
      readAddonStore: async () => ({}),
      writeAddonStore: async () => undefined,
      readDeviceStoreBatch: async () => new Map(),
      listDeviceStoreIds: async () => [],
      readDeviceStore: async () => ({}),
      writeDeviceStore: async () => undefined,
      clearDeviceStore: async () => undefined,
      readDeviceRuntimeState: async () => ({}),
      writeDeviceRuntimeState: async () => undefined,
      clearDeviceRuntimeState: async () => undefined,
      getSection: async () => ({}),
      setSection: async () => undefined,
    },
    api: { addons: { list: { query: roster } } },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: { getCollectionEntries: () => registered(), getSingleton: () => null },
  })
  const [registration] = registrationsOf(await new ServicesAddon().initialize(ctx))
  if (registration === undefined || !isServices(registration.provider)) {
    throw new Error('the addon did not register the services door')
  }
  return { capability: registration.capability.name, door: registration.provider, lines }
}

describe('the services addon', () => {
  it('serves what the registered sources offer', async () => {
    const { capability, door } = await boot(
      async () => [TIDES_ADDON],
      () => [['tides-addon', tidesSource()]],
    )
    expect(capability).toBe('services')
    const catalog = await door.describe({ caller: ADMIN })
    expect(catalog.services.map(({ id }) => id)).toEqual(['tides'])
    expect(catalog.unavailable).toEqual([])
  })

  it('names an installed addon that is not running, also when the roster is unreadable later', async () => {
    let down = false
    const { door, lines } = await boot(
      async () => {
        if (down) throw new Error('roster down')
        return [TIDES_ADDON]
      },
      () => [],
    )
    expect((await door.describe({ caller: ADMIN })).unavailable).toEqual(['tides-addon'])
    down = true
    expect((await door.describe({ caller: ADMIN })).unavailable).toEqual(['tides-addon'])
    expect(lines('warn').join()).toContain('roster down')
  })
})

it('the roster and the sources are asked at the same time', async () => {
  const asked: string[] = []
  const answered: string[] = []
  const { door } = await boot(
    async () => {
      asked.push('roster')
      await new Promise((resolve) => setTimeout(resolve, 5))
      answered.push('roster')
      return [TIDES_ADDON]
    },
    () => {
      const tides = tidesSource()
      const provider = tidesSource({
        describe: async (input) => {
          asked.push(`describe, ${answered.length} answered`)
          return tides.describe(input)
        },
      })
      return [['tides-addon', provider]]
    },
  )
  expect((await door.describe({ caller: ADMIN })).complete).toBe(true)
  expect(asked.toSorted()).toEqual(['describe, 0 answered', 'roster'])
})

it('one addon is one source, and the hub’s own copy wins', () => {
  const hub = tidesSource()
  const agent = tidesSource()
  const sources = serviceSourcesOf([
    ['tides-addon@node-b', agent],
    ['tides-addon', hub],
  ])
  expect(sources).toHaveLength(1)
  expect(sources[0]?.provider).toBe(hub)
})
