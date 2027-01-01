import {
  ALL_CAPABILITY_DEFINITIONS,
  buildCapabilityLookup,
  type Composition,
  type CompositionBlockState,
  type CompositionFieldsFeature,
  type CompositionListRead,
  CompositionSchema,
  type CompositionSourceRef,
  type CompositionView,
  type CoreBlock,
  compileHelper,
  composedDeviceRef,
  composedDeviceStableId,
  coreBlockComposition,
  DEFAULT_HISTORY_RETENTION,
  type DeviceReference,
  DeviceRole,
  DeviceType,
  ROOM_EXAMPLE_MOTION_SOURCES,
  ROOM_EXAMPLE_TEMPERATURE_SOURCES,
  ROOM_OCCUPANCY_WINDOW_MS,
  reducerForActive,
  roomCompositionExample,
  type StatisticHelperSpec,
} from '@dominevo/types'
import { customizationBlockName } from '@dominevo/types/node'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordingLogger } from '../../composer/__tests__/fixtures.js'
import {
  buildCompositionApi,
  buildCompositionWrites,
  type CompositionApiDeps,
  CompositionChangedError,
  IDENTITY_LINKS_USER_ID,
  linkContributionDeleteRefusal,
  linkReconcilerCaller,
} from '../composition-api.js'
import {
  type BoundCapView,
  describeCompositionSources,
  type SourceRowView,
} from '../composition-sources.js'
import { LinkContributionReconciler } from '../link-contributions.js'

type FieldMap = CompositionFieldsFeature['fields']

/** The named fields of `all`, those present only. */
function pick(all: FieldMap, ...paths: readonly string[]): FieldMap {
  return Object.fromEntries(Object.entries(all).filter(([path]) => paths.includes(path)))
}

const ROOM = roomCompositionExample({
  temperatureSources: ROOM_EXAMPLE_TEMPERATURE_SOURCES,
  motionSources: ROOM_EXAMPLE_MOTION_SOURCES,
  occupancyWindowMs: ROOM_OCCUPANCY_WINDOW_MS,
})
const CALLER = { userId: 'admin-1', isAdmin: true }
const NOT_LOADED = 'core_blocks has not loaded yet'

let stored: CoreBlock[]
let converged: number
let loaded: boolean
let rows: Map<string, SourceRowView[]>
let bindings: Map<number, BoundCapView[]>

const HA = 'provider-homeassistant'
const FEEDER = { addonId: HA, stableId: 'ha:b:dev:8dec' }
const FEEDER_ID = 50
const OTHER = { addonId: HA, stableId: 'ha:b:dev:other' }
/** The ROOM's sources bind these; a device with no entry in `bindings` reads as them. */
const ROOM_SOURCE_BINDINGS: readonly BoundCapView[] = [
  { capName: 'temperature-sensor', nativeAddonId: HA },
  { capName: 'motion', nativeAddonId: HA },
]

/**
 * Battery ADDED to a sensor that already has native `binary` and lacks battery
 * (D944: Customize only adds a capability the device does not provide).
 * `level` reads that device's own native `binary.on` — a self-read of a
 * field this composition does not write, so it is not a graph edge (D663 rule 5).
 */
function addBattery(expr = 'on ? 100 : 0', device = FEEDER): Composition {
  return CompositionSchema.parse({
    target: { kind: 'existing', device },
    features: [
      {
        kind: 'fields',
        cap: 'battery',
        fields: {
          level: {
            kind: 'expression',
            expr,
            bindings: {
              on: {
                kind: 'from',
                source: device,
                cap: 'binary',
                fieldPath: 'on',
              },
            },
          },
          charging: { kind: 'expression', expr: '"unknown"', bindings: {} },
          sleeping: { kind: 'expression', expr: 'false', bindings: {} },
          lastUpdated: { kind: 'expression', expr: 'now', bindings: {} },
        },
      },
    ],
  })
}

/**
 * Replaces the feeder's native `binary`. D944 refuses this before it can be
 * stored, so a self-read of the field a customization replaces is unreachable
 * through the API (`planComposition` never emits mode `replace`).
 */
function invertFeeder(device = FEEDER): Composition {
  return CompositionSchema.parse({
    target: { kind: 'existing', device },
    features: [
      {
        kind: 'fields',
        cap: 'binary',
        fields: {
          on: {
            kind: 'expression',
            expr: '!on',
            bindings: {
              on: {
                kind: 'from',
                source: device,
                cap: 'binary',
                fieldPath: 'on',
              },
            },
          },
        },
      },
    ],
  })
}

/** The ROOM, with its temperature read from another device instead of its sensors. */
function celsiusFrom(source: CompositionSourceRef): Composition {
  return {
    ...ROOM,
    features: ROOM.features.map((f) =>
      f.kind === 'fields' && f.cap === 'temperature-sensor'
        ? {
            ...f,
            fields: {
              ...f.fields,
              temperature: {
                kind: 'from' as const,
                source,
                cap: 'temperature-sensor',
                fieldPath: 'temperature',
              },
            },
          }
        : f,
    ),
  }
}

function compositionBlock(id: string, composition: Composition, updatedAt = 1): CoreBlock {
  return {
    id,
    name: `Room ${id}`,
    code: '',
    enabled: true,
    createdAt: 1,
    updatedAt,
    createdBy: 'u',
    status: 'stopped',
    lastChangedAt: 1,
    source: { kind: 'composition', composition },
  }
}

function loadedViews(read: CompositionListRead): readonly CompositionView[] {
  if (read.state !== 'loaded') throw new Error(`expected a loaded list, got ${read.reason}`)
  return read.views
}

/** Nothing refers to a helper's device unless the case says so. */
function helperReferences(
  over: Partial<CompositionApiDeps['helperReferences']> = {},
  references: readonly DeviceReference[] = [],
): CompositionApiDeps['helperReferences'] {
  return {
    blocks: () => stored,
    deviceIdOf: async () => 1901,
    deviceUse: async () => ({
      references: [...references],
      providers: [{ addonId: 'core-blocks', read: 'ok', error: null }],
    }),
    referenceOwners: async () => ['core-blocks'],
    registeredOwners: async () => ['core-blocks'],
    ...over,
  }
}

function deps(over: Partial<CompositionApiDeps> = {}): CompositionApiDeps {
  return {
    runningProposal: {
      listSeries: async () => [],
      query: async () => {
        throw new Error('no history in this spec')
      },
      retention: async () => DEFAULT_HISTORY_RETENTION,
      now: () => 0,
      logger: recordingLogger().logger,
    },
    store: {
      isLoaded: () => loaded,
      list: () => stored,
      get: (id) => stored.find((b) => b.id === id) ?? null,
      createComposition: async (input, by) => {
        const block: CoreBlock = {
          ...compositionBlock(`b${stored.length + 1}`, input.composition),
          name: input.name,
          enabled: input.enabled,
          createdBy: by,
        }
        stored = [...stored, block]
        return block
      },
      // Persists like the real store: the patch lands and `updatedAt` moves forward.
      updateComposition: async (id, patch) => {
        const found = stored.find((b) => b.id === id)
        if (found === undefined) throw new Error(`core block not found: ${id}`)
        const updated: CoreBlock = {
          ...found,
          ...(patch.name === undefined ? {} : { name: patch.name }),
          ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
          ...(patch.composition === undefined
            ? {}
            : {
                source: { kind: 'composition', composition: patch.composition },
              }),
          updatedAt: found.updatedAt + 1,
        }
        stored = stored.map((b) => (b.id === id ? updated : b))
        return updated
      },
    },
    describe: (sources, targets) =>
      describeCompositionSources(
        {
          listByAddon: async (addonId) => rows.get(addonId) ?? [],
          bindings: async (deviceId) => bindings.get(deviceId) ?? ROOM_SOURCE_BINDINGS,
        },
        sources,
        targets,
      ),
    lookupCap: buildCapabilityLookup(ALL_CAPABILITY_DEFINITIONS),
    composerStates: async (ids): Promise<readonly CompositionBlockState[]> =>
      ids.map((blockId) => ({
        blockId,
        deviceId: 1901,
        status: 'running',
        fields: [],
      })),
    convergeSoon: () => {
      converged += 1
    },
    convergeForClaims: async () => {
      converged += 1
      return []
    },
    logger: recordingLogger().logger,
    capabilityDefinitions: ALL_CAPABILITY_DEFINITIONS,
    helperReferences: helperReferences(),
    ...over,
  }
}

