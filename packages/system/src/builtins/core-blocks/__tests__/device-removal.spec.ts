import {
  builtinAutomationTemplate,
  COMPOSED_DEVICE_STABLE_ID_PREFIX,
  type Composition,
  type CoreBlock,
  createRecordsAccess,
  generateAutomationBlock,
  type IDeviceRemovalHookProvider,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  type LinkedTriggerSource,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  linkedTriggerParamsOf,
  linkedTriggerValues,
  readRecipeLiteral,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import {
  type ComposedDeviceStore,
  createCoreBlocksRemovalHook,
  memoryComposedDevices,
  recordsComposedDevices,
} from '../device-removal.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { type RecordingLogger, recordingLogger } from './fixtures.js'
import type { SchedulerDevices } from '../scheduler/scheduler-devices.js'

const noSchedulers: SchedulerDevices = {
  naming: async () => [],
  countByDevice: async () => new Map(),
  repoint: async () => [],
  drop: async () => [],
}

function block(id: string, name: string, code: string): CoreBlock {
  return {
    id,
    name,
    code,
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'running',
    lastChangedAt: 1,
  }
}

function motion(deviceId: number): LinkedTriggerSource {
  return {
    kind: 'device-becomes',
    deviceId,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  }
}

function trigger(id: string, target: number, sources: readonly LinkedTriggerSource[]): CoreBlock {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('setup: no linked-trigger built-in')
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    payload,
    linkedTriggerValues({
      targetDeviceId: target,
      action: 'on',
      sources: [...sources],
    }),
  )
  if (!made.ok) throw new Error('setup: the trigger does not expand')
  const name = `trigger ${id}`
  return block(id, name, generateAutomationBlock({ name, recipe: made.recipe }))
}

/** A remote's button press (`button.press` on a target), the generic form with a vocabulary action. */
function remotePress(id: string, target: number, remote: number): CoreBlock {
  const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
  if (payload === undefined) throw new Error('setup: no linked-trigger built-in')
  const made = instantiateAutomationTemplate(
    LINKED_TRIGGER_TEMPLATE_ID,
    payload,
    linkedTriggerActionValues({
      targetDeviceId: target,
      action: { actionId: 'button.press' },
      sources: [
        {
          kind: 'device-fired',
          deviceId: remote,
          sourceIds: ['VOLUME_UP'],
          eventIds: ['PRESS_SHORT'],
        },
      ],
    }),
  )
  if (!made.ok) throw new Error('setup: the trigger does not expand')
  const name = `remote ${id}`
  return block(id, name, generateAutomationBlock({ name, recipe: made.recipe }))
}

interface RemovalWorld {
  readonly hook: IDeviceRemovalHookProvider
  readonly removed: string[]
  readonly retired: string[]
  readonly saved: Map<string, string>
  /** Every stored composition the hook asked to rewrite, by block id. */
  readonly rewritten: Map<string, Composition>
  readonly composed: ComposedDeviceStore
  readonly log: RecordingLogger
  readonly blocks: CoreBlock[]
  /** Makes the next `removeBlock` delete the block and then fail, as a half-done delete would. */
  failNextRemove(): void
}

function world(
  initial: CoreBlock[],
  mapping: Map<number, string> = new Map(),
  all: CoreBlock[] = [...initial],
): RemovalWorld {
  const blocks = all
  const removed: string[] = []
  const retired: string[] = []
  const saved = new Map<string, string>()
  const rewritten = new Map<string, Composition>()
  const composed = memoryComposedDevices(mapping)
  const log = recordingLogger()
  let failing = false
  const hook = createCoreBlocksRemovalHook({
    blocks: () => blocks,
    composed,
    removeBlock: async (blockId) => {
      removed.push(blockId)
      const at = blocks.findIndex((b) => b.id === blockId)
      if (at >= 0) blocks.splice(at, 1)
      if (failing) {
        failing = false
        throw new Error('claims not released')
      }
    },
    retireClaims: async (blockId) => {
      retired.push(blockId)
    },
    saveCode: async (blockId, code) => {
      saved.set(blockId, code)
      const at = blocks.findIndex((b) => b.id === blockId)
      const current = blocks[at]
      if (current !== undefined) blocks[at] = { ...current, code }
    },
    refOfDevice: async (id) => ({ addonId: 'x', stableId: `d${id}` }),
    checkComposition: async () => {},
    rewriteComposition: async (found, composition) => {
      rewritten.set(found.id, composition)
    },
    actions: { repointStepDevices: async () => [], repointLinks: async () => null },
    schedulers: noSchedulers,
    templatePayload: async () => null,
    logger: log.logger,
  })
  return {
    hook,
    removed,
    retired,
    saved,
    rewritten,
    composed,
    log,
    blocks,
    failNextRemove: () => {
      failing = true
    },
  }
}

