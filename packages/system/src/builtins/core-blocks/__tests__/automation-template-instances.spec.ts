import {
  AutomationTemplatePayloadSchema,
  builtinAutomationTemplate,
  createRecordsAccess,
  generateAutomationBlock,
  instantiateAutomationTemplate,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerValues,
  type TemplateInputValues,
  readRecipeLiteral,
  type AutomationTemplatePayload,
  type CoreBlock,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { automationTemplateInstancesOver } from '../automation-template-instances.js'
import { LINK_LAUNCH_LANES } from '../block-launch-queue.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { TemplatesService } from '../templates-service.js'
import { recordingLogger } from './fixtures.js'

const MOTION: AutomationTemplatePayload = AutomationTemplatePayloadSchema.parse({
  version: 1,
  body: {
    when: {
      kind: 'device-becomes',
      cap: 'motion',
      fieldPath: 'detected',
      becomes: true,
    },
    actions: [
      { kind: 'command', actionId: 'switch.on' },
      { kind: 'wait', seconds: 300 },
    ],
  },
  inputs: [
    { kind: 'device', key: 'sensor', label: 'Sensor' },
    { kind: 'device', key: 'lights', label: 'Lights', multiple: true },
    { kind: 'duration', key: 'delay', label: 'Delay', default: 300 },
  ],
  bindings: [
    { kind: 'value', input: 'sensor', path: ['when', 'deviceId'] },
    {
      kind: 'value',
      input: 'lights',
      path: ['actions', 0, 'target'],
      as: 'target',
    },
    { kind: 'value', input: 'delay', path: ['actions', 1, 'seconds'] },
  ],
})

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

/** Motion on 8 holds lamp 4 on for five minutes. */
const LINKED: TemplateInputValues = linkedTriggerValues({
  targetDeviceId: 4,
  action: 'on',
  onForSeconds: 300,
  sources: [
    {
      kind: 'device-becomes',
      deviceId: 8,
      cap: 'motion',
      fieldPath: 'detected',
      becomes: true,
    },
  ],
})

function linkedPayload(): AutomationTemplatePayload {
  const builtin = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
  if (builtin === undefined) throw new Error('setup: no linked-trigger built-in')
  return builtin.payload
}

function instanceBlock(
  id: string,
  templateId: string,
  values: TemplateInputValues,
  payload: AutomationTemplatePayload = MOTION,
) {
  const made = instantiateAutomationTemplate(templateId, payload, values)
  if (!made.ok) throw new Error('setup: the instance does not expand')
  const name = `Automation ${id}`
  return block(id, name, generateAutomationBlock({ name, recipe: made.recipe }))
}

async function world(blocks: CoreBlock[]) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'core-blocks',
    transport: w.transportFor('core-blocks'),
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  const saved = new Map<string, string>()
  const automations = automationTemplateInstancesOver({
    blocks: () => blocks,
    saveCode: async (blockId, code) => {
      saved.set(blockId, code)
    },
    logger: recordingLogger().logger,
  })
  let ids = 0
  const service = new TemplatesService({
    templates: records.kind(coreBlocksRecordKinds.templates),
    usage: { devicesUsing: async () => [] },
    automations,
    logger: recordingLogger().logger,
    newId: () => `t${(ids += 1)}`,
  })
  return { service, saved, automations }
}

function savedRecipe(code: string | undefined) {
  const read = readRecipeLiteral(code ?? '')
  if (read.status !== 'recipe') throw new Error(`no recipe in saved code: ${read.status}`)
  return read.recipe
}

