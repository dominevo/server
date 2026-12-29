import {
  type Composition,
  type CompositionSourceRef,
  type CoreBlock,
  createRecordsAccess,
  type DeviceRepointInput,
  type DeviceRepointResult,
  repointDeviceIds,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { ActionsStore } from '../actions-store.js'
import { createCoreBlocksRemovalHook, memoryComposedDevices } from '../device-removal.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { compositionRepointFate } from '../repoint-references.js'
import { block, HOST_REF, logger, METER_REF } from './cap-links-fixtures.js'
import type { SchedulerDevices } from '../scheduler/scheduler-devices.js'

const noSchedulers: SchedulerDevices = {
  naming: async () => [],
  countByDevice: async () => new Map(),
  repoint: async () => [],
  drop: async () => [],
}

const FROM = 32
const TO = 40
const TO_REF: CompositionSourceRef = { addonId: 'provider-homeassistant', stableId: 'ha:dryer-2' }
const REFS = new Map<number, CompositionSourceRef>([
  [FROM, HOST_REF],
  [TO, TO_REF],
])

/** A composition that links the meter's power-meter to the host, as a Customize link does. */
function linked(host: CompositionSourceRef, source: CompositionSourceRef): Composition {
  return {
    target: { kind: 'existing', device: host },
    features: [{ kind: 'capLink', cap: 'power-meter', linkId: 'meter-device', source }],
  }
}

describe('compositionRepointFate', () => {
  it('moves a source ref onto the new identity and leaves the rest', () => {
    const fate = compositionRepointFate(linked(TO_REF, METER_REF), METER_REF, HOST_REF)
    expect(fate.kind).toBe('rewrite')
    if (fate.kind !== 'rewrite') return
    expect(fate.composition).toEqual(linked(TO_REF, HOST_REF))
  })

  it('leaves a composition that does not name the device untouched', () => {
    expect(compositionRepointFate(linked(TO_REF, METER_REF), HOST_REF, TO_REF)).toEqual({
      kind: 'untouched',
    })
  })

  it('refuses a composition that carries hand-written code', () => {
    const withCode: Composition = {
      target: { kind: 'existing', device: HOST_REF },
      features: [
        {
          kind: 'fields',
          cap: 'power-meter',
          fields: { power: { kind: 'code', code: 'return 1' } },
        },
      ],
    }
    expect(compositionRepointFate(withCode, HOST_REF, TO_REF).kind).toBe('hand-written')
  })
})

describe('repointDeviceIds on an action', () => {
  it('rewrites a devices target, an else branch and a notification button, deduplicating', () => {
    const steps = [
      { kind: 'command', target: { kind: 'devices', ids: [FROM, TO] }, actionId: 'a.b' },
      {
        kind: 'if',
        else: [{ kind: 'command', target: { kind: 'devices', ids: [FROM] }, actionId: 'a.b' }],
      },
      { kind: 'notify', buttons: [{ label: 'x', deviceId: FROM, actionId: 'a.b' }] },
      { kind: 'command', target: { kind: 'devices', ids: [7] }, actionId: 'a.b' },
    ]
    const out = repointDeviceIds(steps, FROM, TO)
    expect(out.changed).toBe(true)
    expect(JSON.stringify(out.value)).toBe(
      JSON.stringify([
        { kind: 'command', target: { kind: 'devices', ids: [TO] }, actionId: 'a.b' },
        {
          kind: 'if',
          else: [{ kind: 'command', target: { kind: 'devices', ids: [TO] }, actionId: 'a.b' }],
        },
        { kind: 'notify', buttons: [{ label: 'x', deviceId: TO, actionId: 'a.b' }] },
        { kind: 'command', target: { kind: 'devices', ids: [7] }, actionId: 'a.b' },
      ]),
    )
  })
})

async function storeWorld(afterScan?: () => Promise<void>) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'core-blocks',
    transport: w.transportFor('core-blocks'),
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  let clock = 1_000
  let ids = 0
  const actions = records.kind(coreBlocksRecordKinds.actions)
  // An edit that lands right after the scan page was read, before the row is written.
  const scanned = Object.create(actions, {
    query: {
      value: async (...args: Parameters<typeof actions.query>) => {
        const page = await actions.query(...args)
        await afterScan?.()
        return page
      },
    },
  })
  return new ActionsStore({
    actions: scanned,
    links: records.kind(coreBlocksRecordKinds['action-links']),
    now: () => (clock += 1),
    newId: () => `a${(ids += 1)}`,
  })
}

