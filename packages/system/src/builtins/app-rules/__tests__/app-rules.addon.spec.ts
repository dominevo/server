import type { AddonContext, IAppRulesProvider, INotificationSourceProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  makeAddonContext,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { AppRulesAddon } from '../app-rules.addon.js'
import { targetsHub, type TargetsHub } from '../../shared/__tests__/targets-hub.js'
import { kind, rule } from './door-world.js'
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

async function boot(
  roster: () => Promise<unknown>,
  registered: () => readonly string[],
  provider: INotificationSourceProvider = source,
  targets: TargetsHub = targetsHub([]),
) {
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
      ...targets.api,
      addons: { list: { query: roster } },
      userManagement: { listUsers: { query: async () => [] } },
    },
  })
  const ctx: AddonContext = Object.assign(base, {
    capabilities: {
      getCollection: () => registered().map(() => provider),
      getCollectionEntries: () => registered().map((key) => [key, provider] as const),
    },
  })
  const door = registrationsOf(await new AppRulesAddon().initialize(ctx))
    .map((registration) => registration.provider)
    .find(isAppRules)
  if (door === undefined) throw new Error('app-rules is not registered')
  return { provider: door, lines }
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

describe('app-rules: a target whose addon is installed and not running', () => {
  const targets = targetsHub([
    { id: 'phone', name: 'Phone', kind: 'push', addonId: 'apps', enabled: false },
    { id: 'chat', name: 'Chat', kind: 'chat', addonId: 'chats', enabled: true },
  ])
  const named: INotificationSourceProvider = {
    ...source,
    listKinds: async () => [kind()],
    listRules: async () => ({
      rules: [rule('r', 'root', { targets: { kind: 'ids', ids: ['phone', 'chat'] } })],
    }),
  }
  const roster = async () => [
    ...(await targets.api.addons.list.query({})),
    { manifest: { id: 'words', capabilities: ['notification-source'] } },
  ]

  it('is not called gone, and the form offers the others', async () => {
    const { provider } = await boot(roster, () => ['words'], named, targets)
    const known = async () => (await provider.list({ caller: ADMIN })).rules[0]?.knownTargets
    const offered = async () => (await provider.listSources({ caller: ADMIN })).targetOptions
    expect((await known())?.map((target) => target.id)).toEqual(['phone', 'chat'])
    targets.stopped = ['chats']
    expect(await known()).toBeUndefined()
    expect((await offered())?.map((option) => option.id)).toEqual(['phone'])
    targets.stopped = []
    targets.targets = targets.targets.filter((target) => target.id !== 'chat')
    expect((await known())?.map((target) => target.id)).toEqual(['phone'])
    expect(await offered()).toHaveLength(1)
  })

  it('takes no form from the reader of a house rule; an addon that runs and is silent does', async () => {
    const readable: INotificationSourceProvider = {
      ...named,
      listKinds: async () => [kind({ houseRules: 'readable', level: 'admin' })],
    }
    const { provider } = await boot(roster, () => ['words'], readable, targets)
    const reader = { userId: 'anna', isAdmin: false, features: ['study.view'] }
    const fields = async () =>
      (await provider.listSources({ caller: reader })).sources[0]?.kinds[0]?.form.sections.length
    expect(await fields()).toBe(1)
    targets.stopped = ['chats']
    expect(await fields()).toBe(1)
    targets.stopped = []
    targets.silent = ['chats']
    expect(await fields()).toBe(0)
    targets.silent = []
  })
})