describe('automation template instances', () => {
  it('saves several instances at a time, never more than the lanes, and a failing one stops none', async () => {
    const blocks = Array.from({ length: LINK_LAUNCH_LANES + 2 }, (_, i) =>
      instanceBlock(`i${i}`, 't1', { sensor: 7, lights: [i + 1] }),
    )
    const saving = new Map<string, (error?: Error) => void>()
    const automations = automationTemplateInstancesOver({
      blocks: () => blocks,
      saveCode: (blockId) =>
        new Promise((resolve, reject) => {
          saving.set(blockId, (error) => (error === undefined ? resolve() : reject(error)))
        }),
      logger: recordingLogger().logger,
    })
    const done = automations.reexpand('t1', {
      ...MOTION,
      body: {
        ...MOTION.body,
        actions: [
          { kind: 'command', actionId: 'switch.on' },
          { kind: 'wait', seconds: 300 },
          { kind: 'wait', seconds: 5 },
        ],
      },
    })
    await vi.waitFor(() => expect(saving.size).toBe(LINK_LAUNCH_LANES), { interval: 1 })
    saving.get('i3')?.(new Error('does not compile'))
    await vi.waitFor(() => expect(saving.size).toBe(LINK_LAUNCH_LANES + 1), { interval: 1 })
    saving.get('i0')?.()
    await vi.waitFor(() => expect(saving.size).toBe(LINK_LAUNCH_LANES + 2), { interval: 1 })
    for (const finish of saving.values()) finish()
    expect(await done).toMatchObject({ updated: LINK_LAUNCH_LANES + 1, failed: 1 })
  })

  it('re-expands every instance of a template when the template is saved, and only those', async () => {
    const blocks = [
      instanceBlock('a', 't1', { sensor: 7, lights: [3] }),
      instanceBlock('b', 'other', { sensor: 8, lights: [4] }),
      block('c', 'Hand-written', 'export default () => {}'),
    ]
    const { service, saved } = await world(blocks)
    expect(
      (
        await service.create({
          kind: 'automation',
          name: 'Motion',
          payload: MOTION,
        })
      ).status,
    ).toBe('saved')

    const changed = {
      ...MOTION,
      body: { ...MOTION.body, runMode: { mode: 'restart' } },
    }
    expect((await service.update({ id: 't1', payload: changed })).status).toBe('saved')

    expect([...saved.keys()]).toEqual(['a'])
    const recipe = savedRecipe(saved.get('a'))
    expect(recipe.runMode).toEqual({ mode: 'restart' })
    expect(recipe.when).toMatchObject({ deviceId: 7 })
    expect(recipe.template).toMatchObject({
      templateId: 't1',
      values: { sensor: 7, lights: [3] },
    })
    expect(recipe.template?.problems).toBeUndefined()
  })

  it('a rename alone does not touch the instances', async () => {
    const { service, saved } = await world([instanceBlock('a', 't1', { sensor: 7, lights: [3] })])
    await service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    await service.update({ id: 't1', name: 'Motion v2' })
    expect(saved.size).toBe(0)
  })

  it('flags an instance whose values no longer fit, keeping its last body', async () => {
    const original = instanceBlock('a', 't1', { sensor: 7, lights: [3] })
    const { service, saved } = await world([original])
    await service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    const stricter = {
      ...MOTION,
      inputs: [...MOTION.inputs, { kind: 'text', key: 'note', label: 'Note' }],
    }
    await service.update({ id: 't1', payload: stricter })

    const recipe = savedRecipe(saved.get('a'))
    const before = savedRecipe(original.code)
    expect(recipe.when).toEqual(before.when)
    expect(recipe.actions).toEqual(before.actions)
    expect(recipe.template?.problems).toEqual([
      { code: 'missing-input', input: 'note', detail: '"Note" is required' },
    ])
  })

  it('refuses to delete a template an automation is made from, naming it', async () => {
    const { service } = await world([instanceBlock('a', 't1', { sensor: 7, lights: [3] })])
    await service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    expect(await service.delete({ id: 't1' })).toEqual({
      status: 'in-use',
      devices: [],
      automations: [{ blockId: 'a', name: 'Automation a' }],
    })
    expect(await service.get({ id: 't1' })).not.toBeNull()
  })
})

describe('an instance edited by hand', () => {
  it('is flagged in its literal and its hand-written code is kept, not regenerated', async () => {
    const generated = instanceBlock('a', 't1', { sensor: 7, lights: [3] })
    const handEdited = {
      ...generated,
      code: `${generated.code}\n// tuned by hand\nconst EXTRA_DELAY_MS = 250\n`,
    }
    const { service, saved } = await world([handEdited])
    await service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    const changed = {
      ...MOTION,
      body: { ...MOTION.body, runMode: { mode: 'restart' } },
    }
    await service.update({ id: 't1', payload: changed })

    const code = saved.get('a') ?? ''
    expect(code).toContain('const EXTRA_DELAY_MS = 250')
    const recipe = savedRecipe(code)
    expect(recipe.runMode).toBeUndefined()
    expect(recipe.template?.problems?.map((p) => p.code)).toEqual(['edited-by-hand'])
  })

  it('a flagged hand-edited instance is not written again', async () => {
    const generated = instanceBlock('a', 't1', { sensor: 7, lights: [3] })
    const first = await world([{ ...generated, code: `${generated.code}\n// mine\n` }])
    await first.service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    await first.service.update({ id: 't1', payload: MOTION })
    const flaggedCode = first.saved.get('a') ?? ''
    const again = await world([{ ...generated, code: flaggedCode }])
    await again.service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    await again.service.update({ id: 't1', payload: MOTION })
    expect(again.saved.size).toBe(0)
  })
})