describe('ActionsStore re-pointing', () => {
  it('keeps an edit that lands between the scan and the write, and reports it', async () => {
    let edit: () => Promise<void> = async () => undefined
    const store = await storeWorld(() => edit())
    const made = await store.create({
      name: 'press',
      steps: [
        { kind: 'command', target: { kind: 'devices', ids: [FROM] }, actionId: 'button.press' },
      ],
    })
    edit = async () => {
      edit = async () => undefined
      await store.update(made.id, {
        name: 'renamed by the operator',
        steps: [
          {
            kind: 'command',
            target: { kind: 'devices', ids: [FROM, 7] },
            actionId: 'button.press',
          },
        ],
      })
    }
    const result = await store.repointStepDevices(FROM, TO, false)
    expect(result.map((r) => [r.actionId, r.outcome])).toEqual([[made.id, 'changed-meanwhile']])
    const kept = await store.get(made.id)
    expect(kept?.name).toBe('renamed by the operator')
    expect(JSON.stringify(kept?.steps)).toContain(`[${FROM},7]`)
  })

  it('rewrites the step targets on a real run and writes nothing on a dry run', async () => {
    const store = await storeWorld()
    const made = await store.create({
      name: 'press',
      steps: [
        { kind: 'command', target: { kind: 'devices', ids: [FROM] }, actionId: 'button.press' },
      ],
    })
    const dry = await store.repointStepDevices(FROM, TO, true)
    expect(dry.map((r) => r.outcome)).toEqual(['would-repoint'])
    expect(JSON.stringify((await store.get(made.id))?.steps)).toContain(`[${FROM}]`)

    const real = await store.repointStepDevices(FROM, TO, false)
    expect(real.map((r) => [r.actionId, r.outcome])).toEqual([[made.id, 'repointed']])
    expect(JSON.stringify((await store.get(made.id))?.steps)).toContain(`[${TO}]`)
    expect(await store.repointStepDevices(FROM, TO, false)).toEqual([])
  })

  it('moves a notify step that names the phone, nested, and names the survivor once', async () => {
    const store = await storeWorld()
    const tell = (id: number) => ({
      kind: 'notify' as const,
      targetId: `dominevo-app-${id}`,
      body: 'hi',
    })
    const made = await store.create({
      name: 'ring',
      steps: [
        tell(FROM),
        tell(TO),
        {
          kind: 'choose',
          branches: [
            {
              if: {
                kind: 'device-is',
                deviceId: 7,
                cap: 'switch',
                fieldPath: 'on',
                operator: 'eq',
                value: true,
              },
              steps: [tell(FROM), tell(TO)],
            },
          ],
        },
      ],
    })
    const dry = await store.repointStepDevices(FROM, TO, true)
    expect(dry.map((r) => r.outcome)).toEqual(['would-repoint'])
    const real = await store.repointStepDevices(FROM, TO, false)
    expect(real.map((r) => [r.actionId, r.outcome])).toEqual([[made.id, 'repointed']])
    const text = JSON.stringify((await store.get(made.id))?.steps)
    expect(text).not.toContain(`dominevo-app-${FROM}`)
    expect(text.split(`dominevo-app-${TO}`).length - 1).toBe(2)
    expect(await store.repointStepDevices(FROM, TO, false)).toEqual([])
  })

  it('moves the camera links onto the target, merged with the ones it has', async () => {
    const store = await storeWorld()
    await store.setLinks(FROM, ['internal:x', 'internal:shared'], 0)
    await store.setLinks(TO, ['internal:shared', 'internal:own'], 0)
    expect(await store.repointLinks(FROM, TO, true)).toEqual({ outcome: 'would-repoint', moved: 1 })
    expect(await store.linksOf(TO)).toEqual(['internal:shared', 'internal:own'])

    expect(await store.repointLinks(FROM, TO, false)).toEqual({ outcome: 'repointed', moved: 1 })
    expect(await store.linksOf(TO)).toEqual(['internal:shared', 'internal:own', 'internal:x'])
    expect(await store.repointLinks(99, TO, false)).toBeNull()
    // The folded child is removed next, so its links are left to go with it.
    expect(await store.linksOf(FROM)).toEqual(['internal:x', 'internal:shared'])
  })

  it('a device that stays gives its links away instead of sharing them', async () => {
    const store = await storeWorld()
    await store.setLinks(FROM, ['internal:x'], 0)
    expect(await store.repointLinks(FROM, TO, true, true)).toMatchObject({
      outcome: 'would-repoint',
    })
    expect(await store.linksOf(FROM)).toEqual(['internal:x'])
    await store.repointLinks(FROM, TO, false, true)
    expect(await store.linksOf(TO)).toEqual(['internal:x'])
    expect(await store.linksOf(FROM)).toEqual([])
    expect(await store.repointLinks(FROM, TO, false, true)).toBeNull()
  })

  it('re-points only the actions a selection accepts', async () => {
    const store = await storeWorld()
    const press = () => ({
      name: 'press',
      steps: [
        {
          kind: 'command' as const,
          target: { kind: 'devices' as const, ids: [FROM] },
          actionId: 'button.press',
        },
      ],
    })
    const child = await store.create(press())
    const own = await store.create(press())
    const out = await store.repointStepDevices(FROM, TO, false, (id) => id === child.id)
    expect(out.map((r) => r.actionId)).toEqual([child.id])
    expect(JSON.stringify((await store.get(own.id))?.steps)).toContain(`[${FROM}]`)
  })
})

