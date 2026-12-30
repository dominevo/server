import {
  type AutomationRecipeInput,
  AutomationRecipeSchema,
  AutomationTemplatePayloadSchema,
  codeFingerprint,
  instantiateAutomationTemplate,
  type CoreBlock,
  type SchedulerPoint,
  generateAutomationBlock,
  readRecipeLiteral,
  replaceRecipeLiteral,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { codeNamesDevice } from '../recipe-device-refs.js'
import { createCoreBlocksRemovalHook, memoryComposedDevices } from '../device-removal.js'
import { createSchedulerDevices, type SchedulerDevices } from '../scheduler/scheduler-devices.js'
import { ALL_DAYS, at, harness } from './scheduler-support.js'
import { recordingLogger } from './fixtures.js'

const OLD = 41
const NEW = 52
const OTHER = 7

function recipeBlock(id: string, input: AutomationRecipeInput): CoreBlock {
  const recipe = AutomationRecipeSchema.parse(input)
  return {
    id,
    name: `automation ${id}`,
    code: generateAutomationBlock({ name: `automation ${id}`, recipe }),
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'running',
    lastChangedAt: 1,
  }
}

const becomes = (deviceId: number) => ({
  kind: 'device-becomes' as const,
  deviceId,
  cap: 'motion',
  fieldPath: 'detected',
  becomes: true,
})
const isOn = (deviceId: number) => ({
  kind: 'device-is' as const,
  deviceId,
  cap: 'switch',
  fieldPath: 'on',
  operator: 'eq' as const,
  value: true,
})
const press = (...ids: number[]) => ({
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids },
  actionId: 'cover.open',
  args: {},
})

/** Trigger, a nested condition and a step, all on the device. */
function wide(id: string): CoreBlock {
  return recipeBlock(id, {
    when: { kind: 'all', children: [becomes(OLD), { kind: 'not', child: isOn(OLD) }] },
    actions: [press(OLD, OTHER), { kind: 'wait', seconds: 1, if: isOn(OLD) }],
  })
}

const MOTION = AutomationTemplatePayloadSchema.parse({
  version: 1,
  body: {
    when: { kind: 'device-becomes', cap: 'motion', fieldPath: 'detected', becomes: true },
    actions: [{ kind: 'command', actionId: 'switch.on' }],
  },
  inputs: [
    { kind: 'device', key: 'sensor', label: 'Sensor' },
    { kind: 'device', key: 'lights', label: 'Lights', multiple: true },
  ],
  bindings: [
    { kind: 'value', input: 'sensor', path: ['when', 'deviceId'] },
    { kind: 'value', input: 'lights', path: ['actions', 0, 'target'], as: 'target' },
  ],
})

function instance(id: string, sensor: number, lights: number[]): CoreBlock {
  const made = instantiateAutomationTemplate('tpl', MOTION, { sensor, lights })
  if (!made.ok) throw new Error('setup: the instance does not expand')
  const name = `automation ${id}`
  return {
    id,
    name,
    code: generateAutomationBlock({ name, recipe: made.recipe }),
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'test',
    status: 'running',
    lastChangedAt: 1,
  }
}

/** An instance whose stored values name `OLD` while its expansion does not: only its template can tell. */
function staleInstance(id: string): CoreBlock {
  const base = instance(id, OTHER, [OTHER])
  const read = readRecipeLiteral(base.code)
  if (read.status !== 'recipe' || read.recipe.template === undefined) throw new Error('setup')
  const link = read.recipe.template
  const code = replaceRecipeLiteral(base.code, {
    ...read.recipe,
    template: { ...link, values: { ...link.values, lights: [OLD] } },
  })
  if (code === null) throw new Error('setup')
  return { ...base, code }
}

