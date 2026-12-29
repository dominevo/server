/**
 * The conversion of the retired "Run for…" actions through the REAL core-blocks addon (D1315): the
 * rows move BEFORE the store loads them, a row that cannot move stops neither the others nor the
 * start, a failed read is made up for while the hub runs, and a page from before the upgrade is
 * told, not stored.
 */
import {
  type AddonContext,
  type CoreBlockInput,
  CoreBlockSchema,
  createRecordsAccess,
  type ICoreBlocksProvider,
  type RecordsAccess,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { makeSettingsStoreApi } from '../../device-manager/__tests__/settings-store-api.js'
import {
  makeAddonContext,
  providerOf,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { CoreBlocksAddon } from '../core-blocks.addon.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { recordingLogger } from './fixtures.js'
import { blockRow, oldCode, recipeOf, run, when } from './retired-code.js'

function isCoreBlocksProvider(value: unknown): value is ICoreBlocksProvider {
  if (typeof value !== 'object' || value === null) return false
  return ['list', 'create'].every((name) => typeof Reflect.get(value, name) === 'function')
}

type AddonSettings = NonNullable<AddonContext['settings']>

const CALLER = { userId: 'admin', role: 'admin', isAdmin: true } as const
const GOOD = oldCode('Good', { when, actions: [run([4], 5)] })
/** Its wait has no value to read in an automation: the generator refuses it. */
const BAD = oldCode('Bad', {
  when,
  actions: [run([4], 5), { kind: 'wait', seconds: { $var: 'score' } }],
})
const MOVED = { actions: [{ actionId: 'switch.on', onFor: { seconds: 300 } }] }

/** An engine that judges the catalogue and finds nothing to run: the migrations have their own specs. */
const NO_STEPS_ENGINE = {
  declareOwner: { mutate: async () => ({ bootId: 'b', snapshot: 'none', steps: [] }) },
  startMigration: { mutate: async () => ({ proceed: false, state: 'skipped', reason: null }) },
  finishMigration: { mutate: async () => ({ status: 'applied', error: null, rowsChanged: 0 }) },
}

/** Nobody reads a device or an addon setting here. */
const NO_SETTINGS: AddonSettings = {
  readAddonStore: async () => ({}),
  writeAddonStore: async () => undefined,
  readDeviceStore: async () => ({}),
  readDeviceStoreBatch: async () => new Map(),
  listDeviceStoreIds: async () => [],
  writeDeviceStore: async () => undefined,
  clearDeviceStore: async () => undefined,
  readDeviceRuntimeState: async () => ({}),
  writeDeviceRuntimeState: async () => undefined,
  clearDeviceRuntimeState: async () => undefined,
  getSection: async () => ({}),
  setSection: async () => undefined,
}

/** The records of the addon; with `busy`, the first read of the blocks fails and the next answer. */
async function recordsOf(busy: boolean): Promise<RecordsAccess> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const transport = world.transportFor('core-blocks')
  let toFail = busy
  const records = createRecordsAccess({
    owner: 'core-blocks',
    transport: {
      ...transport,
      query: async (q) => {
        if (toFail && q.kind === 'blocks') {
          toFail = false
          throw new Error('the file is busy')
        }
        return transport.query(q)
      },
    },
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  return records
}

async function boot(rows: Readonly<Record<string, string>>, busy = false) {
  const records = await recordsOf(busy)
  const blocks = records.kind(coreBlocksRecordKinds.blocks)
  for (const [id, code] of Object.entries(rows)) {
    const row = blockRow(id, code)
    const block = CoreBlockSchema.parse({ ...row.block, id, status: 'stopped', lastChangedAt: 1 })
    await blocks.put({ id, data: { ...row, block } })
  }
  const { logger, lines } = recordingLogger()
  const store = await makeSettingsStoreApi()
  const ctx = makeAddonContext({
    id: 'core-blocks',
    logger,
    settings: NO_SETTINGS,
    records,
    api: { settingsStore: store.api, migrations: NO_STEPS_ENGINE },
  })
  const regs = registrationsOf(await new CoreBlocksAddon().initialize(ctx))
  const provider = providerOf(regs, 'core-blocks', isCoreBlocksProvider)
  const recipeAt = async (blockId: string) =>
    recipeOf((await provider.get({ blockId })).block?.code)
  return { provider, lines, recipeAt }
}

const input = (code: string): CoreBlockInput => ({ name: 'Mine', code, enabled: false })

describe('the retired "Run for" actions, at the start of the addon', () => {
  it('one automation that cannot move stops neither the others nor the start', async () => {
    const { provider, lines, recipeAt } = await boot({ 'a-bad': BAD, 'b-good': GOOD })
    expect((await provider.list({})).blocks.map(({ id }) => id).sort()).toEqual(['a-bad', 'b-good'])
    expect((await provider.get({ blockId: 'a-bad' })).block?.code).toBe(BAD)
    expect(await recipeAt('b-good')).toMatchObject(MOVED)
    const said = lines.filter((l) => l.level === 'warn' && l.extras?.meta?.['id'] === 'a-bad')
    expect(said).toHaveLength(1)
  })

  it('the rows are converted BEFORE the store loads them, not repaired after', async () => {
    const { lines } = await boot({ good: GOOD })
    const passes = lines.filter((l) => l.message.includes('became "Turn on"'))
    expect(passes.map((l) => l.extras?.meta?.['automations'])).toEqual([1])
  })

  it('a read that failed, followed by a load that worked, is made up for with no restart', async () => {
    const { recipeAt, lines } = await boot({ good: GOOD }, true)
    expect(lines.some((l) => l.message.includes('rows could not be read'))).toBe(true)
    await vi.waitFor(async () => expect(await recipeAt('good')).toMatchObject(MOVED), {
      timeout: 5_000,
    })
  })

  it('a page from before the upgrade cannot store the old action, and is told what to do', async () => {
    const { provider } = await boot({ good: GOOD })
    await expect(provider.create({ block: input(GOOD), caller: CALLER })).rejects.toThrow(
      /"Run for" is now "Turn on".*reload the page/,
    )
    await expect(
      provider.update({ blockId: 'good', block: { code: GOOD }, caller: CALLER }),
    ).rejects.toThrow(/"Run for" is now/)
    // code somebody writes is theirs: only a recipe is judged
    const script = "export const mine = 'timedRun.runForMinutes'\nexport default async () => {}\n"
    await expect(provider.create({ block: input(script), caller: CALLER })).resolves.toMatchObject({
      block: { code: script },
    })
  })
})
