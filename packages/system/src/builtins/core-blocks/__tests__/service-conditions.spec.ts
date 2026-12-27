/**
 * Saving an automation that names a service value, through the REAL core-blocks addon: what cannot
 * be used is refused, and a service that does not answer now does not stop a save.
 */
import {
  AutomationRecipeSchema,
  defineService,
  describeService,
  generateAutomationBlock,
  type ICoreBlocksProvider,
  type ServiceIsLeaf,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSettingsStoreApi } from '../../device-manager/__tests__/settings-store-api.js'
import {
  makeAddonContext,
  providerOf,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { CoreBlocksAddon } from '../core-blocks.addon.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { recordingLogger } from './fixtures.js'

const TIDES = defineService({
  id: 'tides',
  name: 'Tides',
  icon: 'waves',
  item: { noun: 'Beach', owners: ['house', 'person'] },
  staleAfterMs: 3_600_000,
  values: [{ id: 'level', kind: 'number', quantity: 'length', label: 'Level', icon: 'waves' }],
})
const CALLER = { userId: 'admin', role: 'admin', isAdmin: true } as const
const NO_STEPS_ENGINE = {
  declareOwner: { mutate: async () => ({ bootId: 'b', snapshot: 'none', steps: [] }) },
  startMigration: { mutate: async () => ({ proceed: false, state: 'skipped', reason: null }) },
  finishMigration: { mutate: async () => ({ status: 'applied', error: null, rowsChanged: 0 }) },
}

function isCoreBlocksProvider(value: unknown): value is ICoreBlocksProvider {
  if (typeof value !== 'object' || value === null) return false
  return ['list', 'create', 'update'].every(
    (name) => typeof Reflect.get(value, name) === 'function',
  )
}

/** The code the visual editor sends, with `leaf` in the rules or in the guard of a step. */
function codeOf(leaf: ServiceIsLeaf, where: 'rules' | 'guard' = 'rules'): string {
  const button = {
    kind: 'command',
    target: { kind: 'devices', ids: [1] },
    actionId: 'button.press',
  }
  const recipe = AutomationRecipeSchema.parse({
    when: where === 'rules' ? leaf : { kind: 'manual' },
    actions: [where === 'rules' ? button : { ...button, if: leaf }],
  })
  return generateAutomationBlock({ name: 'Tide', recipe })
}
const at = (item: string): ServiceIsLeaf => ({
  kind: 'service-is',
  ref: { service: 'tides', item, value: 'level' },
  operator: 'gt',
  value: 2,
})

async function boot(answers = true) {
  const records = await makeRecordsAccessForOwner('core-blocks')
  await records.declare(coreBlocksRecordKinds)
  const { logger, lines } = recordingLogger()
  const store = await makeSettingsStoreApi()
  const ctx = makeAddonContext({
    id: 'core-blocks',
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
    records,
    api: {
      settingsStore: store.api,
      migrations: NO_STEPS_ENGINE,
      services: {
        describe: {
          query: async () => ({
            services: answers ? [describeService(TIDES)] : [],
            complete: answers,
            unavailable: [],
          }),
        },
        // asked as the house, the door lists the items of the house alone
        listItems: {
          query: async () => ({ items: [{ id: 'north', name: 'North', owner: 'house' }] }),
        },
      },
    },
  })
  const regs = registrationsOf(await new CoreBlocksAddon().initialize(ctx))
  const provider = providerOf(regs, 'core-blocks', isCoreBlocksProvider)
  const save = (code: string) =>
    provider.create({ block: { name: 'Tide', code, enabled: false }, caller: CALLER })
  return { provider, save, lines }
}

describe('an automation that names a service value', () => {
  it('is saved when the service offers it', async () => {
    const { provider, save } = await boot()
    const { block } = await save(codeOf(at('north')))
    await provider.update({ blockId: block.id, block: { name: 'Tide 2' }, caller: CALLER })
    expect((await provider.list({})).blocks.map((b) => b.name)).toEqual(['Tide 2'])
  })

  it('is refused when it names an item that is not of the house, in the rules or in a guard', async () => {
    const { provider, save } = await boot()
    for (const where of ['rules', 'guard'] as const) {
      await expect(save(codeOf(at('mine'), where))).rejects.toThrow(/the Beach chosen for "Tides"/)
    }
    const { block } = await save(codeOf(at('north')))
    await expect(
      provider.update({
        blockId: block.id,
        block: { code: codeOf(at('mine')) },
        caller: CALLER,
      }),
    ).rejects.toThrow(/cannot be used here/)
    expect((await provider.get({ blockId: block.id })).block?.code).toContain('north')
  })

  it('is named to whoever asks what reads that service', async () => {
    const { provider, save } = await boot()
    const { block } = await save(codeOf(at('north'), 'guard'))
    const named = { kind: 'automation', id: block.id, name: 'Tide', item: 'north' }
    const mentions = (service: string, callerAddonId?: string) =>
      Reflect.apply(provider.listServiceMentions, provider, [
        { service, ...(callerAddonId === undefined ? {} : { callerAddonId }) },
      ])
    expect(await mentions('tides', 'services')).toEqual({ mentions: [named], unread: [] })
    expect(await mentions('moon', 'services')).toEqual({ mentions: [], unread: [] })
    // a session has no stamp, and any other add-on its own
    for (const caller of [undefined, 'some-addon']) {
      await expect(mentions('tides', caller)).rejects.toThrow(/only the services door/)
    }
  })

  it('is saved while the service does not answer, and the log says it was not checked', async () => {
    const { save, lines } = await boot(false)
    await save(codeOf(at('mine')))
    expect(lines.some((line) => line.message.includes('without checking the service'))).toBe(true)
  })
})