const INPUT = { deviceId: 32, deletedAt: 1, providerAddonId: 'x' }
const COMPOSED_INPUT = {
  deviceId: 32,
  deletedAt: 1,
  providerAddonId: 'composer',
}
const COMPOSED_ROW = [{ id: 32, stableId: `${COMPOSED_DEVICE_STABLE_ID_PREFIX}comp-1` }]

describe('core-blocks device-removal-hook', () => {
  it('retires the composition that owns the deleted device, through the delete path', async () => {
    const w = world([block('comp-1', 'Composition', 'export default () => {}')])
    await w.composed.learn([{ id: 32, stableId: `${COMPOSED_DEVICE_STABLE_ID_PREFIX}comp-1` }])
    const result = await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual(['comp-1'])
    expect(result.counts['compositions']).toBe(1)
    expect(
      w.log.lines.some((l) => l.extras?.tags?.deviceId === 32 && l.message.includes('retired')),
    ).toBe(true)
    // Idempotent: a second run finds nothing.
    const again = await w.hook.onDeviceRemoved(INPUT)
    expect(again.counts['compositions']).toBe(0)
    expect(w.removed).toEqual(['comp-1'])
  })

  it('deletes a trigger whose only target is the deleted device', async () => {
    const w = world([trigger('t1', 32, [motion(8)]), trigger('t2', 5, [motion(8)])])
    const result = await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual(['t1'])
    expect(result.counts['automations-deleted']).toBe(1)
  })

  it('deletes a trigger whose only source is the deleted device', async () => {
    const w = world([trigger('t1', 5, [motion(32)])])
    await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual(['t1'])
  })

  it('keeps a multi-source trigger and drops only the dead source', async () => {
    const w = world([trigger('t1', 5, [motion(32), motion(8)])])
    const result = await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual([])
    expect(result.counts['automations-unlinked']).toBe(1)
    const read = readRecipeLiteral(w.saved.get('t1') ?? '')
    if (read.status !== 'recipe') throw new Error('no recipe saved')
    const params = linkedTriggerParamsOf(read.recipe.template?.values ?? {})
    expect(params?.sources.map((s) => (s.kind === 'detection' ? -1 : s.deviceId))).toEqual([8])
    // Idempotent: nothing references 32 any more.
    const again = await w.hook.onDeviceRemoved(INPUT)
    expect(again.counts['automations-unlinked']).toBe(0)
  })

  it('leaves unrelated blocks alone', async () => {
    const w = world([trigger('t1', 5, [motion(8)]), block('c', 'code', 'export default 1')])
    await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual([])
    expect(w.saved.size).toBe(0)
  })

  it('a tombstone processed BEFORE the mapping is known is not applied, and retires once it is', async () => {
    const w = world([block('comp-1', 'Composition', 'export default () => {}')])
    await expect(w.hook.onDeviceRemoved(COMPOSED_INPUT)).rejects.toThrow(/no composition is known/)
    expect(w.removed).toEqual([])
    expect(w.log.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === 32)).toBe(
      true,
    )
    await w.composed.learn(COMPOSED_ROW)
    await w.hook.onDeviceRemoved(COMPOSED_INPUT)
    expect(w.removed).toEqual(['comp-1'])
  })

  it('a restart keeps the mapping: a fresh hook over the persisted mapping retires the owner', async () => {
    const persisted = new Map<number, string>()
    const before = world([block('comp-1', 'Composition', 'export default () => {}')], persisted)
    await before.composed.learn(COMPOSED_ROW)
    const after = world([], persisted, [block('comp-1', 'Composition', 'export default () => {}')])
    await after.hook.onDeviceRemoved(COMPOSED_INPUT)
    expect(after.removed).toEqual(['comp-1'])
  })

  it('a delete that fails half way keeps the mapping and the retry releases the claims', async () => {
    const w = world([block('comp-1', 'Composition', 'export default () => {}')])
    await w.composed.learn(COMPOSED_ROW)
    w.failNextRemove()
    await expect(w.hook.onDeviceRemoved(COMPOSED_INPUT)).rejects.toThrow(/claims not released/)
    expect(await w.composed.blockOf(32)).toBe('comp-1')
    await w.hook.onDeviceRemoved(COMPOSED_INPUT)
    expect(w.retired).toEqual(['comp-1'])
    expect(await w.composed.blockOf(32)).toBeNull()
  })

  it('never deletes a hand-edited trigger, even when its target is the deleted device', async () => {
    const edited = trigger('t1', 32, [motion(8)])
    const w = world([{ ...edited, code: `${edited.code}\n// edited by hand\n` }])
    await w.hook.onDeviceRemoved(INPUT)
    expect(w.removed).toEqual([])
    expect(w.log.lines.some((l) => l.level === 'warn' && l.extras?.tags?.deviceId === 32)).toBe(
      true,
    )
  })

  it('the persisted mapping survives in the records kind', async () => {
    const w = makeRecordsWorld()
    await w.provider.init()
    const records = createRecordsAccess({
      owner: 'core-blocks',
      transport: w.transportFor('core-blocks'),
      secrets: null,
    })
    await records.declare(coreBlocksRecordKinds)
    const store = recordsComposedDevices(records.kind(coreBlocksRecordKinds['composed-devices']))
    await store.learn([...COMPOSED_ROW, { id: 40, stableId: 'other-1' }])
    expect(await store.blockOf(32)).toBe('comp-1')
    expect(await store.blockOf(40)).toBeNull()
    expect(await store.entries()).toEqual([[32, 'comp-1']])
    await store.forget(32)
    expect(await store.blockOf(32)).toBeNull()
  })

  describe('describeDeviceUse', () => {
    const use = async (w: RemovalWorld, deviceId = 32) => {
      const describe = w.hook.describeDeviceUse
      if (describe === undefined) throw new Error('describeDeviceUse is not provided')
      return describe({ deviceId })
    }

    it('names the owned composition, a trigger that dies, one that is rewritten and ignores the rest', async () => {
      const w = world([
        block('comp-1', 'Composition', 'export default () => {}'),
        trigger('t-dies', 32, [motion(8)]),
        trigger('t-rewrite', 5, [motion(32), motion(8)]),
        trigger('t-other', 5, [motion(8)]),
      ])
      await w.composed.learn(COMPOSED_ROW)
      const result = await use(w)
      expect(result.read).toBe('ok')
      expect(result.references.map((r) => [r.kind, r.refId, r.effect, r.owner]).sort()).toEqual(
        [
          ['automation', 't-dies', 'deleted-with-device', 'core-blocks'],
          ['automation', 't-rewrite', 'rewritten', 'core-blocks'],
          ['composition', 'comp-1', 'deleted-with-device', 'core-blocks'],
        ].sort(),
      )
    })

    it('a hand-edited trigger is kept (left as it is), and the read changes nothing', async () => {
      const edited = trigger('t-hand', 32, [motion(8)])
      const w = world([{ ...edited, code: `${edited.code}\n// hand edit` }])
      const result = await use(w)
      expect(result.references).toEqual([
        expect.objectContaining({ refId: 't-hand', effect: 'kept' }),
      ])
      expect(w.removed).toEqual([])
      expect(w.saved.size).toBe(0)
    })

    it('a trigger whose params are unreadable is reported as a possible reference, never as nothing', async () => {
      const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
      if (payload === undefined) throw new Error('setup: no linked-trigger built-in')
      const made = instantiateAutomationTemplate(
        LINKED_TRIGGER_TEMPLATE_ID,
        payload,
        linkedTriggerValues({ targetDeviceId: 5, action: 'on', sources: [motion(8)] }),
      )
      if (!made.ok || made.recipe.template === undefined) throw new Error('setup: no expansion')
      const template = {
        ...made.recipe.template,
        values: { ...made.recipe.template.values, when: 'not a source list' },
      }
      const code = generateAutomationBlock({
        name: 'broken',
        recipe: { ...made.recipe, template },
      })
      const read = readRecipeLiteral(code)
      if (read.status !== 'recipe') throw new Error('setup: no recipe')
      expect(linkedTriggerParamsOf(read.recipe.template?.values ?? {})).toBeNull()
      const w = world([block('t-bad', 'broken', code)])
      const result = await use(w)
      expect(result.read).toBe('ok')
      expect(result.references).toEqual([
        expect.objectContaining({
          refId: 't-bad',
          effect: 'kept',
          label: expect.stringContaining('unreadable trigger params'),
        }),
      ])
    })

    it('a device nothing refers to answers ok with no references', async () => {
      const w = world([trigger('t1', 5, [motion(8)])])
      expect(await use(w)).toEqual({ read: 'ok', error: null, references: [] })
    })

    it('an unreadable composition mapping answers failed, never an empty ok', async () => {
      const w = world([])
      const hook = createCoreBlocksRemovalHook({
        blocks: () => [],
        composed: {
          ...w.composed,
          blockOf: async () => {
            throw new Error('records unreadable')
          },
        },
        removeBlock: async () => {},
        retireClaims: async () => {},
        saveCode: async () => {},
        refOfDevice: async () => null,
        checkComposition: async () => {},
        rewriteComposition: async () => {},
        actions: { repointStepDevices: async () => [], repointLinks: async () => null },
        schedulers: noSchedulers,
        templatePayload: async () => null,
        logger: w.log.logger,
      })
      const result = await hook.describeDeviceUse?.({ deviceId: 32 })
      expect(result).toEqual({ read: 'failed', error: 'records unreadable', references: [] })
    })
  })

  describe('repointDeviceReferences', () => {
    const repoint = (w: RemovalWorld, dryRun: boolean) =>
      w.hook.repointDeviceReferences?.({ fromDeviceId: 32, toDeviceId: 40, dryRun })

    function paramsOf(w: RemovalWorld, blockId: string) {
      const found = w.blocks.find((b) => b.id === blockId)
      const read = found === undefined ? null : readRecipeLiteral(found.code)
      const link = read?.status === 'recipe' ? read.recipe.template : undefined
      return link === undefined ? null : linkedTriggerParamsOf(link.values)
    }

    it('moves the target and the sources of a generated trigger onto the new device, keeping the rest', async () => {
      const w = world([
        trigger('as-target', 32, [motion(8)]),
        trigger('as-source', 5, [motion(32), motion(9)]),
        trigger('other', 5, [motion(8)]),
      ])

      const result = await repoint(w, false)

      expect(paramsOf(w, 'as-target')?.targetDeviceId).toBe(40)
      expect(
        paramsOf(w, 'as-source')?.sources.map((s) =>
          s.kind === 'device-becomes' ? s.deviceId : -1,
        ),
      ).toEqual([40, 9])
      expect(w.saved.has('other')).toBe(false)
      expect(result?.references.map((r) => [r.refId, r.outcome])).toEqual([
        ['as-target', 'repointed'],
        ['as-source', 'repointed'],
      ])
      expect(w.removed).toEqual([])
    })

    it('a selection moves only the generated triggers it names', async () => {
      const w = world([trigger('child', 32, [motion(8)]), trigger('own', 32, [motion(9)])])
      const result = await w.hook.repointDeviceReferences?.({
        fromDeviceId: 32,
        toDeviceId: 40,
        dryRun: false,
        only: {
          refs: [{ owner: 'core-blocks', kind: 'automation', refId: 'child' }],
          recordedFor: 9,
        },
      })
      expect(result?.references.map((r) => r.refId)).toEqual(['child'])
      expect([...w.saved.keys()]).toEqual(['child'])
    })

    it('a detection list swaps the id and never lists the new device twice', async () => {
      const detect: LinkedTriggerSource = {
        kind: 'detection',
        deviceIds: [32, 40],
        subjects: [{ macro: 'person' }],
      }
      const w = world([trigger('det', 5, [detect])])

      await repoint(w, false)

      const source = paramsOf(w, 'det')?.sources[0]
      expect(source?.kind === 'detection' ? source.deviceIds : null).toEqual([40])
    })

    function customization(id: string, device: number): CoreBlock {
      return {
        ...block(id, `customize:x/d${device}`, ''),
        source: {
          kind: 'composition',
          composition: {
            target: { kind: 'existing', device: { addonId: 'x', stableId: `d${device}` } },
            features: [],
          },
        },
      }
    }

    it('re-points the customization of the folded device onto the new one', async () => {
      const w = world([customization('cust-32', 32)])

      const result = await repoint(w, false)

      expect(w.rewritten.get('cust-32')?.target).toEqual({
        kind: 'existing',
        device: { addonId: 'x', stableId: 'd40' },
      })
      expect(result?.references.map((r) => [r.refId, r.outcome])).toEqual([
        ['cust-32', 'repointed'],
      ])
    })

    it('a device that already has a customization keeps both: cannot-repoint, nothing rewritten', async () => {
      const w = world([customization('cust-32', 32), customization('cust-40', 40)])

      const result = await repoint(w, false)

      expect(w.rewritten.size).toBe(0)
      expect(result?.references).toEqual([
        expect.objectContaining({
          refId: 'cust-32',
          outcome: 'cannot-repoint',
          detail: expect.stringContaining('"cust-40"'),
        }),
      ])
    })

    it('a dry run writes nothing and says what would move', async () => {
      const w = world([trigger('t1', 32, [motion(8)])])

      const result = await repoint(w, true)

      expect(w.saved.size).toBe(0)
      expect(result?.references).toEqual([
        expect.objectContaining({ refId: 't1', outcome: 'would-repoint' }),
      ])
    })

    it('a hand-edited trigger is cannot-repoint and left exactly as it is', async () => {
      const edited = trigger('t-hand', 32, [motion(8)])
      const w = world([{ ...edited, code: `${edited.code}\n// hand edit` }])

      const result = await repoint(w, false)

      expect(w.saved.size).toBe(0)
      expect(result?.references).toEqual([
        expect.objectContaining({
          refId: 't-hand',
          outcome: 'cannot-repoint',
          detail: expect.stringContaining('saving it drops that edit'),
        }),
      ])
      expect(w.log.lines.some((l) => l.extras?.tags?.deviceId === 32)).toBe(true)
    })

    it('reads a remote-button trigger that commands another device: it does not name the re-pointed one, so it is left alone', async () => {
      const w = world([remotePress('ir-up', 77, 78)])

      const result = await repoint(w, true)

      expect(result?.read).toBe('ok')
      expect(result?.references).toEqual([])
    })

    it('re-points a remote-button trigger that does name the device, keeping its action', async () => {
      const w = world([remotePress('ir-named', 32, 78)])

      const result = await repoint(w, false)

      expect(result?.references).toEqual([
        expect.objectContaining({ refId: 'ir-named', outcome: 'repointed' }),
      ])
      const saved = w.blocks.find((b) => b.id === 'ir-named')
      const read = saved === undefined ? null : readRecipeLiteral(saved.code)
      const link = read?.status === 'recipe' ? read.recipe.template : undefined
      const params = link === undefined ? null : linkedTriggerActionParamsOf(link.values)
      expect(params?.targetDeviceId).toBe(40)
      expect(params?.action.actionId).toBe('button.press')
    })

    it('a trigger whose values truly cannot be read stays a refusal', async () => {
      const payload = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)?.payload
      if (payload === undefined) throw new Error('setup: no linked-trigger built-in')
      const values = linkedTriggerActionValues({
        targetDeviceId: 77,
        action: { actionId: 'button.press' },
        sources: [{ kind: 'device-fired', deviceId: 78 }],
      })
      const made = instantiateAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID, payload, values)
      if (!made.ok || made.recipe.template === undefined) {
        throw new Error('setup: the trigger does not expand')
      }
      // A later release wrote an action this one does not know: the stored values stay as they are.
      const recipe = {
        ...made.recipe,
        template: {
          ...made.recipe.template,
          values: { ...made.recipe.template.values, action: { actionId: 'nothing.known' } },
        },
      }
      const name = 'broken'
      const w = world([block('ir-broken', name, generateAutomationBlock({ name, recipe }))])

      const result = await repoint(w, true)

      expect(result?.references).toEqual([
        expect.objectContaining({ refId: 'ir-broken', outcome: 'cannot-repoint' }),
      ])
    })

    it('a second run finds nothing left to move', async () => {
      const w = world([trigger('t1', 32, [motion(8)])])
      await repoint(w, false)

      const again = await repoint(w, false)

      expect(again?.references).toEqual([])
    })
  })
})