async function world(
  blocks: CoreBlock[],
  payloads: Record<string, typeof MOTION> = {},
  payloadOf?: (id: string) => Promise<typeof MOTION | null>,
  wrapSchedulers: (inner: SchedulerDevices) => SchedulerDevices = (inner) => inner,
) {
  const w = await harness({
    start: at('2026-03-09T23:00:00Z'),
    devices: [{ id: OLD }, { id: NEW }],
  })
  const saved = new Map<string, string>()
  const log = recordingLogger()
  const schedulers = createSchedulerDevices({
    store: w.store,
    reload: async () => {},
    logger: log.logger,
  })
  const hook = createCoreBlocksRemovalHook({
    blocks: () => blocks,
    composed: memoryComposedDevices(new Map()),
    removeBlock: async () => {},
    retireClaims: async () => {},
    saveCode: async (id, code) => {
      saved.set(id, code)
      const at = blocks.findIndex((b) => b.id === id)
      const current = blocks[at]
      if (current !== undefined) blocks[at] = { ...current, code }
    },
    refOfDevice: async (id) => ({ addonId: 'x', stableId: `d${id}` }),
    checkComposition: async () => {},
    rewriteComposition: async () => {},
    actions: { repointStepDevices: async () => [], repointLinks: async () => null },
    schedulers: wrapSchedulers(schedulers),
    templatePayload: payloadOf ?? (async (id) => payloads[id] ?? null),
    logger: log.logger,
  })
  return { hook, blocks, saved, log, w }
}

const recipeOf = (blocks: readonly CoreBlock[], id: string) => {
  const found = blocks.find((b) => b.id === id)
  const read = found === undefined ? null : readRecipeLiteral(found.code)
  return read?.status === 'recipe' ? read.recipe : null
}

describe('codeNamesDevice — unclear unless the id provably does not occur or occurs harmlessly', () => {
  const kind = (code: string) => codeNamesDevice(code, 7).kind
  it('names the device at the positions that are certain', () => {
    expect(kind('await ctx.api.devices.get({ deviceId: 7 })')).toBe('names')
    expect(kind('await x({ ids: [3, 7] })')).toBe('names')
    expect(kind("await readCapSlice(7, 'cover')")).toBe('names')
    expect(kind("const r = await readField(7, 'switch', 'on')")).toBe('names')
    expect(kind('await ctx.api.cover.open.call(7)')).toBe('names')
    expect(kind('if (!lockPrincipalPasses(p, 7, who)) return')).toBe('names')
    expect(kind('if (event.deviceId === 7) run()')).toBe('names')
  })
  it('says no only when the id does not occur outside comments', () => {
    expect(kind('// see D7 and deviceId: 7\nawait x({ deviceId: 8 })')).toBe('no')
    expect(kind('/* deviceId: 7 */ await x()')).toBe('no')
    expect(kind('await x({ deviceId: 17, a: 7.5, b: 70, c: "lamp 7", d: 1e7 })')).toBe('no')
    expect(kind('await x({ deviceId: pick() })')).toBe('no')
  })
  it('an occurrence on a duration key or in sleep() is harmless', () => {
    expect(kind('await x({ delay: 7, level: 7 })')).toBe('no')
    expect(kind('await sleep(7)')).toBe('no')
  })
  it('every other occurrence is unclear, with a reason', () => {
    for (const code of [
      'const lamp = 7; const x = lamp; await call(x)',
      'devices.forEach(d => { if (d === 7) x() })',
      'const o = {...base, x: 7}',
      'const a = "7"',
      'const a = `${7}`',
      'const a = `7`',
      'await x(Number("7"))',
      'const a = 7.0',
      'const a = 0x7',
      'const a = 7n',
      'if (read.value > 7) run()',
      'const t = now + 7',
      'await x({ target: 7 })',
      'await mystery(7)',
      'const timeoutMs = 7',
      'const L = [7, 8]\nawait x({ ids: L })',
    ]) {
      const out = codeNamesDevice(code, 7)
      expect(out.kind, code).toBe('unclear')
      expect(out.kind === 'unclear' && out.reason).toContain('7')
    }
  })
  it('a longer or fractional number is not an occurrence', () => {
    expect(codeNamesDevice('await x({ deviceId: 410 })', 41).kind).toBe('no')
    expect(codeNamesDevice('const a = 1.41', 41).kind).toBe('no')
  })
})

