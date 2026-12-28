/**
 * The regeneration of template instances through the REAL core-blocks addon (planning#1686): the
 * first pass of the supervisor waits for it, and it never writes over a save it did not read.
 */
import {
  type AddonContext,
  AutomationTemplatePayloadSchema,
  builtinAutomationTemplate,
  type CoreBlock,
  CoreBlockSchema,
  generateAutomationBlock,
  type IClusterBroker,
  type ICoreBlocksProvider,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerValues,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSettingsStoreApi } from '../../device-manager/__tests__/settings-store-api.js'
import {
  makeAddonContext,
  providerOf,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { CoreBlocksAddon } from '../core-blocks.addon.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { TemplatesService } from '../templates-service.js'
import { recordingLogger } from './fixtures.js'

const CALLER = { userId: 'admin', role: 'admin', isAdmin: true } as const

function isCoreBlocksProvider(value: unknown): value is ICoreBlocksProvider {
  if (typeof value !== 'object' || value === null) return false
  return ['get', 'update', 'compile'].every((n) => typeof Reflect.get(value, n) === 'function')
}
const isTemplates = (value: unknown): value is TemplatesService => value instanceof TemplatesService

/** A link as an older release generated it: the shipped template of today writes other code. */
function olderLink(): CoreBlock {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('setup: linked-trigger is not shipped')
  const older = AutomationTemplatePayloadSchema.parse({
    ...payload,
    body: { ...payload.body, runMode: { mode: 'single' } },
  })
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    older,
    linkedTriggerValues({
      targetDeviceId: 2,
      action: 'on',
      sources: [{ kind: 'device-fired', deviceId: 1 }],
    }),
  )
  if (!made.ok) throw new Error('setup: the instance does not expand')
  return CoreBlockSchema.parse({
    id: 'link',
    name: 'Link',
    code: generateAutomationBlock({ name: 'Link', recipe: made.recipe }),
    enabled: true,
    createdBy: 'seed',
    createdAt: 10,
    updatedAt: 10,
    status: 'stopped',
    lastChangedAt: 10,
  })
}

/** An engine that judges the catalogue and finds nothing to run: the migrations have their own specs. */
const NO_STEPS_ENGINE = {
  declareOwner: { mutate: async () => ({ bootId: 'b', snapshot: 'none', steps: [] }) },
  startMigration: { mutate: async () => ({ proceed: false, state: 'skipped', reason: null }) },
  finishMigration: { mutate: async () => ({ status: 'applied', error: null, rowsChanged: 0 }) },
}

/** Notes what the process plane is asked, and never answers. */
function silentBroker(asked: string[]): IClusterBroker {
  return {
    nodeID: 'hub',
    call: (action) => {
      asked.push(action)
      return new Promise<never>(() => {})
    },
    waitForServices: async () => undefined,
    localBus: { on: () => undefined },
  }
}

const EMPTY_SETTINGS: NonNullable<AddonContext['settings']> = {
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
}

let running: CoreBlocksAddon | null = null

async function boot(asked: string[] | null) {
  const records = await makeRecordsAccessForOwner('core-blocks')
  await records.declare(coreBlocksRecordKinds)
  const block = olderLink()
  await records.kind(coreBlocksRecordKinds.blocks).put({
    id: block.id,
    data: { name: block.name, enabled: block.enabled, updatedAt: block.updatedAt, block },
  })
  const { logger, lines } = recordingLogger()
  const store = await makeSettingsStoreApi()
  const addon = new CoreBlocksAddon()
  running = addon
  const regs = registrationsOf(
    await addon.initialize(
      makeAddonContext({
        id: 'core-blocks',
        logger,
        settings: EMPTY_SETTINGS,
        records,
        api: { settingsStore: store.api, migrations: NO_STEPS_ENGINE },
        ...(asked === null
          ? {}
          : { kernel: { localNodeId: 'hub', cluster: { broker: silentBroker(asked) } } }),
      }),
    ),
  )
  return {
    lines,
    blocks: providerOf(regs, 'core-blocks', isCoreBlocksProvider),
    templates: providerOf(regs, 'template', isTemplates),
  }
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

afterEach(async () => {
  vi.restoreAllMocks()
  await running?.shutdown()
  running = null
})

describe('the start of the hub', () => {
  it('asks the process plane for nothing until the instances are regenerated', async () => {
    let landed = (): void => {}
    vi.spyOn(TemplatesService.prototype, 'reexpandBuiltinInstances').mockReturnValue(
      new Promise((resolve) => {
        landed = resolve
      }),
    )
    const asked: string[] = []
    await boot(asked)
    await turn()
    expect(asked).toEqual([])
    landed()
    await vi.waitFor(() => expect(asked).toEqual(['$process.list']), { interval: 1 })
  })
})

describe('a save made while its block is regenerated', () => {
  const MINE = 'export default () => { /* saved by the operator */ }'

  /** The addon up, with the regeneration under the control of the spec. */
  async function idle() {
    const atBoot = vi
      .spyOn(TemplatesService.prototype, 'reexpandBuiltinInstances')
      .mockResolvedValue(undefined)
    const world = await boot(null)
    atBoot.mockRestore()
    return world
  }
  const save = (blocks: ICoreBlocksProvider) =>
    blocks.update({ blockId: 'link', block: { code: MINE }, caller: CALLER })

  it('is kept when it came first: the regeneration is refused, and says so', async () => {
    const { blocks, templates, lines } = await idle()
    const saved = save(blocks)
    const regenerated = templates.reexpandBuiltinInstances()
    await Promise.all([saved, regenerated])
    expect((await blocks.get({ blockId: 'link' })).block?.code).toBe(MINE)
    const refused = lines.filter((l) => l.message.startsWith('core block write refused'))
    expect(refused.map((l) => l.extras?.meta?.['method'])).toEqual(['regenerate'])
  })

  it('is kept when the regeneration was already compiling', async () => {
    const { blocks, templates } = await idle()
    // Compiled once before, so the save itself has nothing to wait for.
    expect((await blocks.compile({ code: MINE })).ok).toBe(true)
    const regenerated = templates.reexpandBuiltinInstances()
    await turn()
    await Promise.all([save(blocks), regenerated])
    expect((await blocks.get({ blockId: 'link' })).block?.code).toBe(MINE)
  })
})