beforeEach(() => {
  stored = []
  converged = 0
  loaded = true
  const sensor = DeviceType.Sensor
  rows = new Map([
    [
      HA,
      [
        ...ROOM_EXAMPLE_TEMPERATURE_SOURCES.map((r, i) => ({
          id: 11 + i,
          stableId: r.stableId,
          type: sensor,
        })),
        ...ROOM_EXAMPLE_MOTION_SOURCES.map((r, i) => ({
          id: 21 + i,
          stableId: r.stableId,
          type: sensor,
        })),
        { id: FEEDER_ID, stableId: FEEDER.stableId, type: sensor },
        { id: 60, stableId: OTHER.stableId, type: sensor },
      ],
    ],
  ])
  bindings = new Map([
    [FEEDER_ID, [{ capName: 'binary', nativeAddonId: HA }]],
    [60, [{ capName: 'binary', nativeAddonId: HA }]],
  ])
})

describe('createComposition', () => {
  it('stores a valid room and converges at once', async () => {
    const { block } = await buildCompositionApi(deps()).createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    expect(block.source?.kind).toBe('composition')
    expect(converged).toBe(1)
  })

  it('refuses a missing source BY NAME and stores nothing', async () => {
    rows.set('provider-homeassistant', [])
    await expect(
      buildCompositionApi(deps()).createComposition({
        block: { name: 'Room', enabled: true, composition: ROOM },
        caller: CALLER,
      }),
    ).rejects.toThrow('sensor.living_room_temperature` does not exist')
    expect(stored).toEqual([])
    expect(converged).toBe(0)
  })

  it('refuses when the owning addon cannot be listed — unreadable, never stored unchecked (D49)', async () => {
    const api = buildCompositionApi(
      deps({
        describe: (sources, targets) =>
          describeCompositionSources(
            {
              listByAddon: async () => {
                throw new Error('ETIMEDOUT')
              },
              bindings: async () => [],
            },
            sources,
            targets,
          ),
      }),
    )
    await expect(
      api.createComposition({
        block: { name: 'Room', enabled: true, composition: ROOM },
        caller: CALLER,
      }),
    ).rejects.toThrow('ETIMEDOUT')
    expect(stored).toEqual([])
  })

  it("surfaces the store's not-loaded refusal by name rather than validating against an empty table", async () => {
    loaded = false
    await expect(
      buildCompositionApi(deps()).createComposition({
        block: { name: 'Room', enabled: true, composition: ROOM },
        caller: CALLER,
      }),
    ).rejects.toThrow(NOT_LOADED)
    expect(stored).toEqual([])
  })
})

describe('updateComposition', () => {
  it('re-points a statistic that still publishes a number; a new one may not', async () => {
    for (const id of [60, FEEDER_ID]) {
      bindings.set(id, [{ capName: 'temperature-sensor', nativeAddonId: HA }])
    }
    const numberOver = (source: CompositionSourceRef): Composition => {
      const compiled = compileHelper({
        kind: 'statistic',
        stat: 'max',
        window: { kind: 'rolling', span: '24h' },
        source: { source, cap: 'temperature-sensor', fieldPath: 'temperature' },
      })
      if (!compiled.ok) throw new Error('the helper does not compile')
      const { target, features } = compiled.composition
      const [first, ...rest] = features
      if (target.kind !== 'new' || first === undefined || first.kind !== 'fields') {
        throw new Error('unexpected shape')
      }
      const value = first.fields['temperature']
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
    const api = buildCompositionApi(deps())
    await expect(
      api.createComposition({
        block: { name: 'Warmest', enabled: true, composition: numberOver(FEEDER) },
        caller: CALLER,
      }),
    ).rejects.toThrow('helper-mismatch')
    stored = [compositionBlock('b1', numberOver(FEEDER))]
    const { block } = await api.updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition: numberOver(OTHER) },
      caller: CALLER,
    })
    expect(coreBlockComposition(block)).toEqual(numberOver(OTHER))
  })

  it('validates a changed composition exactly as create does', async () => {
    const api = buildCompositionApi(deps())
    const { block } = await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    rows.set('provider-homeassistant', [])
    await expect(
      api.updateComposition({
        blockId: block.id,
        expectedUpdatedAt: block.updatedAt,
        block: { composition: ROOM },
        caller: CALLER,
      }),
    ).rejects.toThrow('does not exist')
    expect(converged).toBe(1)
  })

  it("surfaces the store's own refusal (unknown block) unchanged", async () => {
    await expect(
      buildCompositionApi(deps()).updateComposition({
        blockId: 'nope',
        expectedUpdatedAt: 1,
        block: { name: 'x' },
        caller: CALLER,
      }),
    ).rejects.toThrow('core block not found: nope')
  })

  it('refuses an edit made against a version that has since changed — BY NAME, never last-write-wins', async () => {
    const api = buildCompositionApi(deps())
    const { block } = await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    const read = block.updatedAt
    await api.updateComposition({
      blockId: block.id,
      expectedUpdatedAt: read,
      block: { name: 'Lounge' },
      caller: CALLER,
    })
    await expect(
      api.updateComposition({
        blockId: block.id,
        expectedUpdatedAt: read,
        block: { name: 'Den' },
        caller: CALLER,
      }),
    ).rejects.toThrow(`changed since you read it: stored updatedAt ${read + 1}, yours ${read}`)
    await expect(
      api.updateComposition({
        blockId: block.id,
        expectedUpdatedAt: read,
        block: { name: 'Den' },
        caller: CALLER,
      }),
    ).rejects.toBeInstanceOf(CompositionChangedError)
    expect(stored[0]?.name).toBe('Lounge')
  })

  it('two concurrent updates that would close a cycle: the second is judged AFTER the first lands, and refused naming the cycle', async () => {
    stored = [compositionBlock('b1', ROOM), compositionBlock('b2', ROOM)]
    rows.set('composer', [
      {
        id: 1901,
        stableId: composedDeviceStableId('b1'),
        type: DeviceType.Sensor,
      },
      {
        id: 1902,
        stableId: composedDeviceStableId('b2'),
        type: DeviceType.Sensor,
      },
    ])
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let reads = 0
    const base = deps()
    const api = buildCompositionApi(
      deps({
        // The FIRST source read stalls: the window in which an unserialized
        // second save would be judged against a store without the first.
        describe: async (sources, targets) => {
          reads += 1
          if (reads === 1) await gate
          return base.describe(sources, targets)
        },
      }),
    )
    const aReadsB = api.updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition: celsiusFrom(composedDeviceRef('b2')) },
      caller: CALLER,
    })
    const bReadsA = api.updateComposition({
      blockId: 'b2',
      expectedUpdatedAt: 1,
      block: { composition: celsiusFrom(composedDeviceRef('b1')) },
      caller: CALLER,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    release()
    const [first, second] = await Promise.allSettled([aReadsB, bReadsA])
    expect(first.status).toBe('fulfilled')
    expect(second.status).toBe('rejected')
    if (second.status === 'rejected') expect(String(second.reason)).toContain('[cycle]')
  })

  it('judges the candidate IN PLACE of its stored version — an edge it drops is no longer a cycle', async () => {
    // Stored: A reads B, B reads A (a loop an earlier release let through).
    stored = [
      compositionBlock('b1', celsiusFrom(composedDeviceRef('b2'))),
      compositionBlock('b2', celsiusFrom(composedDeviceRef('b1'))),
    ]
    rows.set('composer', [
      {
        id: 1902,
        stableId: composedDeviceStableId('b2'),
        type: DeviceType.Sensor,
      },
    ])
    const { block } = await buildCompositionApi(deps()).updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition: ROOM },
      caller: CALLER,
    })
    expect(block.updatedAt).toBe(2)
  })
})