describe('recipe automations — the fold', () => {
  it('re-points a trigger, a nested condition and a step, and nothing else', async () => {
    const w = await world([
      wide('r1'),
      recipeBlock('other', { when: becomes(OTHER), actions: [press(OTHER)] }),
    ])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.error).toBeNull()
    expect(out?.references.map((r) => [r.refId, r.kind, r.outcome])).toEqual([
      ['r1', 'automation', 'repointed'],
    ])
    expect(JSON.stringify(recipeOf(w.blocks, 'r1'))).not.toContain(`:${OLD}`)
    expect(JSON.stringify(recipeOf(w.blocks, 'r1'))).toContain(`${NEW}`)
    expect(w.saved.has('other')).toBe(false)
    // A second run finds nothing left.
    const again = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(again?.references).toEqual([])
  })

  it('a selection re-points only the automations it names', async () => {
    const w = await world([wide('child'), wide('own')])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
      only: {
        refs: [{ owner: 'core-blocks', kind: 'automation', refId: 'child' }],
        recordedFor: 9,
      },
    })
    expect(out?.references.map((r) => r.refId)).toEqual(['child'])
    expect(JSON.stringify(recipeOf(w.blocks, 'own'))).toContain(String(OLD))
    expect(JSON.stringify(recipeOf(w.blocks, 'child'))).not.toContain(String(OLD))
  })

  it('re-expands an instance of a template with the device moved in its values', async () => {
    const w = await world([instance('t1', OLD, [OTHER])], { tpl: MOTION })
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['repointed'])
    const recipe = recipeOf(w.blocks, 't1')
    expect(recipe?.template?.values).toMatchObject({ sensor: NEW, lights: [OTHER] })
    expect(recipe?.when).toMatchObject({ deviceId: NEW })
  })

  it('a dry run writes nothing and says would-repoint', async () => {
    const w = await world([wide('r1')])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: true,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['would-repoint'])
    expect(w.saved.size).toBe(0)
  })

  it('a hand-edited block that names the device is cannot-repoint and left as it is', async () => {
    const edited = wide('r1')
    const w = await world([{ ...edited, code: `${edited.code}\n// hand edit` }])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    expect(w.saved.size).toBe(0)
    expect(w.log.lines.some((l) => l.extras?.tags?.deviceId === OLD)).toBe(true)
  })

  it('says that a save from the editor helps an old save and loses a hand edit: both are true', async () => {
    const repoint = async (block: CoreBlock) => {
      const w = await world([block])
      const out = await w.hook.repointDeviceReferences?.({
        fromDeviceId: OLD,
        toDeviceId: NEW,
        dryRun: true,
      })
      return out?.references[0]
    }
    const edited = { ...wide('r1'), code: `${wide('r1').code}\n// added by somebody` }
    const refused = await repoint(edited)
    expect(refused?.outcome).toBe('cannot-repoint')
    expect(refused?.detail).toMatch(/an earlier version saved it, or somebody edited the code/)
    expect(refused?.detail).toMatch(/If nobody did, open it and save it again/)
    expect(refused?.detail).toMatch(/saving it drops that edit/)
    // What the editor saves: the recipe the code carries, generated again.
    const read = readRecipeLiteral(edited.code)
    if (read.status !== 'recipe') throw new Error('setup')
    const code = generateAutomationBlock({ name: edited.name, recipe: read.recipe })
    expect(code).not.toContain('added by somebody')
    expect((await repoint({ ...edited, code }))?.outcome).toBe('would-repoint')
  })

  it('hand-written code naming the device is refused; code that does not is left alone', async () => {
    const code = (body: string): CoreBlock => ({ ...wide('c'), id: 'c', code: body })
    const named = await world([
      code(`export default async (ctx) => { await ctx.api.x({ deviceId: ${OLD} }) }`),
    ])
    const refused = await named.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(refused?.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    const quiet = await world([
      code(`// D${OLD}\nexport default async () => { await sleep(${OLD}) }`),
    ])
    const none = await quiet.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(none?.references).toEqual([])
  })

  it('describeDeviceUse lists the scheduler and the automation that name the device', async () => {
    const w = await world([wide('r1')])
    await w.w.store.create({
      name: 'Blinds',
      enabled: true,
      priority: 0,
      maxLateMs: 600_000,
      profiles: [
        {
          id: 'p',
          name: 'P',
          enabled: true,
          days: [...ALL_DAYS],
          points: [
            {
              id: 'a',
              at: { kind: 'clock', hh: 8, mm: 0 },
              mode: 'edge',
              steps: [
                {
                  kind: 'command',
                  target: { kind: 'devices', ids: [OLD] },
                  actionId: 'cover.open',
                  args: {},
                },
              ],
            },
          ],
        },
      ],
    })
    const use = await w.hook.describeDeviceUse?.({ deviceId: OLD })
    expect(use?.read).toBe('ok')
    expect(use?.references.map((r) => r.kind).sort()).toEqual([
      'automation',
      'automation',
      'scheduler',
    ])
  })

  it('end to end: one fold moves a scheduler and a recipe automation together', async () => {
    const w = await world([wide('r1')])
    const made = await w.w.store.create({
      name: 'Blinds',
      enabled: true,
      priority: 0,
      maxLateMs: 600_000,
      profiles: [
        {
          id: 'p',
          name: 'P',
          enabled: true,
          days: [...ALL_DAYS],
          points: [
            {
              id: 'a',
              at: { kind: 'clock', hh: 8, mm: 0 },
              mode: 'edge',
              steps: [
                {
                  kind: 'command',
                  target: { kind: 'devices', ids: [OLD] },
                  actionId: 'cover.open',
                  args: {},
                },
              ],
            },
          ],
        },
      ],
    })
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => [r.kind, r.outcome]).sort()).toEqual([
      ['automation', 'repointed'],
      ['scheduler', 'repointed'],
    ])
    expect(JSON.stringify(await w.w.store.get(made.id))).not.toContain(`[${OLD}]`)
    expect(JSON.stringify(recipeOf(w.blocks, 'r1'))).not.toContain(`:${OLD}`)
  })
})