describe('built-in instances at boot', () => {
  const builtin = builtinAutomationTemplate(LINKED_TRIGGER_TEMPLATE_ID)
  if (builtin === undefined) throw new Error('setup: no linked-trigger built-in')
  const values = LINKED

  it('an instance made from an older built-in is rewritten with the shipped body', async () => {
    const older = AutomationTemplatePayloadSchema.parse({
      ...builtin.payload,
      body: { ...builtin.payload.body, runMode: { mode: 'single' } },
    })
    const { service, saved } = await world([instanceBlock('a', builtin.id, values, older)])
    await service.reexpandBuiltinInstances()
    expect([...saved.keys()]).toEqual(['a'])
    expect(savedRecipe(saved.get('a')).runMode).toEqual(builtin.payload.body['runMode'])
  })

  it('an instance already made from the shipped built-in saves nothing', async () => {
    const { service, saved } = await world([
      instanceBlock('a', builtin.id, values, builtin.payload),
    ])
    await service.reexpandBuiltinInstances()
    expect(saved.size).toBe(0)
  })
})

describe('an instance of a built-in that was retired', () => {
  const retired = 'builtin:motion-light'

  it('keeps running exactly as it was and is flagged missing-template, once', async () => {
    const own = instanceBlock('a', retired, { sensor: 7, lights: [3] })
    const live = instanceBlock('b', LINKED_TRIGGER_TEMPLATE_ID, LINKED, linkedPayload())
    const { service, saved } = await world([own, live])
    await service.reexpandBuiltinInstances()
    const flagged = savedRecipe(saved.get('a'))
    expect(flagged.template?.problems?.map((p) => p.code)).toEqual(['missing-template'])
    const before = readRecipeLiteral(own.code)
    expect(before.status === 'recipe' && flagged.actions).toEqual(
      before.status === 'recipe' ? before.recipe.actions : null,
    )
    // the instance of a shipped built-in is left alone
    expect(saved.has('b')).toBe(false)
    const again = await world([{ ...own, code: saved.get('a') ?? '' }])
    await again.service.reexpandBuiltinInstances()
    expect(again.saved.size).toBe(0)
  })
})

describe('built-in automation templates in the store', () => {
  it('are listed beside the operator templates, read-only', async () => {
    const { service } = await world([])
    const listed = await service.list({ kind: 'automation' })
    expect(listed.some((t) => t.id === LINKED_TRIGGER_TEMPLATE_ID && t.builtIn === true)).toBe(true)
    expect(listed.some((t) => t.id === 'builtin:buttons-to-devices')).toBe(false)
    expect(listed.some((t) => t.id === 'builtin:motion-light')).toBe(false)
    expect(await service.list({ kind: 'remote' })).toEqual([])
    expect(await service.get({ id: LINKED_TRIGGER_TEMPLATE_ID })).toMatchObject({ builtIn: true })
    expect(await service.update({ id: LINKED_TRIGGER_TEMPLATE_ID, name: 'x' })).toMatchObject({
      status: 'refused',
      reason: 'read-only',
    })
    expect(await service.delete({ id: LINKED_TRIGGER_TEMPLATE_ID })).toEqual({
      status: 'read-only',
    })
  })

  it('an instance whose code comes out the same is not saved again', async () => {
    const { service, saved } = await world([instanceBlock('a', 't1', { sensor: 7, lights: [3] })])
    await service.create({
      kind: 'automation',
      name: 'Motion',
      payload: MOTION,
    })
    await service.update({ id: 't1', payload: MOTION })
    expect(saved.size).toBe(0)
  })
})