describe('validateComposition', () => {
  it('reports a cycle through a stored composition', async () => {
    const api = buildCompositionApi(deps())
    const { block } = await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    const loop = celsiusFrom(composedDeviceRef(block.id))
    const result = await api.validateComposition({
      composition: loop,
      blockId: block.id,
    })
    expect(result.ok).toBe(false)
    expect(result.problems.map((p) => p.code)).toContain('cycle')
    // No unreadable device in the loop: the plain message, unchanged.
    expect(result.problems.find((p) => p.code === 'cycle')?.message).toMatch(
      /^a field reads itself: composer\/composed-b1#temperature-sensor\.temperature → /,
    )
    expect(stored).toHaveLength(1)
  })

  it('returns every refusal with its code and path, and writes nothing', async () => {
    rows.set('provider-homeassistant', [])
    const result = await buildCompositionApi(deps()).validateComposition({
      composition: ROOM,
    })
    expect(result.ok).toBe(false)
    expect(result.problems.every((p) => p.code === 'source-missing')).toBe(true)
    expect(result.problems.map((p) => p.path)).toContain('features[0].fields.temperature')
    expect(stored).toEqual([])
    expect(converged).toBe(0)
  })

  it('refuses to judge before the table has loaded — an empty peer set would hide a cycle', async () => {
    loaded = false
    await expect(
      buildCompositionApi(deps()).validateComposition({ composition: ROOM }),
    ).rejects.toThrow(NOT_LOADED)
  })
})

describe('get / list', () => {
  it('say UNREACHABLE — not absent — when the composer cannot answer (D315)', async () => {
    const api = buildCompositionApi(
      deps({
        composerStates: async () => {
          throw new Error('ECONNREFUSED')
        },
      }),
    )
    await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    const views = loadedViews(await api.listCompositions({}))
    expect(views[0]?.state).toEqual({
      kind: 'unreachable',
      error: 'ECONNREFUSED',
    })
  })

  it('answer the composer state per block', async () => {
    const api = buildCompositionApi(deps())
    const { block } = await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    const read = await api.getComposition({ blockId: block.id })
    if (read.state !== 'loaded') throw new Error(read.reason)
    expect(read.view?.state).toMatchObject({
      kind: 'answered',
      state: { status: 'running', deviceId: 1901 },
    })
  })

  it('answer null for a composer that has no state for the block, and list only compositions', async () => {
    const code: CoreBlock = {
      id: 'c1',
      name: 'Code',
      code: 'export default 0',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
      createdBy: 'x',
      status: 'running',
      lastChangedAt: 1,
    }
    stored = [code]
    const api = buildCompositionApi(deps({ composerStates: async () => [] }))
    await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    const views = loadedViews(await api.listCompositions({}))
    expect(views.map((v) => v.block.name)).toEqual(['Room'])
    expect(views[0]?.state).toEqual({ kind: 'answered', state: null })
    expect(await api.getComposition({ blockId: 'c1' })).toEqual({
      state: 'loaded',
      view: null,
    })
  })

  it('answer NOT-LOADED — never "none" — before the table has been read (D315)', async () => {
    stored = [compositionBlock('b1', ROOM)]
    loaded = false
    const api = buildCompositionApi(deps())
    expect(await api.listCompositions({})).toEqual({
      state: 'not-loaded',
      reason: NOT_LOADED,
    })
    expect(await api.getComposition({ blockId: 'b1' })).toEqual({
      state: 'not-loaded',
      reason: NOT_LOADED,
    })
  })
})