describe('recipe automations — a phone is named by its app target (planning#1301)', () => {
  const app = (id: number): string => `dominevo-app-${id}`
  const tell = (id: number, body = 'Door open') => ({
    kind: 'notify' as const,
    targetId: app(id),
    body,
  })
  const phoneOnly = (id: string): CoreBlock =>
    recipeBlock(id, { when: becomes(OTHER), actions: [tell(OLD), tell(OLD, 'again'), tell(NEW)] })

  it('a recipe that only notifies the phone is counted by a dry run and re-pointed on a real run', async () => {
    const w = await world([
      phoneOnly('n1'),
      recipeBlock('o', { when: becomes(OTHER), actions: [press(OTHER)] }),
    ])
    const dry = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: true,
    })
    expect(dry?.references.map((r) => [r.refId, r.outcome])).toEqual([['n1', 'would-repoint']])
    expect(w.saved.size).toBe(0)
    const real = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(real?.references.map((r) => r.outcome)).toEqual(['repointed'])
    const text = JSON.stringify(recipeOf(w.blocks, 'n1'))
    expect(text).not.toContain(app(OLD))
    // The list named both phones: the message that differs stays, the equal one is named once.
    expect(text.split(app(NEW)).length - 1).toBe(2)
    const again = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(again?.references).toEqual([])
  })
})

