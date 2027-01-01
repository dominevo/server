/**
 * A statistic helper saved as a bare number becomes the temperature or humidity
 * sensor its source says it is (planning#1804), in place and once, unless
 * something may read `numeric-sensor.value` of its device.
 */

import {
  type Composition,
  compileHelper,
  composedDeviceStableId,
  coreBlockComposition,
  type DeviceReference,
  DeviceRole,
  type DeviceUse,
  type StatisticHelperSpec,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  armHelperReadingUpgrade,
  HelperReadingUpgrade,
  numberStatisticOutput,
} from '../helper-reading-upgrade.js'
import { coreBlockStoreHarness, recordingLogger } from './fixtures.js'

const STATION = { addonId: 'demo', stableId: 'station' }

function statistic(fieldPath: string): StatisticHelperSpec {
  return {
    kind: 'statistic',
    stat: 'max',
    window: { kind: 'rolling', span: '24h' },
    source: { source: STATION, cap: 'weather-station', fieldPath },
  }
}

/** The composition as the template wrote it before: a bare number. */
function stored(spec: StatisticHelperSpec): Composition {
  const compiled = compileHelper(spec)
  if (!compiled.ok) throw new Error('the helper does not compile')
  const { target, features } = compiled.composition
  const [first, ...rest] = features
  if (target.kind !== 'new' || first === undefined || first.kind !== 'fields') {
    throw new Error('unexpected shape')
  }
  const value = Object.values(first.fields)[0]
  const clock = first.fields['lastFetchedAt']
  if (value === undefined || clock === undefined) throw new Error('unexpected fields')
  return {
    ...compiled.composition,
    target: { ...target, role: DeviceRole.NumericSensor },
    features: [
      { kind: 'fields', cap: 'numeric-sensor', fields: { value, lastFetchedAt: clock } },
      ...rest,
    ],
  }
}

const own: DeviceReference = {
  kind: 'composition',
  owner: 'core-blocks',
  refId: 'b1',
  label: 'Warmest outside',
  effect: 'deleted-with-device',
}

function use(references: readonly DeviceReference[], failed = false): DeviceUse {
  return {
    references: [...references],
    providers: [
      { addonId: 'core-blocks', read: 'ok', error: null },
      { addonId: 'dashboards', read: failed ? 'failed' : 'ok', error: failed ? 'late' : null },
    ],
  }
}

/** A store holding `compositions` as blocks `b1`, `b2`, … and an upgrade over it. */
async function run(input: {
  readonly compositions: readonly Composition[]
  readonly use?: DeviceUse
  readonly owners?: readonly string[]
  readonly registered?: readonly string[]
  readonly loaded?: () => boolean
}) {
  let next = 0
  const store = await coreBlockStoreHarness(recordingLogger().logger, {
    now: () => 1_000,
    newId: () => `b${(next += 1)}`,
  })
  await store.load()
  for (const composition of input.compositions) {
    const block = await store.createComposition(
      { name: 'Warmest outside', enabled: false, composition },
      'u7',
    )
    await store.setTags(block.id, ['garden'])
  }
  const saved: Composition[] = []
  const reads: number[] = []
  const log = recordingLogger()
  const upgrade = new HelperReadingUpgrade({
    blocks: () => (input.loaded?.() === false ? null : store.list()),
    deviceIdOf: async () => 41,
    deviceUse: async (deviceId) => {
      reads.push(deviceId)
      return input.use ?? use([own])
    },
    registeredOwners: async () => input.registered ?? ['core-blocks', 'dashboards'],
    referenceOwners: async () => input.owners ?? ['core-blocks', 'dashboards'],
    save: async (block, composition) => {
      saved.push(composition)
      await store.updateComposition(block.id, { composition })
    },
    logger: log.logger,
  })
  return { upgrade, saved, store, reads, lines: log.lines }
}