describe('customizing an existing device (D663, D944)', () => {
  const customize = (composition = addBattery()) => ({
    block: { enabled: true, composition },
    caller: CALLER,
  })

  it('getCustomization answers NOT-LOADED — never null — before the table has been read (D315)', async () => {
    loaded = false
    expect(await buildCompositionApi(deps()).getCustomization(FEEDER)).toEqual({
      state: 'not-loaded',
      reason: NOT_LOADED,
    })
  })

  it('a client-sent name on a customization is refused BY NAME, and nothing is stored', async () => {
    await expect(
      buildCompositionApi(deps()).createComposition({
        block: { name: 'Feeder', enabled: true, composition: addBattery() },
        caller: CALLER,
      }),
    ).rejects.toThrow(
      "a customization has no name of its own — the device's name is shown; omit `name`",
    )
    expect(stored).toEqual([])
    expect(converged).toBe(0)
  })

  it('the refusal line is tagged with the device the customization targets (final review M-8, D391)', async () => {
    const log = recordingLogger()
    await expect(
      buildCompositionApi(deps({ logger: log.logger })).createComposition({
        block: { name: 'Feeder', enabled: true, composition: addBattery() },
        caller: CALLER,
      }),
    ).rejects.toThrow('a customization has no name of its own')
    const refusals = log.lines.filter((l) => l.message === 'composition save refused')
    expect(refusals).toHaveLength(1)
    expect(refusals[0]?.extras).toMatchObject({
      tags: { deviceId: FEEDER_ID },
    })
  })

  it('without a name, the server stores the DERIVED name (S2)', async () => {
    const { block } = await buildCompositionApi(deps()).createComposition(customize())
    expect(block.name).toBe('customize:provider-homeassistant/ha:b:dev:8dec')
    expect(stored.map((b) => b.name)).toEqual(['customize:provider-homeassistant/ha:b:dev:8dec'])
  })

  it('a NEW device without a name is refused by name', async () => {
    await expect(
      buildCompositionApi(deps()).createComposition({
        block: { enabled: true, composition: ROOM },
        caller: CALLER,
      }),
    ).rejects.toThrow('a new device needs a name')
    expect(stored).toEqual([])
  })

  it('a second customization of the same device is refused as duplicate-target naming the first block; the first block edits itself freely', async () => {
    const api = buildCompositionApi(deps())
    const { block: a } = await api.createComposition(customize())
    const second = api.createComposition(customize(addBattery('on ? 0 : 100')))
    await expect(second).rejects.toThrow('[duplicate-target]')
    await expect(second).rejects.toThrow(`block \`${a.id}\``)
    expect(stored).toHaveLength(1)
    const { block: edited } = await api.updateComposition({
      blockId: a.id,
      expectedUpdatedAt: a.updatedAt,
      block: { composition: addBattery('on ? 0 : 100') },
      caller: CALLER,
    })
    expect(edited.updatedAt).toBe(a.updatedAt + 1)
  })

  it('a customization that replaces a native capability is refused (D944) — a self-read of the replaced field can no longer be stored', async () => {
    // D663 rule 5 stored a replace whose self-read was the native value, so it
    // was not a cycle. That save is unreachable: the override is refused by name
    // and nothing is stored.
    await expect(
      buildCompositionApi(deps()).createComposition(customize(invertFeeder())),
    ).rejects.toThrow('[native-capability-replace]')
    await expect(
      buildCompositionApi(deps()).createComposition(customize(invertFeeder())),
    ).rejects.toThrow('binary')
    expect(stored).toEqual([])
    expect(converged).toBe(0)
  })

  it("a stored customization's self-read of a native field it does not compose is not a cycle — an unrelated save is not refused", async () => {
    const api = buildCompositionApi(deps())
    await api.createComposition(customize())
    const { block } = await api.createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    expect(block.name).toBe('Room')
  })

  /** The FEEDER's bindings do not read; every other device reads as a ROOM source. */
  const feederUnreadable = () =>
    deps({
      describe: (sources, targets) =>
        describeCompositionSources(
          {
            listByAddon: async (addonId) => rows.get(addonId) ?? [],
            bindings: async (deviceId) => {
              if (deviceId === FEEDER_ID) throw new Error('EHOSTDOWN')
              return ROOM_SOURCE_BINDINGS
            },
          },
          sources,
          targets,
        ),
    })

  it("another customization's UNREADABLE device never blocks an unrelated save — its self-reads are over-approximated, not refused", async () => {
    await buildCompositionApi(deps()).createComposition(customize())
    const { block } = await buildCompositionApi(feederUnreadable()).createComposition({
      block: { name: 'Room', enabled: true, composition: ROOM },
      caller: CALLER,
    })
    expect(block.name).toBe('Room')
    expect(stored).toHaveLength(2)
  })

  it('a save that would cycle through an unreadable customized device is refused NAMING that device', async () => {
    // b1 (the candidate) → q1 → FEEDER → b1: q1 reads the feeder, whose stored
    // customization reads b1; the feeder's bindings do not read.
    const feederReadsRoom = CompositionSchema.parse({
      target: { kind: 'existing', device: FEEDER },
      features: [
        {
          kind: 'fields',
          cap: 'temperature-sensor',
          fields: {
            temperature: {
              kind: 'from',
              source: composedDeviceRef('b1'),
              cap: 'temperature-sensor',
              fieldPath: 'temperature',
            },
          },
        },
      ],
    })
    stored = [
      compositionBlock('b1', ROOM),
      compositionBlock('q1', celsiusFrom(FEEDER)),
      compositionBlock('p1', feederReadsRoom),
    ]
    rows.set('composer', [
      {
        id: 1901,
        stableId: composedDeviceStableId('q1'),
        type: DeviceType.Sensor,
      },
    ])
    await expect(
      buildCompositionApi(feederUnreadable()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: { composition: celsiusFrom(composedDeviceRef('q1')) },
        caller: CALLER,
      }),
    ).rejects.toThrow(
      'possible cycle through `provider-homeassistant/ha:b:dev:8dec` — its state could not be read (EHOSTDOWN)',
    )
    expect(stored[0]?.updatedAt).toBe(1)
  })

  it('C-1: a real cycle through the candidate and an unreadable device is refused even when the DFS names only the artefact loop', async () => {
    // FEEDER's customization p1 (stored FIRST, so its nodes are walked first)
    // ADDS battery — the device has no native battery (D944). Unread, so nothing
    // is replaced and every self-read of a field it writes is an edge:
    //   level reads charging (own output) and b1's temperature;
    //   charging reads level (own output).
    // q1 relays FEEDER charging; the candidate b1 reads q1.
    // Real cycle: b1 → q1 → FEEDER.charging → FEEDER.level → b1.
    // Artefact: FEEDER.level ↔ FEEDER.charging.
    const room = composedDeviceRef('b1')
    const feeder = CompositionSchema.parse({
      target: { kind: 'existing', device: FEEDER },
      features: [
        {
          kind: 'fields',
          cap: 'battery',
          fields: {
            level: {
              kind: 'expression',
              expr: 'charging ? c : 0',
              bindings: {
                charging: {
                  kind: 'from',
                  source: FEEDER,
                  cap: 'battery',
                  fieldPath: 'charging',
                },
                c: {
                  kind: 'from',
                  source: room,
                  cap: 'temperature-sensor',
                  fieldPath: 'temperature',
                },
              },
            },
            charging: {
              kind: 'expression',
              expr: 'level > 0 ? "dc" : "unknown"',
              bindings: {
                level: {
                  kind: 'from',
                  source: FEEDER,
                  cap: 'battery',
                  fieldPath: 'level',
                },
              },
            },
            sleeping: { kind: 'expression', expr: 'false', bindings: {} },
            lastUpdated: { kind: 'expression', expr: 'now', bindings: {} },
          },
        },
      ],
    })
    const relay = CompositionSchema.parse({
      ...ROOM,
      features: ROOM.features.map((f) =>
        f.kind === 'fields' && f.cap === 'temperature-sensor'
          ? {
              ...f,
              fields: {
                ...f.fields,
                temperature: {
                  kind: 'from',
                  source: FEEDER,
                  cap: 'battery',
                  fieldPath: 'charging',
                },
              },
            }
          : f,
      ),
    })
    stored = [
      compositionBlock('p1', feeder),
      compositionBlock('q1', relay),
      compositionBlock('b1', ROOM),
    ]
    rows.set('composer', [
      {
        id: 1901,
        stableId: composedDeviceStableId('q1'),
        type: DeviceType.Sensor,
      },
    ])
    await expect(
      buildCompositionApi(feederUnreadable()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: { composition: celsiusFrom(composedDeviceRef('q1')) },
        caller: CALLER,
      }),
    ).rejects.toThrow(
      'possible cycle through `provider-homeassistant/ha:b:dev:8dec` — its state could not be read (EHOSTDOWN)',
    )
    expect(stored.find((b) => b.id === 'b1')?.updatedAt).toBe(1)
  })

  it('an editor rename of a composed device writes the device name after the block save', async () => {
    const writes: Array<{ blockId: string; name: string }> = []
    stored = [compositionBlock('b1', ROOM)]
    const api = buildCompositionApi(
      deps({
        writeComposedDeviceName: async (blockId, name) => {
          writes.push({ blockId, name })
        },
      }),
    )
    const before = stored[0]
    if (before === undefined) throw new Error('the block was not stored')
    const { block } = await api.updateComposition({
      blockId: before.id,
      expectedUpdatedAt: before.updatedAt,
      block: { name: 'Garden' },
      caller: CALLER,
    })
    expect(block.name).toBe('Garden')
    expect(stored[0]?.name).toBe('Garden')
    expect(writes).toEqual([{ blockId: 'b1', name: 'Garden' }])
  })

  it('the device row is the name: get and list show it when the stored block name drifted', async () => {
    stored = [compositionBlock('b1', ROOM)]
    const api = buildCompositionApi(
      deps({
        readComposedDeviceNames: async () => new Map([['b1', 'TV Daniel (Hisense)']]),
      }),
    )
    const listed = loadedViews(await api.listCompositions({}))
    expect(listed[0]?.block.name).toBe('TV Daniel (Hisense)')
    const got = await api.getComposition({ blockId: 'b1' })
    expect(got.state === 'loaded' ? got.view?.block.name : null).toBe('TV Daniel (Hisense)')
  })

  it('a rename that repeats the stored block name still reaches a device that drifted from it', async () => {
    const writes: string[] = []
    stored = [compositionBlock('b1', ROOM)]
    const before = stored[0]
    if (before === undefined) throw new Error('the block was not stored')
    const api = buildCompositionApi(
      deps({
        readComposedDeviceNames: async () => new Map([['b1', 'Drifted']]),
        writeComposedDeviceName: async (_blockId, name) => {
          writes.push(name)
        },
      }),
    )
    await api.updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: before.updatedAt,
      block: { name: before.name },
      caller: CALLER,
    })
    expect(writes).toEqual([before.name])
  })

  it('a failed device-name write does not undo the block save', async () => {
    const log = recordingLogger()
    stored = [compositionBlock('b1', ROOM)]
    const api = buildCompositionApi(
      deps({
        logger: log.logger,
        writeComposedDeviceName: async () => {
          throw new Error('device row locked')
        },
      }),
    )
    const before = stored[0]
    if (before === undefined) throw new Error('the block was not stored')
    const { block } = await api.updateComposition({
      blockId: before.id,
      expectedUpdatedAt: before.updatedAt,
      block: { name: 'Garden' },
      caller: CALLER,
    })
    expect(block.name).toBe('Garden')
    expect(log.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warn',
          message: expect.stringContaining('device name was not written'),
        }),
      ]),
    )
  })

  it('updateComposition cannot move a customization to another device, nor give it a name', async () => {
    const writes: string[] = []
    const api = buildCompositionApi(
      deps({
        writeComposedDeviceName: async (_blockId, name) => {
          writes.push(name)
        },
      }),
    )
    const { block: a } = await api.createComposition(customize())
    await expect(
      api.updateComposition({
        blockId: a.id,
        expectedUpdatedAt: a.updatedAt,
        block: { composition: addBattery('on ? 100 : 0', OTHER) },
        caller: CALLER,
      }),
    ).rejects.toThrow(
      "a customization's device cannot be changed — delete it and customize the other device",
    )
    await expect(
      api.updateComposition({
        blockId: a.id,
        expectedUpdatedAt: a.updatedAt,
        block: { name: 'Feeder' },
        caller: CALLER,
      }),
    ).rejects.toThrow('a customization has no name of its own')
    expect(stored[0]?.updatedAt).toBe(a.updatedAt)
    expect(writes).toEqual([])
  })

  it('the system re-point moves a customization onto another device, renames it after the new device, and an operator save still cannot', async () => {
    const writes = buildCompositionWrites(deps())
    const { block: a } = await writes.api.createComposition(customize())
    const moved = await writes.repoint.repointComposition({
      blockId: a.id,
      expectedUpdatedAt: a.updatedAt,
      composition: addBattery('on ? 100 : 0', OTHER),
    })
    expect(coreBlockComposition(moved)?.target).toEqual({ kind: 'existing', device: OTHER })
    expect(moved.id).toBe(a.id)
    expect(moved.name).toBe(customizationBlockName(OTHER))
    expect(stored.map((b) => b.id)).toEqual([a.id])
    const view = await writes.api.getCustomization(OTHER)
    expect(view.state === 'loaded' ? view.view?.block.id : null).toBe(a.id)
    await expect(
      writes.api.updateComposition({
        blockId: a.id,
        expectedUpdatedAt: moved.updatedAt,
        block: { composition: addBattery('on ? 100 : 0', FEEDER) },
        caller: CALLER,
      }),
    ).rejects.toThrow("a customization's device cannot be changed")
  })

  it('the system re-point refuses to give a device a second customization, and writes nothing', async () => {
    const writes = buildCompositionWrites(deps())
    const { block: a } = await writes.api.createComposition(customize())
    const { block: b } = await writes.api.createComposition(
      customize(addBattery('on ? 1 : 0', OTHER)),
    )
    await expect(
      writes.repoint.repointComposition({
        blockId: a.id,
        expectedUpdatedAt: a.updatedAt,
        composition: addBattery('on ? 100 : 0', OTHER),
      }),
    ).rejects.toThrow(`already has the customization "${b.id}"`)
    expect(stored.find((x) => x.id === a.id)?.updatedAt).toBe(a.updatedAt)
    expect(coreBlockComposition(stored.find((x) => x.id === a.id) ?? a)?.target).toEqual({
      kind: 'existing',
      device: FEEDER,
    })
  })

  it('a check is judged without a customization that leaves the device first', async () => {
    const writes = buildCompositionWrites(deps())
    const { block: a } = await writes.api.createComposition(customize())
    const { block: b } = await writes.api.createComposition(
      customize(addBattery('on ? 1 : 0', OTHER)),
    )
    const input = {
      blockId: a.id,
      expectedUpdatedAt: a.updatedAt,
      composition: addBattery('on ? 100 : 0', OTHER),
    }
    await expect(writes.repoint.checkRepoint(input)).rejects.toThrow('already has')
    await expect(
      writes.repoint.checkRepoint({ ...input, leaving: new Set([b.id]) }),
    ).resolves.toBeUndefined()
  })

  describe('a fold re-point validates against the declared post-fold shape (planning#1204)', () => {
    const MATTER = 'matter-broker'
    const PARENT = { addonId: MATTER, stableId: 'matter:inst-X:1' }
    const CHILD = { addonId: MATTER, stableId: 'matter:inst-X:1-1' }
    const CONTACT = { addonId: HA, stableId: 'ha:contact:door' }

    /** The lock-door-sensor customization: native lock state, overridden by a door contact. */
    function lockDoor(lock: CompositionSourceRef): Composition {
      return CompositionSchema.parse({
        target: { kind: 'existing', device: lock },
        features: [
          {
            kind: 'fields',
            customizeKind: 'lock-door-sensor',
            cap: 'lock-control',
            fields: {
              state: {
                kind: 'expression',
                expr: 'native == "jammed" ? native : (x ? "door-open" : native)',
                bindings: {
                  native: { kind: 'from', source: lock, cap: 'lock-control', fieldPath: 'state' },
                  x: { kind: 'from', source: CONTACT, cap: 'contact', fieldPath: 'entryOpen' },
                },
              },
            },
          },
        ],
      })
    }

    beforeEach(() => {
      rows.set(MATTER, [
        { id: 70, stableId: PARENT.stableId, type: DeviceType.Container },
        { id: 71, stableId: CHILD.stableId, type: DeviceType.Lock },
      ])
      rows.set(HA, [
        ...(rows.get(HA) ?? []),
        { id: 72, stableId: CONTACT.stableId, type: DeviceType.Sensor },
      ])
      bindings.set(70, [])
      bindings.set(71, [{ capName: 'lock-control', nativeAddonId: MATTER }])
      bindings.set(72, [{ capName: 'contact', nativeAddonId: HA }])
    })

    it('the child customization is valid, and its fold re-point lands on the container that becomes a lock', async () => {
      const writes = buildCompositionWrites(deps())
      const { block } = await writes.api.createComposition({
        block: { enabled: true, composition: lockDoor(CHILD) },
        caller: CALLER,
      })
      const moved = await writes.repoint.repointComposition({
        blockId: block.id,
        expectedUpdatedAt: block.updatedAt,
        composition: lockDoor(PARENT),
        postFold: { type: DeviceType.Lock, folded: CHILD, into: PARENT },
      })
      expect(coreBlockComposition(moved)?.target).toEqual({ kind: 'existing', device: PARENT })
    })

    it('the same re-point without the post-fold shape is judged against the container and refused', async () => {
      const writes = buildCompositionWrites(deps())
      const { block } = await writes.api.createComposition({
        block: { enabled: true, composition: lockDoor(CHILD) },
        caller: CALLER,
      })
      await expect(
        writes.repoint.repointComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          composition: lockDoor(PARENT),
        }),
      ).rejects.toThrow('wrong-device-type')
    })

    it('the dry-run check gives the same answer as the write, and writes nothing', async () => {
      const writes = buildCompositionWrites(deps())
      const { block } = await writes.api.createComposition({
        block: { enabled: true, composition: lockDoor(CHILD) },
        caller: CALLER,
      })
      const input = {
        blockId: block.id,
        expectedUpdatedAt: block.updatedAt,
        composition: lockDoor(PARENT),
      }
      await expect(
        writes.repoint.checkRepoint({
          ...input,
          postFold: { type: DeviceType.Lock, folded: CHILD, into: PARENT },
        }),
      ).resolves.toBeUndefined()
      await expect(writes.repoint.checkRepoint(input)).rejects.toThrow('wrong-device-type')
      expect(stored.find((b) => b.id === block.id)?.updatedAt).toBe(block.updatedAt)
    })
  })

  describe('a fold re-point judges the device folded into as a source too (planning#1462)', () => {
    const BOARDS = 'provider-boards'
    const PARENT = { addonId: BOARDS, stableId: 'board:1' }
    const CHILD = { addonId: BOARDS, stableId: 'board:1:relay' }
    const SECOND = { addonId: BOARDS, stableId: 'plug:2' }
    const POST_FOLD = { type: DeviceType.Switch, folded: CHILD, into: PARENT }

    const switchGroup = (first: CompositionSourceRef): Composition => {
      const compiled = compileHelper({
        kind: 'group',
        templateId: 'switch',
        aggregate: reducerForActive('at-least-one'),
        active: 'at-least-one',
        members: [first, SECOND].map((source) => ({ source, cap: 'switch', fieldPath: 'on' })),
      })
      if (!compiled.ok) throw new Error(compiled.problems.map((p) => p.message).join('; '))
      return compiled.composition
    }

    /** Another device, customised with a value read from the board's control. */
    const customised = (source: CompositionSourceRef): Composition =>
      CompositionSchema.parse({
        target: { kind: 'existing', device: FEEDER },
        features: addBattery().features.map((feature) =>
          feature.kind !== 'fields'
            ? feature
            : {
                ...feature,
                fields: {
                  ...feature.fields,
                  level: {
                    kind: 'expression',
                    expr: 'on ? 100 : 0',
                    bindings: { on: { kind: 'from', source, cap: 'switch', fieldPath: 'on' } },
                  },
                },
              },
        ),
      })

    beforeEach(() => {
      rows.set(BOARDS, [
        { id: 80, stableId: PARENT.stableId, type: DeviceType.Container },
        { id: 81, stableId: CHILD.stableId, type: DeviceType.Switch },
        { id: 82, stableId: SECOND.stableId, type: DeviceType.Switch },
      ])
      bindings.set(80, [{ capName: 'temperature-sensor', nativeAddonId: BOARDS }])
      bindings.set(81, [{ capName: 'switch', nativeAddonId: BOARDS }])
      bindings.set(82, [{ capName: 'switch', nativeAddonId: BOARDS }])
    })

    describe.each([
      ['a switch group whose member is the child', switchGroup],
      ['another device customised with the child', customised],
    ] as const)('%s', (_name, using) => {
      const saved = async () => {
        const writes = buildCompositionWrites(deps())
        const composition = using(CHILD)
        const { block } = await writes.api.createComposition({
          block: {
            enabled: true,
            composition,
            ...(composition.target.kind === 'new' ? { name: 'Both relays' } : {}),
          },
          caller: CALLER,
        })
        const input = {
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          composition: using(PARENT),
        }
        return { writes, block, input }
      }

      it('the dry-run check accepts it and writes nothing', async () => {
        const { writes, block, input } = await saved()
        await expect(
          writes.repoint.checkRepoint({ ...input, postFold: POST_FOLD }),
        ).resolves.toBeUndefined()
        expect(stored.find((b) => b.id === block.id)).toEqual(block)
      })

      it('the re-point is written and names the board', async () => {
        const { writes, input } = await saved()
        const moved = await writes.repoint.repointComposition({ ...input, postFold: POST_FOLD })
        expect(coreBlockComposition(moved)).toEqual(using(PARENT))
      })

      it('without the declared shape it is judged against the board as it is, refused, and not written', async () => {
        const { writes, block, input } = await saved()
        await expect(writes.repoint.repointComposition(input)).rejects.toThrow('has no `switch`')
        expect(stored.find((b) => b.id === block.id)).toEqual(block)
      })

      it('a board that takes another kind of control is still refused', async () => {
        const { writes, block, input } = await saved()
        bindings.set(81, [{ capName: 'motion', nativeAddonId: BOARDS }])
        await expect(
          writes.repoint.repointComposition({ ...input, postFold: POST_FOLD }),
        ).rejects.toThrow('has no `switch`')
        expect(stored.find((b) => b.id === block.id)).toEqual(block)
      })
    })

    it('a control the board leaves behind when it changes form is not counted as its own', async () => {
      const writes = buildCompositionWrites(deps())
      const { block } = await writes.api.createComposition({
        block: { enabled: true, composition: customised(CHILD) },
        caller: CALLER,
      })
      bindings.set(80, [{ capName: 'switch', nativeAddonId: BOARDS }])
      bindings.set(81, [{ capName: 'motion', nativeAddonId: BOARDS }])
      await expect(
        writes.repoint.checkRepoint({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          composition: customised(PARENT),
          postFold: { ...POST_FOLD, replaces: true },
        }),
      ).rejects.toThrow('has no `switch`')
    })
  })

  it('a target whose bindings cannot be read refuses the save as target-unreadable, and nothing is stored', async () => {
    const api = buildCompositionApi(
      deps({
        describe: (sources, targets) =>
          describeCompositionSources(
            {
              listByAddon: async (addonId) => rows.get(addonId) ?? [],
              bindings: async () => {
                throw new Error('ETIMEDOUT')
              },
            },
            sources,
            targets,
          ),
      }),
    )
    await expect(api.createComposition(customize())).rejects.toThrow('[target-unreadable]')
    expect(stored).toEqual([])
  })

  it('getCustomization finds the block by its TARGET, and answers view null for a device with none', async () => {
    const api = buildCompositionApi(deps())
    const { block: a } = await api.createComposition(customize())
    const found = await api.getCustomization(FEEDER)
    if (found.state !== 'loaded') throw new Error(found.reason)
    expect(found.view?.block.id).toBe(a.id)
    expect(found.view?.state).toMatchObject({
      kind: 'answered',
      state: { blockId: a.id },
    })
    expect(await api.getCustomization(OTHER)).toEqual({
      state: 'loaded',
      view: null,
    })
  })

  it('plans a camera doorbell as ADD when its binding names no native owner', async () => {
    const camera = {
      addonId: 'provider-hikvision',
      stableId: 'mac-40acbf-test',
    }
    rows.set('provider-hikvision', [
      { id: 101, stableId: camera.stableId, type: DeviceType.Camera },
    ])
    bindings.set(101, [{ capName: 'doorbell', nativeAddonId: '' }])
    const composition = CompositionSchema.parse({
      target: { kind: 'existing', device: camera },
      features: [
        {
          kind: 'fields',
          cap: 'doorbell',
          fields: {
            lastPressedAt: { kind: 'expression', expr: 'null', bindings: {} },
            pressCountSinceStart: {
              kind: 'expression',
              expr: '0',
              bindings: {},
            },
          },
        },
      ],
    })

    const verdict = await buildCompositionApi(deps()).validateComposition({
      composition,
    })

    expect(verdict.ok).toBe(true)
    expect(verdict.features).toEqual([{ featureIndex: 0, cap: 'doorbell', mode: 'add' }])
  })
})