describe('recipe automations — the deletion', () => {
  const input = { deviceId: OLD, deletedAt: 1, providerAddonId: 'x' }

  it('drops only the dead id from a command that keeps other targets, and keeps the trigger', async () => {
    const w = await world([wide('r1')])
    const result = await w.hook.onDeviceRemoved(input)
    expect(result.counts['automations-trimmed']).toBe(1)
    const recipe = recipeOf(w.blocks, 'r1')
    expect(JSON.stringify(recipe?.actions)).toContain(`[${OTHER}]`)
    expect(JSON.stringify(recipe?.actions)).not.toContain(`[${OLD},`)
    // the trigger and condition still name it: kept, logged with the tag
    expect(JSON.stringify(recipe?.when)).toContain(`${OLD}`)
    expect(
      w.log.lines.some(
        (l) => l.message.includes('still names') && l.extras?.tags?.deviceId === OLD,
      ),
    ).toBe(true)
    // idempotent: a second run writes nothing
    const before = w.saved.size
    const again = await w.hook.onDeviceRemoved(input)
    expect(again.counts['automations-trimmed']).toBe(0)
    expect(w.saved.size).toBe(before)
  })

  it('keeps a recipe whose only action would be lost', async () => {
    const w = await world([recipeBlock('r2', { when: becomes(OTHER), actions: [press(OLD)] })])
    const result = await w.hook.onDeviceRemoved(input)
    expect(result.counts['automations-trimmed']).toBe(0)
    expect(w.saved.size).toBe(0)
    expect(
      w.log.lines.some(
        (l) => l.message.includes('kept as it is') && l.extras?.tags?.deviceId === OLD,
      ),
    ).toBe(true)
  })

  it('a hand-edited block is left untouched and reported', async () => {
    const edited = wide('r1')
    const w = await world([{ ...edited, code: `${edited.code}\n// hand edit` }])
    await w.hook.onDeviceRemoved(input)
    expect(w.saved.size).toBe(0)
    expect(w.log.lines.some((l) => l.extras?.meta?.['reason'] === 'hand-edited')).toBe(true)
  })

  it('a schedule left with no step is switched off and counted', async () => {
    const w = await world([])
    const made = await w.w.store.create({
      name: 'Blinds',
      enabled: true,
      priority: 0,
      maxLateMs: 600_000,
      profiles: [
        {
          id: 'p',
          name: 'P',
          enabled: true,
          days: [...ALL_DAYS],
          points: [
            {
              id: 'a',
              at: { kind: 'clock', hh: 8, mm: 0 },
              mode: 'edge',
              steps: [
                {
                  kind: 'command',
                  target: { kind: 'devices', ids: [OLD] },
                  actionId: 'cover.open',
                  args: {},
                },
              ],
            },
          ],
        },
      ],
    })
    const result = await w.hook.onDeviceRemoved(input)
    expect(result.counts['schedulers-switched-off']).toBe(1)
    expect((await w.w.store.get(made.id))?.enabled).toBe(false)
    const again = await w.hook.onDeviceRemoved(input)
    expect(again.counts['schedulers-trimmed']).toBe(0)
  })
})

describe('describeDeviceUse — what a deletion leaves in place is kept, not dropped', () => {
  const createScheduler = (
    w: Awaited<ReturnType<typeof world>>,
    name: string,
    steps: SchedulerPoint['steps'],
  ) =>
    w.w.store.create({
      name,
      enabled: true,
      priority: 0,
      maxLateMs: 600_000,
      profiles: [
        {
          id: 'p',
          name: 'P',
          enabled: true,
          days: [...ALL_DAYS],
          points: [{ id: 'a', at: { kind: 'clock', hh: 8, mm: 0 }, mode: 'edge', steps }],
        },
      ],
    })
  const effectsOf = async (w: Awaited<ReturnType<typeof world>>) => {
    const use = await w.hook.describeDeviceUse?.({ deviceId: OLD })
    return (use?.references ?? []).map((r) => `${r.label}:${r.effect}`).sort()
  }

  it('a scheduler that names the device only in a condition is kept', async () => {
    const w = await world([])
    await createScheduler(w, 'Cond', [{ ...press(OTHER), if: isOn(OLD) }])
    expect(await effectsOf(w)).toEqual(['Cond:kept'])
  })

  it('a trimmed scheduler that still names it in a condition says rewritten and kept', async () => {
    const w = await world([])
    await createScheduler(w, 'Both', [{ ...press(OLD, OTHER), if: isOn(OLD) }])
    expect(await effectsOf(w)).toEqual(['Both:kept', 'Both:rewritten'])
  })

  it('a scheduler that is only trimmed says rewritten alone', async () => {
    const w = await world([])
    await createScheduler(w, 'Plain', [press(OLD, OTHER)])
    expect(await effectsOf(w)).toEqual(['Plain:rewritten'])
  })

  it('a recipe the deletion plan keeps answers kept, whatever the reason', async () => {
    const edited = recipeBlock('hand', { when: becomes(OTHER), actions: [press(OLD, OTHER)] })
    const w = await world([
      recipeBlock('only', { when: becomes(OTHER), actions: [press(OLD)] }),
      recipeBlock('cond', { when: becomes(OLD), actions: [press(OTHER)] }),
      instance('tpl', OLD, [OTHER]),
      { ...edited, code: `${edited.code}\n// hand edit` },
    ])
    expect(await effectsOf(w)).toEqual([
      'automation cond:kept',
      'automation hand:kept',
      'automation only:kept',
      'automation tpl:kept',
    ])
  })

  it('a trimmed recipe that still names the device in a trigger says rewritten and kept', async () => {
    const w = await world([wide('r1')])
    expect(await effectsOf(w)).toEqual(['automation r1:kept', 'automation r1:rewritten'])
  })
})

