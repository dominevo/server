import type { AddonContext, IAppRulesProvider, INotificationSourceProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  makeAddonContext,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { AppRulesAddon } from '../app-rules.addon.js'
import { createTestLogger } from './test-logger.js'

function isAppRules(value: unknown): value is IAppRulesProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'listSources') === 'function'
  )
}

const source: INotificationSourceProvider = {
  listKinds: async () => [],
  listRules: async () => ({ rules: [] }),
  saveRule: async () => ({ status: 'done' }),
  setRuleEnabled: async () => ({ status: 'done' }),
  deleteRule: async () => ({ status: 'done' }),
  testRule: async () => ({ status: 'done' }),
  removeUser: async () => ({ status: 'done' }),
}

async function boot(roster: () => Promise<unknown>, registered: () => readonly string[]) {
  const { logger, lines } = createTestLogger()
  const base = makeAddonContext({
    id: 'app-rules',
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
    api: {
      addons: { list: { query: roster } },
      userManagement: { listUsers: { query: async () => [] } },
    },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: {
      getCollection: () => registered().map(() => source),
      getCollectionEntries: () => registered().map((key) => [key, source] as const),
    },
  })
  const provider = registrationsOf(await new AppRulesAddon().initialize(ctx))
    .map((registration) => registration.provider)
    .find(isAppRules)
  if (provider === undefined) throw new Error('app-rules is not registered')
  return { provider, lines }
}

const ADMIN = { userId: 'root', isAdmin: true }

describe('app-rules: which addons offer rules', () => {
  it('an installed addon that is off is named unavailable, not left out', async () => {
    const roster = async () => [
      { manifest: { id: 'words', capabilities: [{ name: 'notification-source' }] } },
      { manifest: { id: 'off', capabilities: ['notification-source'] } },
      { manifest: { id: 'other', capabilities: [{ name: 'broker' }] } },
    ]
    const { provider } = await boot(roster, () => ['words'])
    expect((await provider.list({ caller: ADMIN })).sources).toEqual([
      { addonId: 'off', status: 'unavailable' },
      { addonId: 'words', status: 'ok' },
    ])
  })

  it('an addon that stops while the roster cannot be read is still named', async () => {
    let running: readonly string[] = ['words']
    const { provider, lines } = await boot(
      async () => {
        throw new Error('down')
      },
      () => running,
    )
    await provider.list({ caller: ADMIN })
    running = []
    expect((await provider.list({ caller: ADMIN })).sources).toEqual([
      { addonId: 'words', status: 'unavailable' },
    ])
    expect(lines('warn').filter((line) => line.includes('roster'))).toHaveLength(2)
  })
})