describe('listComposableCaps (G2, D676)', () => {
  it('lists what a pet feeder can be given, from the same blockers the validator uses', async () => {
    const api = buildCompositionApi(deps())
    const { caps } = await api.listComposableCaps({
      deviceType: DeviceType.PetFeeder,
    })
    expect(caps.map((c) => c.cap)).toEqual(expect.arrayContaining(['battery', 'consumables']))
    expect(caps.map((c) => c.cap)).not.toContain('device-status')
  })

  it('proposeRunningThreshold reads through the history ports of the deps', async () => {
    const asked: number[] = []
    const api = buildCompositionApi(
      deps({
        runningProposal: {
          ...deps().runningProposal,
          listSeries: async (deviceId) => {
            asked.push(deviceId)
            return []
          },
        },
      }),
    )
    const answer = await api.proposeRunningThreshold({
      deviceId: 42,
      cap: 'power-meter',
      fieldPath: 'power',
    })
    expect(asked).toEqual([42])
    expect(answer).toMatchObject({
      state: 'insufficient',
      reason: 'no-history',
    })
  })
})

describe('a feature an identity link contributed (D1063)', () => {
  const LINK_ID = 'poe-power:x/port-7|ha/feeder'
  const LINKS_CALLER = linkReconcilerCaller()
  const stampedBattery = (enabled?: boolean): Composition => {
    const base = addBattery()
    return {
      ...base,
      features: base.features.map((f) =>
        f.kind === 'fields'
          ? {
              ...f,
              contributedBy: { linkId: LINK_ID },
              ...(enabled === undefined ? {} : { enabled }),
            }
          : f,
      ),
    }
  }

  it('an operator removing it is refused as link-contribution-removed: switch it off instead', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    await expect(
      buildCompositionApi(deps()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: { composition: { ...stampedBattery(), features: [] } },
        caller: CALLER,
      }),
    ).rejects.toThrow(/link-contribution-removed.*switch it off/)
    expect(coreBlockFeatures('b1')).toHaveLength(1)
  })

  it('deleting a block that holds one is refused by name; a block without one may go', () => {
    expect(linkContributionDeleteRefusal(compositionBlock('b1', stampedBattery()))).toMatch(
      /link-contribution-removed.*switch it off instead/,
    )
    expect(linkContributionDeleteRefusal(compositionBlock('b2', addBattery()))).toBeNull()
  })

  it('the operator switching it off is accepted, and the stamp stays', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    await buildCompositionApi(deps()).updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition: stampedBattery(false) },
      caller: CALLER,
    })
    expect(coreBlockFeatures('b1')[0]).toMatchObject({
      enabled: false,
      contributedBy: { linkId: LINK_ID },
    })
  })

  it('the reconciler withdraws the LAST stamp through the real composition API: an empty features list is stored', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    const api = buildCompositionApi(deps())
    const log = recordingLogger()
    const reconciler = new LinkContributionReconciler({
      listLinks: async () => ({ status: 'answered', links: [] }),
      deviceIdOf: async () => FEEDER_ID,
      boundCaps: async () => [],
      blocks: () => stored,
      create: async () => {
        throw new Error('nothing to create')
      },
      update: async (block, composition) => {
        await api.updateComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          block: { composition },
          caller: LINKS_CALLER,
        })
      },
      remove: async () => {},
      logger: log.logger,
    })
    await reconciler.pass()
    expect(coreBlockFeatures('b1')).toEqual([])
    expect(log.lines.filter((l) => l.level === 'warn')).toEqual([])
    const withdrawn = log.lines.find((l) => l.message.includes('withdrawn'))
    expect(withdrawn?.extras).toMatchObject({ tags: { deviceId: FEEDER_ID } })
  })

  it('the reconciler withdraws a stamp from an ORPHAN customization: its host was removed, the target-missing check does not block taking it back', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    rows.set(
      HA,
      (rows.get(HA) ?? []).filter((r) => r.stableId !== FEEDER.stableId),
    )
    const api = buildCompositionApi(deps())
    const log = recordingLogger()
    const reconciler = new LinkContributionReconciler({
      listLinks: async () => ({ status: 'answered', links: [] }),
      deviceIdOf: async () => null,
      boundCaps: async () => [],
      blocks: () => stored,
      create: async () => {
        throw new Error('nothing to create')
      },
      update: async (block, composition) => {
        await api.updateComposition({
          blockId: block.id,
          expectedUpdatedAt: block.updatedAt,
          block: { composition },
          caller: LINKS_CALLER,
        })
      },
      remove: async () => {},
      logger: log.logger,
    })
    await reconciler.pass()
    expect(coreBlockFeatures('b1')).toEqual([])
    expect(log.lines.filter((l) => l.level === 'warn')).toEqual([])
  })

  /** The stamped battery cut down to some of its fields, unstamped — what a partial withdrawal stores. */
  const remainder = (
    fields: (all: FieldMap) => FieldMap,
    helper?: Composition['helper'],
  ): Composition => {
    const base = stampedBattery()
    return {
      ...base,
      ...(helper === undefined ? {} : { helper }),
      features: base.features.map((f) => {
        if (f.kind !== 'fields') return f
        const { contributedBy: _stamp, ...rest } = f
        return { ...rest, fields: fields(f.fields) }
      }),
    }
  }
  const orphanHost = (): void => {
    rows.set(
      HA,
      (rows.get(HA) ?? []).filter((r) => r.stableId !== FEEDER.stableId),
    )
  }
  const GROUP_HELPER: Composition['helper'] = {
    kind: 'group',
    templateId: 'temperature',
    aggregate: 'mean',
    members: [{ source: OTHER, cap: 'temperature-sensor', fieldPath: 'temperature' }],
  }

  it('a partial withdrawal by the reconciler (a subset of the stamped fields, same values) lands on an orphan', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    orphanHost()
    const next = remainder((all) => pick(all, 'charging', 'sleeping'))
    await buildCompositionApi(deps()).updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition: next },
      caller: linkReconcilerCaller(),
    })
    expect(coreBlockFeatures('b1')).toEqual(next.features)
  })

  it.each([
    [
      'adds a field the stamp never had',
      remainder((all) => ({
        ...all,
        ...Object.fromEntries(Object.entries(pick(all, 'charging')).map(([, v]) => ['extra', v])),
      })),
    ],
    [
      'changes a stamped field’s value',
      remainder((all) => ({
        ...all,
        charging: { kind: 'expression', expr: '"yes"', bindings: {} },
      })),
    ],
    ['changes the helper', remainder((all) => all, GROUP_HELPER)],
  ] as const)('a reconciler write to an orphan that %s is judged: target-missing refuses it', async (_label, next) => {
    stored = [compositionBlock('b1', stampedBattery())]
    orphanHost()
    await expect(
      buildCompositionApi(deps()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: { composition: next },
        caller: linkReconcilerCaller(),
      }),
    ).rejects.toThrow(/target-missing/)
  })

  it.each([
    ['an operator', CALLER],
    [
      'a caller that only NAMES the reconciler (a wire-supplied identity)',
      { userId: IDENTITY_LINKS_USER_ID, isAdmin: true },
    ],
  ] as const)('the same partial withdrawal from %s is judged: target-missing refuses it', async (_label, caller) => {
    stored = [compositionBlock('b1', stampedBattery())]
    orphanHost()
    await expect(
      buildCompositionApi(deps()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: {
          composition: remainder((all) => pick(all, 'charging', 'sleeping')),
        },
        caller,
      }),
    ).rejects.toThrow(/target-missing/)
  })

  it('a caller that only NAMES the reconciler cannot remove a stamped feature', async () => {
    stored = [compositionBlock('b1', stampedBattery())]
    await expect(
      buildCompositionApi(deps()).updateComposition({
        blockId: 'b1',
        expectedUpdatedAt: 1,
        block: { composition: { ...stampedBattery(), features: [] } },
        caller: { userId: IDENTITY_LINKS_USER_ID, isAdmin: true },
      }),
    ).rejects.toThrow(/link-contribution-removed/)
  })

  it('an operator write of a customization asks for a link reconcile; the reconciler’s own write does not', async () => {
    const written: string[] = []
    const api = buildCompositionApi(
      deps({
        compositionWritten: (_target, caller) => written.push(caller.userId),
      }),
    )
    const { block } = await api.createComposition({
      block: { enabled: true, composition: addBattery() },
      caller: CALLER,
    })
    await api.updateComposition({
      blockId: block.id,
      expectedUpdatedAt: block.updatedAt,
      block: { composition: addBattery('on ? 50 : 0') },
      caller: LINKS_CALLER,
    })
    expect(written).toEqual([CALLER.userId])
  })
})