describe('recipe automations — what could not be judged is never "no"', () => {
  const input = { deviceId: OLD, deletedAt: 1, providerAddonId: 'x' }

  it('the fold refuses an instance whose template cannot be read, and applies once it can', async () => {
    const w = await world([staleInstance('t1')])
    const refused = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(refused?.references.map((r) => [r.refId, r.outcome])).toEqual([['t1', 'cannot-repoint']])
    expect(w.saved.size).toBe(0)
    const ready = await world([staleInstance('t1')], { tpl: MOTION })
    const done = await ready.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(done?.references.map((r) => r.outcome)).toEqual(['repointed'])
  })

  it('a template store that is not ready fails the fold (refused, retried), not an empty answer', async () => {
    const w = await world([staleInstance('t1')], {}, async () => {
      throw new Error('the template store is not ready yet')
    })
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.read).toBe('failed')
    expect(w.saved.size).toBe(0)
  })

  it('a deletion with the template store not ready throws so it is retried, then completes', async () => {
    let ready = false
    const blocks = [wide('r1'), staleInstance('t1')]
    const w = await world(blocks, {}, async (id) => {
      if (!ready) throw new Error('the template store is not ready yet')
      return id === 'tpl' ? MOTION : null
    })
    await expect(w.hook.onDeviceRemoved(input)).rejects.toThrow('not ready')
    ready = true
    const result = await w.hook.onDeviceRemoved(input)
    expect(result.counts['automations-trimmed']).toBe(1)
    const again = await w.hook.onDeviceRemoved(input)
    expect(again.counts['automations-trimmed']).toBe(0)
  })

  it('a deletion reports an automation of an unknown template in the log with the device tag', async () => {
    const w = await world([staleInstance('t1')])
    await w.hook.onDeviceRemoved(input)
    expect(
      w.log.lines.some(
        (l) => l.message.includes('may name a device') && l.extras?.tags?.deviceId === OLD,
      ),
    ).toBe(true)
  })

  it('hand-written code with the id in a place that cannot be told refuses the fold and names why', async () => {
    const code: CoreBlock = {
      ...wide('c'),
      id: 'c',
      code: `const n = ${OLD}\nexport default async (ctx) => { await ctx.api.x({ deviceId: pick(n) }) }`,
    }
    const w = await world([code])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    expect(out?.references[0]?.detail).toContain('cannot tell')
    expect(
      w.log.lines.some(
        (l) => l.extras?.tags?.deviceId === OLD && l.extras?.meta?.['reason'] !== undefined,
      ),
    ).toBe(true)
  })
})