describe('a statistic helper saved as a number', () => {
  it('takes the temperature output in place and keeps the rest, once', async () => {
    const before = stored(statistic('temperature'))
    const { upgrade, saved, store } = await run({ compositions: [before] })
    expect(await upgrade.run()).toEqual({ pending: 0 })
    expect(await upgrade.run()).toEqual({ pending: 0 })
    expect(saved).toHaveLength(1)
    const block = store.get('b1')
    // What the operator set on the block is not the template's to change.
    expect(block).toMatchObject({
      name: 'Warmest outside',
      enabled: false,
      createdBy: 'u7',
      tags: ['garden'],
    })
    const after = block === null ? null : coreBlockComposition(block)
    expect(after?.target).toMatchObject({ kind: 'new', role: 'temperature-sensor' })
    expect(after?.helper).toEqual(before.helper)
    expect(after?.features[0]).toMatchObject({ kind: 'fields', cap: 'temperature-sensor' })
    expect(after?.features.slice(1)).toEqual(before.features.slice(1))
  })

  it('is left alone when something else refers to its device', async () => {
    const rule: DeviceReference = {
      kind: 'notification-rule',
      owner: 'dashboards',
      refId: 'r1',
      label: 'Hot day',
      effect: 'kept',
    }
    const { upgrade, saved } = await run({
      compositions: [stored(statistic('temperature'))],
      use: use([own, rule]),
    })
    expect(await upgrade.run()).toEqual({ pending: 0 })
    expect(saved).toEqual([])
  })

  it('is left alone when another composition reads it', async () => {
    const reader = compileHelper({
      ...statistic('temperature'),
      source: {
        source: { addonId: 'composer', stableId: composedDeviceStableId('b1') },
        cap: 'numeric-sensor',
        fieldPath: 'value',
      },
    })
    if (!reader.ok) throw new Error('the reader does not compile')
    const { upgrade, saved } = await run({
      compositions: [stored(statistic('temperature')), reader.composition],
    })
    await upgrade.run()
    expect(saved).toEqual([])
  })

  it.each([
    ['an owner could not read', { use: use([own], true) }],
    ['an owner has not answered yet', { owners: ['core-blocks', 'dashboards', 'exports'] }],
  ])('waits while %s', async (_name, input) => {
    const { upgrade, saved } = await run({
      compositions: [stored(statistic('temperature'))],
      ...input,
    })
    expect(await upgrade.run()).toEqual({ pending: 1 })
    expect(saved).toEqual([])
  })

  it('reads no helper while an owner is not there, and names it in one warning', async () => {
    const { upgrade, reads, lines } = await run({
      compositions: [stored(statistic('temperature')), stored(statistic('humidity'))],
      owners: ['core-blocks', 'dashboards', 'exports'],
    })
    expect(await upgrade.run()).toEqual({ pending: 2 })
    expect(await upgrade.run()).toEqual({ pending: 2 })
    expect(reads).toEqual([])
    expect(lines.filter((line) => line.level === 'warn')).toMatchObject([
      { extras: { meta: { owners: ['exports'], helpers: 2 } } },
    ])
  })

  it('reads one helper per pass while an owner fails its reads', async () => {
    const { upgrade, reads, lines } = await run({
      compositions: [stored(statistic('temperature')), stored(statistic('humidity'))],
      use: use([own], true),
    })
    expect(await upgrade.run()).toEqual({ pending: 2 })
    expect(await upgrade.run()).toEqual({ pending: 2 })
    expect(reads).toHaveLength(2)
    expect(lines.filter((line) => line.level === 'warn')).toHaveLength(1)
  })

  it('says "may be used by" a composition it cannot judge', async () => {
    const compiled = compileHelper({
      ...statistic('temperature'),
      source: {
        source: { addonId: 'composer', stableId: composedDeviceStableId('b1') },
        cap: 'numeric-sensor',
        fieldPath: 'value',
      },
    })
    if (!compiled.ok) throw new Error('the reader does not compile')
    const [first] = compiled.composition.features
    if (first === undefined || first.kind !== 'fields') throw new Error('unexpected shape')
    const handWritten: Composition = {
      ...compiled.composition,
      helper: undefined,
      features: [
        { ...first, fields: { ...first.fields, extra: { kind: 'code', code: 'return 1' } } },
      ],
    }
    const { upgrade, saved, lines } = await run({
      compositions: [stored(statistic('temperature')), handWritten],
    })
    await upgrade.run()
    expect(saved).toEqual([])
    expect(lines.find((line) => line.level === 'warn')?.extras).toMatchObject({
      meta: { holders: ['may be used by composition "Warmest outside"'] },
    })
  })

  it('waits while the stored blocks are not read yet, then converts', async () => {
    let loaded = false
    const { upgrade, saved, lines } = await run({
      compositions: [stored(statistic('temperature'))],
      loaded: () => loaded,
    })
    expect(await upgrade.run()).toEqual({ pending: 1 })
    expect(await upgrade.run()).toEqual({ pending: 1 })
    expect(saved).toEqual([])
    expect(lines.filter((line) => line.level === 'warn')).toHaveLength(1)
    loaded = true
    expect(await upgrade.run()).toEqual({ pending: 0 })
    expect(saved).toHaveLength(1)
  })

  it('a pressure stays a number', () => {
    expect(numberStatisticOutput(stored(statistic('pressure')))).toBeNull()
  })
})

describe('the passes while a helper waits', () => {
  it('are 1, 5, 30 minutes and then hourly apart', async () => {
    vi.useFakeTimers()
    try {
      const at: number[] = []
      const start = Date.now()
      const upgrade = await run({ compositions: [stored(statistic('temperature'))] })
      vi.spyOn(upgrade.upgrade, 'run').mockImplementation(async () => {
        at.push((Date.now() - start) / 60_000)
        return { pending: 1 }
      })
      const stop = armHelperReadingUpgrade(upgrade.upgrade, recordingLogger().logger)
      await vi.advanceTimersByTimeAsync(156 * 60_000)
      stop()
      expect(at).toEqual([1, 6, 36, 96, 156])
    } finally {
      vi.useRealTimers()
    }
  })
})