describe('planning#1763: a source that is not up yet', () => {
  it.each([
    ['the link reconciler', linkReconcilerCaller(), []],
    ['an operator', CALLER, ['composition save refused']],
  ] as const)('refused for %s: the problems travel with the error', async (_who, caller, warns) => {
    const log = recordingLogger()
    await expect(
      buildCompositionApi(deps({ logger: log.logger })).createComposition({
        block: { name: 'C', enabled: true, composition: celsiusFrom(OTHER) },
        caller,
      }),
    ).rejects.toMatchObject({
      name: 'CompositionRefusedError',
      problems: [expect.objectContaining({ code: 'source-capability-missing' })],
    })
    expect(log.lines.filter((l) => l.level === 'warn').map((l) => l.message)).toEqual([...warns])
  })
})

function coreBlockFeatures(blockId: string): readonly Composition['features'][number][] {
  const found = stored.find((b) => b.id === blockId)
  return found?.source?.kind === 'composition' ? found.source.composition.features : []
}

describe('a save that would change where a helper publishes its reading (planning#1804)', () => {
  const HOT: DeviceReference = {
    kind: 'notification-rule',
    owner: 'dashboards',
    refId: 'r1',
    label: 'Hot day',
    effect: 'kept',
  }

  beforeEach(() => {
    bindings.set(FEEDER_ID, [{ capName: 'temperature-sensor', nativeAddonId: HA }])
  })

  function statistic(
    stat: StatisticHelperSpec['stat'],
    span: '24h' | '7d' = '24h',
  ): StatisticHelperSpec {
    return {
      kind: 'statistic',
      stat,
      window: { kind: 'rolling', span },
      source: { source: FEEDER, cap: 'temperature-sensor', fieldPath: 'temperature' },
    }
  }

  function typed(spec: StatisticHelperSpec): Composition {
    const compiled = compileHelper(spec)
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems))
    return compiled.composition
  }

  /** The body the template wrote before: a bare number. */
  function numbered(spec: StatisticHelperSpec): Composition {
    const body = typed(spec)
    const [first, ...rest] = body.features
    if (body.target.kind !== 'new' || first === undefined || first.kind !== 'fields') {
      throw new Error('unexpected shape')
    }
    const value = first.fields['temperature']
    const clock = first.fields['lastFetchedAt']
    if (value === undefined || clock === undefined) throw new Error('unexpected fields')
    return {
      ...body,
      target: { ...body.target, role: DeviceRole.NumericSensor },
      features: [
        { kind: 'fields', cap: 'numeric-sensor', fields: { value, lastFetchedAt: clock } },
        ...rest,
      ],
    }
  }

  function save(over: Partial<CompositionApiDeps>, composition: Composition, name?: string) {
    return buildCompositionApi(deps(over)).updateComposition({
      blockId: 'b1',
      expectedUpdatedAt: 1,
      block: { composition, ...(name === undefined ? {} : { name }) },
      caller: CALLER,
    })
  }

  const referenced = () => ({ helperReferences: helperReferences({}, [HOT]) })

  it('refuses the typed body for a referenced number helper, and stores nothing', async () => {
    stored = [compositionBlock('b1', numbered(statistic('max')))]
    const before = stored
    await expect(save(referenced(), typed(statistic('max')))).rejects.toThrow(
      /kind of reading would change.*notification-rule "Hot day"/,
    )
    expect(stored).toBe(before)
    expect(converged).toBe(0)
  })

  it('saves it when nothing refers to the device', async () => {
    stored = [compositionBlock('b1', numbered(statistic('max')))]
    const { block } = await save({}, typed(statistic('max')))
    expect(coreBlockComposition(block)?.target).toMatchObject({ role: 'temperature-sensor' })
  })

  it('refuses min to count on a referenced temperature helper', async () => {
    stored = [compositionBlock('b1', typed(statistic('min')))]
    const before = stored
    await expect(save(referenced(), typed(statistic('count')))).rejects.toThrow(
      /kind of reading would change/,
    )
    expect(stored).toBe(before)
  })

  it('names a composition that reads the device', async () => {
    const reader = compileHelper({
      ...statistic('max'),
      source: {
        source: composedDeviceRef('b1'),
        cap: 'temperature-sensor',
        fieldPath: 'temperature',
      },
    })
    if (!reader.ok) throw new Error('the reader does not compile')
    stored = [
      compositionBlock('b1', typed(statistic('max'))),
      compositionBlock('b2', reader.composition),
    ]
    await expect(save({}, typed(statistic('count')))).rejects.toThrow('composition "Room b2"')
  })

  const fails = async (): Promise<never> => {
    throw new Error('ETIMEDOUT')
  }

  it.each<[string, Partial<CompositionApiDeps['helperReferences']>]>([
    ['an owner is absent', { referenceOwners: async () => ['core-blocks', 'exports'] }],
    [
      'an owner fails its read',
      {
        deviceUse: async () => ({
          references: [],
          providers: [{ addonId: 'core-blocks', read: 'failed', error: 'late' }],
        }),
      },
    ],
    ['the read rejects', { deviceUse: fails }],
    ['the device is not listed', { deviceIdOf: async () => null }],
  ])('refuses when %s, saying it could not be checked', async (_name, over) => {
    stored = [compositionBlock('b1', typed(statistic('max')))]
    const before = stored
    await expect(
      save({ helperReferences: helperReferences(over) }, typed(statistic('count'))),
    ).rejects.toThrow(/could not be checked.*try again/)
    expect(stored).toBe(before)
  })

  it('never reads references for a rename or a window change', async () => {
    stored = [compositionBlock('b1', typed(statistic('max')))]
    const refuse = { deviceIdOf: fails, deviceUse: fails, referenceOwners: fails }
    const { block } = await save(
      { helperReferences: helperReferences(refuse) },
      typed(statistic('max', '7d')),
      'Warmest',
    )
    expect(block.name).toBe('Warmest')
  })
})