function hookWorld(blocks: CoreBlock[], opts: { refuse?: string } = {}) {
  const writes: Array<{ blockId: string; composition: Composition }> = []
  const calls: string[] = []
  const checked: Composition[] = []
  const hook = createCoreBlocksRemovalHook({
    blocks: () => blocks,
    composed: memoryComposedDevices(new Map()),
    removeBlock: async () => {},
    retireClaims: async () => {},
    saveCode: async () => {},
    refOfDevice: async (id) => REFS.get(id) ?? null,
    checkComposition: async (_block, composition) => {
      checked.push(composition)
    },
    rewriteComposition: async (b, composition) => {
      if (opts.refuse !== undefined) throw new Error(opts.refuse)
      writes.push({ blockId: b.id, composition })
    },
    actions: {
      repointStepDevices: async (_f, _t, dryRun) => {
        calls.push(`steps:${dryRun}`)
        return [
          { actionId: 'internal:a1', name: 'press', outcome: 'repointed', detail: 'steps' },
          { actionId: 'internal:a2', name: 'odd', outcome: 'unreadable', detail: 'bad steps' },
        ]
      },
      repointLinks: async (_f, _t, dryRun) => {
        calls.push(`links:${dryRun}`)
        return { outcome: 'repointed', moved: 2 }
      },
    },
    schedulers: noSchedulers,
    templatePayload: async () => null,
    logger: logger(),
  })
  const run = async (
    dryRun: boolean,
    more: Partial<DeviceRepointInput> = {},
  ): Promise<DeviceRepointResult | undefined> =>
    hook.repointDeviceReferences?.({ fromDeviceId: FROM, toDeviceId: TO, dryRun, ...more })
  return { run, writes, calls, checked }
}