describe('a linked trigger made before D1144 (active / activeWhen) moves to a condition', () => {
  const window = { days: ['sat' as const, 'sun' as const] }
  const night = {
    deviceId: 77,
    cap: 'binary',
    fieldPath: 'on',
    operator: 'eq' as const,
    value: false,
  }

  /** The built-in as it shipped before: two gate inputs instead of one condition. */
  function legacyPayload(): AutomationTemplatePayload {
    const current = linkedPayload()
    return {
      ...current,
      inputs: [
        ...current.inputs.filter((input) => input.kind !== 'condition'),
        {
          kind: 'time-window',
          key: 'active',
          label: 'Only when',
          optional: true,
        },
        {
          kind: 'device-state',
          key: 'activeWhen',
          label: 'Only while',
          optional: true,
        },
      ],
      bindings: [
        ...current.bindings.filter((binding) => binding.kind !== 'gate'),
        { kind: 'gate', input: 'active', path: ['when'] },
        { kind: 'gate', input: 'activeWhen', path: ['when'] },
      ],
    }
  }

  const legacyBlock = (id: string, extra: TemplateInputValues) =>
    instanceBlock(id, LINKED_TRIGGER_TEMPLATE_ID, { ...LINKED, ...extra }, legacyPayload())

  it('each old shape becomes its tree; the body keeps the same limits; a marker survives', async () => {
    const blocks = [
      legacyBlock('w', { active: window }),
      legacyBlock('s', { activeWhen: night }),
      legacyBlock('b', { active: window, activeWhen: night }),
      legacyBlock('n', {}),
    ]
    const { service, saved } = await world(blocks)
    await service.reexpandBuiltinInstances()
    const w = savedRecipe(saved.get('w'))
    expect(w.template?.values['condition']).toEqual({
      kind: 'time-is',
      ...window,
    })
    expect(w.template?.values).not.toHaveProperty('active')
    expect(w.template?.values['onFor']).toBe(300)
    expect(w.template?.problems).toBeUndefined()
    const s = savedRecipe(saved.get('s'))
    expect(s.template?.values['condition']).toEqual({
      kind: 'device-is',
      ...night,
    })
    const b = savedRecipe(saved.get('b'))
    expect(b.template?.values['condition']).toEqual({
      kind: 'all',
      children: [
        { kind: 'time-is', ...window },
        { kind: 'device-is', ...night },
      ],
    })
    // the body still gates on both, whichever way the nesting went
    expect(JSON.stringify(b.when)).toContain('"time-is"')
    expect(JSON.stringify(b.when)).toContain('"device-is"')
    // nothing to migrate: the code comes out the same and is not saved
    expect(saved.has('n')).toBe(false)
  })

  it('is idempotent: a second boot over the migrated rows saves nothing', async () => {
    const first = await world([legacyBlock('b', { active: window, activeWhen: night })])
    await first.service.reexpandBuiltinInstances()
    const code = first.saved.get('b') ?? ''
    expect(code).not.toBe('')
    const second = await world([{ ...legacyBlock('b', {}), code }])
    await second.service.reexpandBuiltinInstances()
    expect(second.saved.size).toBe(0)
  })

  it('counts and logs the migration with the device tag', async () => {
    const w = await worldWithLog([legacyBlock('w', { active: window })])
    const report = await w.automations.reexpand(LINKED_TRIGGER_TEMPLATE_ID, linkedPayload())
    expect(report).toMatchObject({ updated: 1, migrated: 1, failed: 0 })
    expect(
      w.lines.some(
        (l) =>
          l.message.includes('moved to a condition tree') &&
          JSON.stringify(l.extras).includes('"deviceId":4'),
      ),
    ).toBe(true)
  })

  it('a hand-edited row keeps its legacy limits and says so, with the device tag', async () => {
    const base = legacyBlock('h', { active: window })
    const edited = { ...base, code: `${base.code}\n// tuned by hand\n` }
    const w = await worldWithLog([edited])
    await w.automations.reexpand(LINKED_TRIGGER_TEMPLATE_ID, linkedPayload())
    expect(w.saved.get('h')).toContain('// tuned by hand')
    expect(
      w.lines.some(
        (l) =>
          l.message.includes('still carries its legacy limits') &&
          JSON.stringify(l.extras).includes('"deviceId":4'),
      ),
    ).toBe(true)
  })
})

async function worldWithLog(blocks: CoreBlock[]) {
  const saved = new Map<string, string>()
  const { logger, lines } = recordingLogger()
  const automations = automationTemplateInstancesOver({
    blocks: () => blocks,
    saveCode: async (blockId, code) => {
      saved.set(blockId, code)
    },
    logger,
  })
  return { automations, saved, lines }
}