describe('recipe automations — an orphan template, one id inside another, a store not ready, a second run', () => {
  const input = { deviceId: OLD, deletedAt: 1, providerAddonId: 'x' }

  it('an instance whose template is gone but whose values do not hold the id does not block the fold', async () => {
    const orphan = instance('orphan', OTHER, [OTHER])
    const w = await world([wide('r1'), orphan])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => `${r.refId}:${r.outcome}`)).toEqual(['r1:repointed'])
  })

  it('an instance whose template is gone and whose values hold the id is refused', async () => {
    const w = await world([wide('r1'), staleInstance('orphan')])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => `${r.refId}:${r.outcome}`).sort()).toEqual([
      'orphan:cannot-repoint',
      'r1:repointed',
    ])
  })

  it('an id that is the start of another id never moves the other', async () => {
    const longer = OLD * 10
    const w = await world([
      recipeBlock('long', { when: becomes(longer), actions: [press(longer, OTHER)] }),
      {
        ...recipeBlock('code', { when: becomes(OTHER), actions: [press(OTHER)] }),
        code: `await x({ deviceId: ${longer} })`,
      },
    ])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references).toEqual([])
    expect(w.saved.size).toBe(0)
    const result = await w.hook.onDeviceRemoved(input)
    expect(result.counts['automations-trimmed']).toBe(0)
    expect(w.saved.size).toBe(0)
  })

  it('a scheduler store that is not ready fails the fold and the deletion, then both complete', async () => {
    let ready = false
    const w = await world([wide('r1')], {}, undefined, (inner) => ({
      ...inner,
      repoint: async (from, to, dryRun) => {
        if (!ready) throw new Error('the scheduler store is not ready yet')
        return inner.repoint(from, to, dryRun)
      },
      drop: async (deviceId) => {
        if (!ready) throw new Error('the scheduler store is not ready yet')
        return inner.drop(deviceId)
      },
    }))
    const fold = { fromDeviceId: OLD, toDeviceId: NEW, dryRun: false }
    const failed = await w.hook.repointDeviceReferences?.(fold)
    expect(failed?.read).toBe('failed')
    expect(failed?.error).toContain('not ready')
    await expect(w.hook.onDeviceRemoved(input)).rejects.toThrow('not ready')
    expect(w.saved.size).toBe(0)
    ready = true
    const out = await w.hook.repointDeviceReferences?.(fold)
    expect(out?.references.map((r) => r.outcome)).toEqual(['repointed'])
  })

  it('a generated automation with a threshold equal to the id is judged from its recipe and does not block the fold', async () => {
    const threshold = recipeBlock('thr', {
      when: becomes(OTHER),
      actions: [press(OTHER), { kind: 'wait', seconds: 1, if: { ...isOn(OTHER), value: OLD } }],
    })
    const w = await world([wide('r1'), threshold])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => `${r.refId}:${r.outcome}`)).toEqual(['r1:repointed'])
  })

  it('the same fold run twice moves it once and the second run changes nothing', async () => {
    const w = await world([wide('r1'), instance('t1', OLD, [OTHER])], { tpl: MOTION })
    const fold = { fromDeviceId: OLD, toDeviceId: NEW, dryRun: false }
    const first = await w.hook.repointDeviceReferences?.(fold)
    expect(first?.references.map((r) => r.outcome)).toEqual(['repointed', 'repointed'])
    const codes = w.blocks.map((b) => b.code)
    const second = await w.hook.repointDeviceReferences?.(fold)
    expect(second?.references).toEqual([])
    expect(w.blocks.map((b) => b.code)).toEqual(codes)
  })
})

describe('recipe automations — written by an older generator', () => {
  it("a block that still has the fingerprint stored at save is re-pointed even when today's generator writes other text", async () => {
    const fresh = wide('r1')
    const older = `${fresh.code}\n// text an older generator wrote`
    const block: CoreBlock = { ...fresh, code: older, generatedHash: codeFingerprint(older) }
    const w = await world([block])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['repointed'])
    expect(JSON.stringify(recipeOf(w.blocks, 'r1'))).toContain(`${NEW}`)
  })

  it('a record whose code changed after the fingerprint was stored is hand-edited and never touched', async () => {
    const fresh = wide('r1')
    const block: CoreBlock = {
      ...fresh,
      code: `${fresh.code}\n// edited`,
      generatedHash: codeFingerprint(fresh.code),
    }
    const w = await world([block])
    const out = await w.hook.repointDeviceReferences?.({
      fromDeviceId: OLD,
      toDeviceId: NEW,
      dryRun: false,
    })
    expect(out?.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    await w.hook.onDeviceRemoved({ deviceId: OLD, deletedAt: 1, providerAddonId: 'x' })
    expect(w.saved.size).toBe(0)
  })
})