describe('core-blocks re-points compositions and actions', () => {
  it('rewrites a composition naming the device and reports the actions', async () => {
    const w = hookWorld([
      block('c1', linked(HOST_REF, METER_REF)),
      block('c2', linked(METER_REF, TO_REF)),
    ])
    const result = await w.run(false)
    expect(w.writes).toEqual([{ blockId: 'c1', composition: linked(TO_REF, METER_REF) }])
    expect(result?.references.map((r) => [r.kind, r.refId, r.outcome])).toEqual([
      ['composition', 'c1', 'repointed'],
      ['action', 'internal:a1', 'repointed'],
      ['action', 'internal:a2', 'cannot-repoint'],
      ['action', `links:${FROM}`, 'repointed'],
    ])
  })

  it('a dry run writes no composition and asks the actions for a dry run', async () => {
    const w = hookWorld([block('c1', linked(HOST_REF, METER_REF))])
    const result = await w.run(true)
    expect(w.writes).toEqual([])
    expect(w.calls).toEqual(['steps:true', 'links:true'])
    expect(result?.references[0]?.outcome).toBe('would-repoint')
  })

  it('a composition the composition API refuses is cannot-repoint with its reason', async () => {
    const w = hookWorld([block('c1', linked(HOST_REF, METER_REF))], {
      refuse: 'target already composed',
    })
    const result = await w.run(false)
    expect(result?.references[0]).toMatchObject({
      refId: 'c1',
      outcome: 'cannot-repoint',
      detail: 'target already composed',
    })
  })

  it('a hand-written composition is cannot-repoint and is not written', async () => {
    const hand: Composition = {
      target: { kind: 'existing', device: HOST_REF },
      features: [
        {
          kind: 'fields',
          cap: 'power-meter',
          fields: { power: { kind: 'code', code: 'return 1' } },
        },
      ],
    }
    const w = hookWorld([block('c1', hand)])
    const result = await w.run(false)
    expect(w.writes).toEqual([])
    expect(result?.references[0]).toMatchObject({ refId: 'c1', outcome: 'cannot-repoint' })
  })

  it('a selection moves only the compositions and links it names, and says it honoured it', async () => {
    const w = hookWorld([
      block('c1', linked(HOST_REF, METER_REF)),
      block('own', linked(METER_REF, HOST_REF)),
    ])
    const result = await w.run(false, {
      only: {
        refs: [
          { owner: 'core-blocks', kind: 'composition', refId: 'c1' },
          { owner: 'core-blocks', kind: 'action', refId: 'links:9' },
        ],
        recordedFor: 9,
      },
    })
    expect(w.writes.map((write) => write.blockId)).toEqual(['c1'])
    expect(result?.references.map((r) => r.refId)).toContain(`links:${FROM}`)
    expect(result?.references.map((r) => r.refId)).not.toContain('own')
    expect(result?.selected).toBe(true)
    const none = await hookWorld([block('c1', linked(HOST_REF, METER_REF))]).run(false, {
      only: { refs: [], recordedFor: 9 },
    })
    expect(none?.references.map((r) => r.refId)).not.toContain('c1')
    expect(none?.references.map((r) => r.refId)).not.toContain(`links:${FROM}`)
  })

  it('a dry run onto a device created later is judged with its known identity', async () => {
    const now = linked(HOST_REF, METER_REF)
    const w = hookWorld([block('c1', now)])
    const later = { toDeviceId: 777 }
    expect((await w.run(true, later))?.read).toBe('failed')
    const result = await w.run(true, { ...later, targetIdentity: TO_REF })
    expect(result?.references[0]).toMatchObject({ refId: 'c1', outcome: 'would-repoint' })
    expect(w.checked).toEqual([now])
    // A write needs the device: a remembered identity is not enough.
    expect((await w.run(false, { ...later, targetIdentity: TO_REF }))?.read).toBe('failed')
    expect(w.writes).toEqual([])
  })

  it('a dry run is judged without the customization that leaves the target first', async () => {
    const w = hookWorld([
      block('mine', linked(HOST_REF, METER_REF)),
      block('gone', linked(TO_REF, METER_REF)),
    ])
    const outcome = async (more: Partial<DeviceRepointInput>) =>
      (await w.run(true, more))?.references.find((r) => r.refId === 'mine')?.outcome
    expect(await outcome({})).toBe('cannot-repoint')
    const refs = [{ owner: 'core-blocks', kind: 'composition', refId: 'gone' }]
    expect(await outcome({ targetWithout: { refs } })).toBe('would-repoint')
  })

  it('a device with no identity row answers failed, never an empty ok', async () => {
    const hook = createCoreBlocksRemovalHook({
      blocks: () => [],
      composed: memoryComposedDevices(new Map()),
      removeBlock: async () => {},
      retireClaims: async () => {},
      saveCode: async () => {},
      refOfDevice: async () => null,
      checkComposition: async () => {},
      rewriteComposition: async () => {},
      actions: {
        repointStepDevices: async () => [],
        repointLinks: async () => null,
      },
      schedulers: noSchedulers,
      templatePayload: async () => null,
      logger: logger(),
    })
    const result = await hook.repointDeviceReferences?.({
      fromDeviceId: FROM,
      toDeviceId: TO,
      dryRun: true,
    })
    expect(result?.read).toBe('failed')
  })
})
