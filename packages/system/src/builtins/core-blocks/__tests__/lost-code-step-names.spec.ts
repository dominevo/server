import {
  type AutomationRecipe,
  AutomationTemplatePayloadSchema,
  capUnitResolver,
  codeFingerprint,
  generateAutomationBlock,
  ALL_CAPABILITY_DEFINITIONS,
  type CoreBlock,
  instanceCodeHash,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { automationTemplateInstancesOver } from '../automation-template-instances.js'
import { CoreBlockStore } from '../core-block-store.js'
import { recipeRepointed, recipeWithoutDevice } from '../recipe-device-refs.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { coreBlockRecordsHarness, recordingLogger } from './fixtures.js'

/**
 * A stored block may hold a "Run code" step that names a part of the engine its own old text still
 * has: it runs, and written again it would not (D1305). A person who saves it is warned; what
 * rewrites blocks with nobody watching leaves such a block as it is, says why, and goes on. A block
 * that already has today's text has lost the names already: it is rewritten like any other.
 */
const units = capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
const LOST = 'await readField(1)'

/** What an earlier generator wrote: the same recipe under another text. */
function stored(recipe: AutomationRecipe): CoreBlock {
  const code = `const AUTOMATION_RECIPE = ${JSON.stringify(recipe, null, 2)} as const
export default function block(ctx) { /* the engine, as an earlier generator wrote it */ }
`
  return {
    id: 'b1',
    name: 'old',
    code,
    generatedHash: codeFingerprint(code),
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'running',
    lastChangedAt: 1,
  }
}

/** What today's generator wrote, saved by a person in spite of the warning. */
function storedToday(recipe: AutomationRecipe): CoreBlock {
  const code = generateAutomationBlock({ name: 'old', recipe })
  return { ...stored(recipe), code, generatedHash: codeFingerprint(code) }
}

const command = {
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids: [7] },
  actionId: 'switch.on',
}

describe('a stored block whose code step names what a new one cannot reach', () => {
  const recipe: AutomationRecipe = {
    when: { kind: 'manual' },
    actions: [command, { kind: 'code', code: LOST }],
  }

  it('gets no fingerprint at start, and the log names it with the reason; on today’s text it gets one', async () => {
    const log = recordingLogger()
    let n = 0
    const { store, records } = await coreBlockRecordsHarness(log.logger, {
      newId: () => `b${(n += 1)}`,
    })
    await store.load()
    const plain: AutomationRecipe = { when: { kind: 'manual' }, actions: [command] }
    const of = (name: string, written: AutomationRecipe) =>
      store.create(
        { name, code: generateAutomationBlock({ name, recipe: written }), enabled: true },
        'u',
      )
    await store.create({ name: 'old', code: stored(recipe).code, enabled: true }, 'u')
    // a person may save it: it is what the generator writes, and it has its fingerprint
    expect((await of('suspected', recipe)).generatedHash).toBeDefined()
    await of('fine', plain)
    const renamed = generateAutomationBlock({ name: 'other', recipe: plain })
    await store.create({ name: 'edited', code: renamed, enabled: true }, 'u')
    await store.create({ name: 'script', code: 'export default () => {}', enabled: true }, 'u')
    const kind = records.kind(coreBlocksRecordKinds.blocks)
    for (const row of (await kind.query({ limit: 10 })).records) {
      const { generatedHash: _drop, ...block } = row.data.block
      await kind.put({ id: row.id, data: { ...row.data, block } })
    }
    const reloaded = new CoreBlockStore({ blocks: kind, logger: log.logger })
    await reloaded.load()

    const stamped = reloaded.list().filter((b) => b.generatedHash !== undefined)
    expect(stamped.map((b) => b.name).toSorted()).toEqual(['fine', 'suspected'])
    const said = log.lines.filter((l) => l.message.startsWith('core block left without'))
    expect(said.map((l) => l.extras?.meta)).toEqual([
      {
        blockId: 'b1',
        reason: expect.stringContaining('step 2 ("Run code") seems to use "readField"'),
      },
      { blockId: 'b4', reason: expect.stringContaining('not what the generator writes') },
    ])
  })

  it('is kept when a device it commands is deleted, with the reason', () => {
    const removal = recipeWithoutDevice({ kind: 'recipe', block: stored(recipe), recipe }, 7, units)
    expect(removal).toMatchObject({ kind: 'kept', why: 'unreadable' })
    expect(removal.kind === 'kept' && removal.detail).toContain('"readField"')
  })

  it('on today’s text, loses the deleted device like any other', () => {
    const removal = recipeWithoutDevice(
      { kind: 'recipe', block: storedToday(recipe), recipe },
      7,
      units,
    )
    expect(removal).toMatchObject({ kind: 'rewrite', stillNames: false })
  })

  it('is kept when a device it commands is replaced, with the reason', async () => {
    const plan = await recipeRepointed(
      { kind: 'recipe', block: stored(recipe), recipe },
      7,
      8,
      async () => null,
      units,
    )
    expect(plan).toMatchObject({ kind: 'cannot', why: 'unreadable' })
    expect(plan.kind === 'cannot' && plan.detail).toContain('"readField"')
  })

  it('on today’s text, follows the replaced device', async () => {
    const plan = await recipeRepointed(
      { kind: 'recipe', block: storedToday(recipe), recipe },
      7,
      8,
      async () => null,
      units,
    )
    const next: AutomationRecipe = {
      ...recipe,
      actions: [
        { ...command, target: { kind: 'devices', ids: [8] } },
        { kind: 'code', code: LOST },
      ],
    }
    expect(plan).toEqual({
      kind: 'rewrite',
      code: generateAutomationBlock({ name: 'old', recipe: next }),
    })
  })

  it('on today’s text, follows its template', async () => {
    const instance = storedToday({ ...recipe, template: { templateId: 't1', values: {} } })
    const saved: string[] = []
    const instances = automationTemplateInstancesOver({
      blocks: () => [instance],
      saveCode: async (_id, code) => void saved.push(code),
      logger: recordingLogger().logger,
    })
    const payload = AutomationTemplatePayloadSchema.parse({
      version: 1,
      body: { ...recipe, actions: [{ kind: 'wait', seconds: 42 }, ...recipe.actions] },
      inputs: [],
      bindings: [],
    })
    expect(await instances.reexpand('t1', payload)).toMatchObject({ failed: 0, updated: 1 })
    expect(saved).toHaveLength(1)
    expect(saved[0]).toContain('"seconds": 42')
  })

  it('is left as it was when its template is saved, and the pass goes on', async () => {
    const payload = AutomationTemplatePayloadSchema.parse({
      version: 1,
      body: recipe,
      inputs: [],
      bindings: [],
    })
    const link = { templateId: 't1', values: {} }
    const codeHash = instanceCodeHash(stored({ ...recipe, template: link }).code)
    if (codeHash === null) throw new Error('setup: no literal')
    const instance = stored({ ...recipe, template: { ...link, codeHash } })
    const log = recordingLogger()
    const saved: string[] = []
    const instances = automationTemplateInstancesOver({
      blocks: () => [instance],
      saveCode: async (id) => void saved.push(id),
      logger: log.logger,
    })
    const result = await instances.reexpand('t1', payload)
    expect(result).toMatchObject({ failed: 1, updated: 0 })
    expect(saved).toEqual([])
    expect(JSON.stringify(log.lines)).toContain('readField')
  })
})
