import {
  ALL_CAPABILITY_DEFINITIONS,
  AutomationRecipeSchema,
  capUnitResolver,
  codeFingerprint,
  createRecordsAccess,
  generateAutomationBlock,
  LINKED_TRIGGER_TEMPLATE_ID,
  type RecordKindHandle,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { type CoreBlockRowBody, coreBlocksRecordKinds } from '../record-kinds.js'
import {
  convertStoredFountainRuns,
  convertStoredRetiredRuns,
  type LiveBlock,
  type RetiredRunsStores,
  RetiredRunsVoice,
} from '../timed-run/retired-runs-conversion.js'
import { recordingLogger } from './fixtures.js'
import { blockRow, oldCode, recipeOf, run, when } from './retired-code.js'

const NOW = 5_000
const SCORE = { $var: 'score' }
const units = capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
async function world() {
  const w = makeRecordsWorld()
  await w.provider.init()
  const transport = w.transportFor('core-blocks')
  const records = createRecordsAccess({ owner: 'core-blocks', transport, secrets: null })
  await records.declare(coreBlocksRecordKinds)
  const stores: RetiredRunsStores = {
    blocks: records.kind(coreBlocksRecordKinds.blocks),
    actions: records.kind(coreBlocksRecordKinds.actions),
    schedulers: records.kind(coreBlocksRecordKinds.schedulers),
    templates: records.kind(coreBlocksRecordKinds.templates),
  }
  /** A row as an earlier release wrote it: past the schema of today. */
  const seed = (kind: string, id: string, data: object) =>
    transport.put({ kind, record: { id, data: { ...data } } })
  const log = recordingLogger()
  const convert = (over: Partial<RetiredRunsStores> = {}) =>
    convertStoredRetiredRuns({
      stores: { ...stores, ...over },
      withBlocks: true,
      units,
      now: () => NOW,
      logger: log.logger,
    })
  const blockAt = async (id: string) => (await stores.blocks.get(id))?.data
  return { stores, seed, convert, log, blockAt }
}

const action = (steps: readonly object[]) => ({
  name: 'Porch',
  steps,
  tags: ['evening'],
  createdAt: 7,
  updatedAt: 100,
})

const refusing = <T>(kind: RecordKindHandle<T>): RecordKindHandle<T> =>
  Object.assign(Object.create(kind), {
    query: async () => {
      throw new Error('the file is busy')
    },
  })

describe('the stored "Run for" actions are converted once', () => {
  it('a generated automation: the step moves, the code is generated again, the rest survives', async () => {
    const w = await world()
    const code = oldCode('Porch', { when, actions: [run([4], 5)], keepTraces: 7 })
    await w.seed('blocks', 'b1', blockRow('Porch', code))

    const report = await w.convert()

    expect(report).toMatchObject({ automations: 1, links: 0, left: 0, blocksComplete: true })
    const row = await w.blockAt('b1')
    expect(row?.block).toMatchObject({ mark: 'kept', createdBy: 'test', updatedAt: NOW })
    expect(row?.updatedAt).toBe(NOW)
    expect(recipeOf(row?.block['code'])).toMatchObject({
      keepTraces: 7,
      actions: [
        {
          actionId: 'switch.on',
          target: { kind: 'devices', ids: [4] },
          onFor: { seconds: 300 },
        },
      ],
    })
    expect(row?.block['generatedHash']).toBe(codeFingerprint(String(row?.block['code'])))
    expect(w.log.lines.filter((l) => l.level === 'info')).toHaveLength(1)
  })

  it('a link: the time goes to its own input and it is counted as a link', async () => {
    const w = await world()
    const values = {
      target: 4,
      when: [when],
      action: { actionId: 'timedRun.runForSeconds', args: { duration: 45 } },
    }
    const code = oldCode('Link', {
      when,
      actions: [run([4], 45, 'Seconds')],
      template: { templateId: LINKED_TRIGGER_TEMPLATE_ID, values },
    })
    await w.seed('blocks', 'l1', blockRow('Link', code))

    expect(await w.convert()).toMatchObject({ links: 1, automations: 0, left: 0 })
    expect(recipeOf((await w.blockAt('l1'))?.block['code'])).toMatchObject({
      template: { values: { action: { actionId: 'switch.on' }, onFor: 45 } },
      actions: [{ actionId: 'switch.on', onFor: { seconds: 45 } }],
    })
  })

  it('a time bound to a value of the event moves too: such an automation ran, and keeps running', async () => {
    const w = await world()
    await w.seed('blocks', 'b1', blockRow('P', oldCode('P', { when, actions: [run([4], SCORE)] })))
    expect(await w.convert()).toMatchObject({ automations: 1, left: 0 })
    expect(recipeOf((await w.blockAt('b1'))?.block['code'])).toMatchObject({
      actions: [{ actionId: 'switch.on', onFor: { seconds: SCORE, unit: 'minutes' } }],
    })
  })

  it('a row that breaks the rewriting is left and named; the others move, and nothing throws', async () => {
    const w = await world()
    const bad = oldCode('Bad', { when, actions: [run([4], 5), { kind: 'wait', seconds: SCORE }] })
    await w.seed('blocks', 'a-bad', blockRow('Bad', bad))
    await w.seed('blocks', 'b-good', blockRow('G', oldCode('G', { when, actions: [run([4], 5)] })))
    await w.seed('actions', 'a1', action([run([4], 2)]))

    expect(await w.convert()).toMatchObject({
      automations: 1,
      actions: 1,
      left: 1,
      blocksComplete: true,
    })
    expect((await w.blockAt('a-bad'))?.block['code']).toBe(bad)
    const warned = w.log.lines.filter((l) => l.level === 'warn').map((l) => l.extras?.meta)
    expect(warned).toEqual([
      { which: 'blocks', id: 'a-bad', reason: expect.stringContaining('needs an action') },
    ])
  })

  it('a block stored before generated code was stamped moves when its text is the generator’s own', async () => {
    const w = await world()
    const code = oldCode('Porch', { when, actions: [run([4], 5)] })
    await w.seed('blocks', 'b1', blockRow('Porch', code, { generatedHash: undefined }))
    await w.seed('blocks', 'b2', blockRow('P', `${code}\n// mine\n`, { generatedHash: undefined }))
    expect(await w.convert()).toMatchObject({ automations: 1, left: 1 })
    expect((await w.blockAt('b1'))?.block['generatedHash']).toBeDefined()
  })

  it('code edited by hand is left byte for byte, and said', async () => {
    const w = await world()
    const edited = `${oldCode('Porch', { when, actions: [run([4], 5)] })}\n// mine\n`
    const script = "export default async () => { await go('timedRun.runForMinutes') }"
    await w.seed('blocks', 'b1', blockRow('Porch', edited, { generatedHash: 'other' }))
    await w.seed('blocks', 'b2', blockRow('Script', script, { generatedHash: undefined }))

    expect(await w.convert()).toMatchObject({ automations: 0, left: 2, blocksComplete: true })
    expect((await w.blockAt('b1'))?.block['code']).toBe(edited)
    expect((await w.blockAt('b1'))?.updatedAt).toBe(100)
    expect((await w.blockAt('b2'))?.block['code']).toBe(script)
    const warned = w.log.lines.filter((l) => l.level === 'warn').map((l) => l.extras?.meta?.['id'])
    expect(warned).toEqual(['b1', 'b2'])
  })

  it('actions, schedulers and templates move too, every other field as it was', async () => {
    const w = await world()
    await w.seed('actions', 'a1', action([run([4], 2)]))
    await w.seed('schedulers', 's1', {
      name: 'Evening',
      enabled: true,
      priority: 3,
      maxLateMs: 600_000,
      profiles: [
        {
          id: 'p',
          name: 'P',
          enabled: true,
          days: ['mon'],
          points: [
            { id: 'a', at: { kind: 'clock', hh: 8, mm: 0 }, mode: 'edge', steps: [run([4], 1)] },
          ],
        },
      ],
      createdAt: 7,
      updatedAt: 100,
    })
    await w.seed('templates', 't1', {
      kind: 'automation',
      name: 'Hall',
      payload: { version: 1, body: { when, actions: [run([4], 3)] }, inputs: [], mark: 'kept' },
      createdAt: 7,
      updatedAt: 100,
    })
    expect(await w.convert()).toMatchObject({ actions: 1, schedulers: 1, templates: 1, left: 0 })
    expect((await w.stores.actions.get('a1'))?.data).toMatchObject({
      name: 'Porch',
      tags: ['evening'],
      createdAt: 7,
      updatedAt: NOW,
      steps: [{ actionId: 'switch.on', onFor: { seconds: 120 } }],
    })
    expect((await w.stores.schedulers.get('s1'))?.data).toMatchObject({
      priority: 3,
      profiles: [{ points: [{ steps: [{ actionId: 'switch.on', onFor: { seconds: 60 } }] }] }],
    })
    expect((await w.stores.templates.get('t1'))?.data.payload).toMatchObject({
      mark: 'kept',
      body: { actions: [{ actionId: 'switch.on', onFor: { seconds: 180 } }] },
    })
  })

  it('a second pass writes nothing and says nothing', async () => {
    const w = await world()
    await w.seed(
      'blocks',
      'b1',
      blockRow('Porch', oldCode('Porch', { when, actions: [run([4], 5)] })),
    )
    await w.seed('actions', 'a1', action([run([4], 2)]))
    await w.convert()
    const revs = [(await w.stores.blocks.get('b1'))?.rev, (await w.stores.actions.get('a1'))?.rev]
    const lines = w.log.lines.length

    expect(await w.convert()).toMatchObject({ automations: 0, actions: 0, left: 0 })
    expect([
      (await w.stores.blocks.get('b1'))?.rev,
      (await w.stores.actions.get('a1'))?.rev,
    ]).toEqual(revs)
    expect(w.log.lines).toHaveLength(lines)
  })

  it('a kind whose read failed is not touched and the pass is not complete', async () => {
    const w = await world()
    const code = oldCode('Porch', { when, actions: [run([4], 5)] })
    await w.seed('blocks', 'b1', blockRow('Porch', code))
    await w.seed('actions', 'a1', action([run([4], 2)]))

    const report = await w.convert({ blocks: refusing(w.stores.blocks) })

    expect(report).toMatchObject({
      automations: 0,
      actions: 1,
      blocksComplete: false,
      rowsComplete: true,
    })
    expect((await w.blockAt('b1'))?.block['code']).toBe(code)
    expect(await w.convert()).toMatchObject({ automations: 1, blocksComplete: true })
  })

  it('a write that fails is tried again by the next pass, and said once in its own words', async () => {
    const w = await world()
    await w.seed('blocks', 'b1', blockRow('P', oldCode('P', { when, actions: [run([4], 5)] })))
    const voice = new RetiredRunsVoice(w.log.logger)
    const full: RecordKindHandle<CoreBlockRowBody> = Object.assign(Object.create(w.stores.blocks), {
      put: async () => {
        throw new Error('the disk is full')
      },
    })
    const pass = (blocks: RecordKindHandle<CoreBlockRowBody>) =>
      convertStoredRetiredRuns({
        stores: { ...w.stores, blocks },
        withBlocks: true,
        units,
        now: () => NOW,
        logger: w.log.logger,
        voice,
      })
    expect(await pass(full)).toMatchObject({ automations: 0, left: 0, blocksComplete: false })
    await pass(full)
    const warned = w.log.lines.filter((l) => l.level === 'warn')
    expect(warned.map((l) => l.message)).toEqual([expect.stringContaining('tried again')])
    expect(await pass(w.stores.blocks)).toMatchObject({ automations: 1, blocksComplete: true })
  })

  it('a second page that cannot be read converts nothing of the first', async () => {
    const w = await world()
    await w.seed('actions', 'a1', action([run([4], 2)]))
    let page = 0
    const halfRead = Object.assign(Object.create(w.stores.actions), {
      query: async (q: object) => {
        page += 1
        if (page > 1) throw new Error('the file is busy')
        return { ...(await w.stores.actions.query(q)), nextCursor: 'more' }
      },
    })
    expect(await w.convert({ actions: halfRead })).toMatchObject({
      actions: 0,
      rowsComplete: false,
    })
    expect((await w.stores.actions.get('a1'))?.data.updatedAt).toBe(100)
  })

  it('an edit that lands meanwhile is never written over', async () => {
    const w = await world()
    await w.seed('actions', 'a1', action([run([4], 2)]))
    const raced = Object.assign(Object.create(w.stores.actions), {
      query: async (q: object) => {
        const found = await w.stores.actions.query(q)
        await w.seed('actions', 'a1', { ...action([run([4], 9)]), name: 'Renamed' })
        return found
      },
    })
    expect(await w.convert({ actions: raced })).toMatchObject({ actions: 0, rowsComplete: false })
    expect((await w.stores.actions.get('a1'))?.data.name).toBe('Renamed')
  })
})

describe('the timed runs of a pet fountain name its pump', () => {
  const live = (id: string, code: string): LiveBlock => ({
    id,
    name: 'Porch',
    code,
    updatedAt: 100,
    generatedHash: codeFingerprint(code),
  })
  const timed = (id: number) =>
    generateAutomationBlock({
      name: 'Porch',
      recipe: AutomationRecipeSchema.parse({
        when,
        actions: [
          {
            kind: 'command',
            target: { kind: 'devices', ids: [id] },
            actionId: 'switch.on',
            onFor: { seconds: 60 },
          },
        ],
      }),
    })

  it('only the block of the fountain is saved, through the ordinary door', async () => {
    const w = await world()
    const saveCode = vi.fn(async (_id: string, _code: string, _readAt: number) => undefined)
    const deps = {
      blocks: () => [live('lamp', timed(4)), live('fountain', timed(9))],
      saveCode,
      stores: w.stores,
      schedulersChanged: async () => undefined,
      units,
      voice: new RetiredRunsVoice(w.log.logger),
      now: () => NOW,
      logger: w.log.logger,
    }
    expect(await convertStoredFountainRuns({ ...deps, fountainIds: async () => [9] })).toBe(true)
    expect(saveCode.mock.calls.map(([id, , readAt]) => [id, readAt])).toEqual([['fountain', 100]])
    expect(recipeOf(saveCode.mock.calls[0]?.[1])).toMatchObject({
      actions: [{ actionId: 'petFountain.pumpOn', onFor: { seconds: 60 } }],
    })
  })

  it('a registry that does not answer changes nothing', async () => {
    const w = await world()
    const saveCode = vi.fn(async () => undefined)
    await expect(
      convertStoredFountainRuns({
        fountainIds: async () => {
          throw new Error('not up yet')
        },
        blocks: () => [live('fountain', timed(9))],
        saveCode,
        stores: w.stores,
        schedulersChanged: async () => undefined,
        units,
        voice: new RetiredRunsVoice(w.log.logger),
        now: () => NOW,
        logger: w.log.logger,
      }),
    ).rejects.toThrow('not up yet')
    expect(saveCode).not.toHaveBeenCalled()
  })
})
