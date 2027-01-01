/**
 * The order of one apply at boot: a block on an EXISTING device (a doorbell fed
 * by a switch) gets its runtime, sources and claims before the composer declares
 * its OWN rows, which is slow on a loaded hub. A press made before the restart
 * never rings. Driven through `Composer.apply` over the `FakeHub`.
 */
import {
  COMPOSER_ADDON_ID,
  type ComposerApplyInput,
  type Composition,
  CompositionSchema,
  type CompositionSourceRef,
  composedDeviceStableId,
  DeviceType,
  EventCategory,
  type SystemEvent,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ComposedDeviceHandle } from '../composed-device.js'
import { Composer, type ComposerDeclareResult } from '../composer.js'
import { SourceTracker } from '../source-tracker.js'
import {
  FakeHub,
  FakeTarget,
  FakeTimer,
  LOOKUP_CAP,
  type RecordingLogger,
  recordingLogger,
} from './fixtures.js'

const SWITCH: CompositionSourceRef = { addonId: 'provider-a', stableId: 'switch-1' }
const CAM: CompositionSourceRef = { addonId: 'provider-a', stableId: 'cam-1' }
const SWITCH_ID = 51
const CAM_ID = 52
const OWN_ID = 1900
const NOW = 1_000_000

function doorbellFrom(source: CompositionSourceRef): Composition {
  const read = (fieldPath: string) => ({ kind: 'from', source, cap: 'binary', fieldPath })
  return CompositionSchema.parse({
    target: { kind: 'existing', device: CAM },
    features: [
      {
        kind: 'fields',
        cap: 'doorbell',
        fields: {
          lastPressedAt: {
            kind: 'expression',
            expr: 'rose(active, changedAt)',
            bindings: { active: read('on'), changedAt: read('lastChangedAt') },
          },
          pressCountSinceStart: {
            kind: 'expression',
            expr: 'count(lastPressedAt)',
            bindings: {
              lastPressedAt: {
                kind: 'from',
                source: CAM,
                cap: 'doorbell',
                fieldPath: 'lastPressedAt',
              },
            },
          },
        },
      },
    ],
  })
}

const NEW_DEVICE: Composition = CompositionSchema.parse({
  target: { kind: 'new', type: DeviceType.Sensor },
  features: [
    {
      kind: 'fields',
      cap: 'binary',
      fields: {
        on: { kind: 'from', source: SWITCH, cap: 'binary', fieldPath: 'on' },
        lastChangedAt: { kind: 'from', source: SWITCH, cap: 'binary', fieldPath: 'lastChangedAt' },
      },
    },
  ],
})

type Block = ComposerApplyInput['blocks'][number]

function block(id: string, composition: Composition): Block {
  return { id, name: id, enabled: true, updatedAt: 1, composition }
}

function input(blocks: readonly Block[]): ComposerApplyInput {
  return {
    integrationId: 'int_blocks',
    storeLoaded: true,
    blocks: [...blocks],
    restartBlockIds: [],
    unreadableBlocks: [],
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

let hub: FakeHub
let log: RecordingLogger
let emitted: SystemEvent[]
let clock: number
/** What the declaration does: `hang` never answers. */
let declaring: 'answer' | 'hang'
let declareCalls: number

function makeComposer(): Composer {
  log = recordingLogger()
  const ports = hub.ports(log.logger)
  return new Composer({
    logger: log.logger,
    tracker: new SourceTracker(ports),
    lookupCap: LOOKUP_CAP,
    readPersisted: async () => {
      clock += 40
      return []
    },
    declare: async (_integrationId, devices): Promise<ComposerDeclareResult> => {
      declareCalls += 1
      hub.calls.push('declare')
      if (declaring === 'hang' && devices.length > 0) {
        return new Promise<ComposerDeclareResult>(() => undefined)
      }
      clock += 700
      const handles = new Map<string, ComposedDeviceHandle>()
      for (const d of devices) {
        hub.add({ addonId: COMPOSER_ADDON_ID, stableId: d.stableId }, OWN_ID, {
          binary: { on: false, lastChangedAt: 3 },
        })
        handles.set(d.stableId, new FakeTarget(OWN_ID, d.name))
      }
      return { devices: handles }
    },
    devices: {
      setName: async () => undefined,
      decommission: async () => undefined,
      setRole: async () => undefined,
      applyDerivedSpec: async () => undefined,
    },
    claims: hub.claimsApi(),
    events: { emit: (event) => emitted.push(event) },
    readExistingTargetCap: async (deviceId, capName) => {
      const read = await ports.readSlice(deviceId, capName, 'effective')
      return read.kind === 'slice' ? read.slice : null
    },
    describeTarget: (deviceId) => ports.readBoundCaps(deviceId),
    now: () => clock,
    newTimer: () => new FakeTimer(),
  })
}

const rings = () => emitted.filter((e) => e.category === EventCategory.DoorbellOnPressed)

async function press(composer: Composer, at: number): Promise<void> {
  const slice = { on: true, lastChangedAt: at }
  hub.setSlice(SWITCH_ID, 'binary', slice)
  await composer.onStateChanged({ deviceId: SWITCH_ID, capName: 'binary', slice })
  await flush()
}

beforeEach(() => {
  hub = new FakeHub()
  hub.add(SWITCH, SWITCH_ID, { binary: { on: false, lastChangedAt: 10 } })
  hub.add(CAM, CAM_ID, {}, DeviceType.Camera)
  emitted = []
  clock = NOW
  declaring = 'answer'
  declareCalls = 0
})

/** A fresh composer whose two boot reads are confirmed (both read empty twice). */
async function seeded(): Promise<Composer> {
  const composer = makeComposer()
  await composer.apply(input([]))
  await composer.apply(input([]))
  hub.calls.length = 0
  return composer
}

describe('planning#1763: existing targets do not wait for the own rows', () => {
  const blocks = () => [block('own', NEW_DEVICE), block('bell', doorbellFrom(SWITCH))]

  it('claims the doorbell and rings on a press while the declaration never answers', async () => {
    declaring = 'hang'
    const composer = await seeded()
    void composer.apply(input(blocks()))
    await flush()

    expect(hub.calls).toContain(`claim:${CAM_ID}#doorbell`)
    expect(composer.getStates(['bell'])[0]?.status).toBe('running')
    await press(composer, clock + 1)
    expect(rings()).toHaveLength(1)
  })

  it('does not ring for a switch already on since before the restart, declaration pending', async () => {
    declaring = 'hang'
    hub.setSlice(SWITCH_ID, 'binary', { on: true, lastChangedAt: 20 })
    const composer = await seeded()
    void composer.apply(input(blocks()))
    await flush()
    await composer.onStateChanged({
      deviceId: SWITCH_ID,
      capName: 'binary',
      slice: { on: true, lastChangedAt: 20 },
    })
    await flush()

    expect(hub.calls).toContain(`claim:${CAM_ID}#doorbell`)
    expect(rings()).toEqual([])
    expect(hub.claim(CAM_ID, 'doorbell')?.values['pressCountSinceStart']).toBe(0)
  })

  it('claims nothing before both boot reads are confirmed', async () => {
    declaring = 'hang'
    const composer = makeComposer()
    await composer.apply(input(blocks()))
    await flush()
    expect(hub.calls.filter((c) => c.startsWith('claim:') || c === 'declare')).toEqual([])
  })

  it('a block reading a device the composer declares in the same apply works in it', async () => {
    const own = { addonId: COMPOSER_ADDON_ID, stableId: composedDeviceStableId('own') }
    const composer = await seeded()
    const result = await composer.apply(
      input([block('own', NEW_DEVICE), block('bell', doorbellFrom(own))]),
    )
    await flush()

    expect(hub.calls.indexOf('declare')).toBeLessThan(hub.calls.indexOf(`claim:${CAM_ID}#doorbell`))
    expect(result.blocks.map((b) => [b.blockId, b.status])).toEqual([
      ['own', 'running'],
      ['bell', 'running'],
    ])
    expect(hub.claim(CAM_ID, 'doorbell')).toBeDefined()
  })

  it('a claim moving between blocks in one apply is released before it is claimed again', async () => {
    const composer = await seeded()
    await composer.apply(input([block('old', doorbellFrom(SWITCH))]))
    await flush()
    hub.calls.length = 0
    const moved = { ...block('old', NEW_DEVICE), updatedAt: 2 }
    await composer.apply(input([moved, block('bell', doorbellFrom(SWITCH))]))
    await flush()

    const release = hub.calls.indexOf(`release:${CAM_ID}#doorbell`)
    expect(release).toBeGreaterThanOrEqual(0)
    expect(release).toBeLessThan(hub.calls.indexOf(`claim:${CAM_ID}#doorbell`))
    expect(hub.claim(CAM_ID, 'doorbell')?.owner).toBe('bell')
    expect(composer.getStates(['bell'])[0]?.status).toBe('running')
  })

  it('a claim that moves is not released while its old runtime still runs', async () => {
    const composer = await seeded()
    await composer.apply(input([block('old', doorbellFrom(SWITCH))]))
    await flush()
    hub.calls.length = 0
    declaring = 'hang'
    const moved = { ...block('old', NEW_DEVICE), updatedAt: 2 }
    void composer.apply(input([moved, block('bell', doorbellFrom(SWITCH))]))
    await flush()

    expect(hub.calls).toContain('declare')
    expect(hub.calls.filter((c) => c.startsWith('release:'))).toEqual([])
    expect(hub.claim(CAM_ID, 'doorbell')?.owner).toBe('old')
  })

  it('every block is running once the declaration answers', async () => {
    const composer = await seeded()
    const result = await composer.apply(input(blocks()))
    await flush()
    expect(result.blocks.map((b) => [b.blockId, b.status])).toEqual([
      ['own', 'running'],
      ['bell', 'running'],
    ])
    expect(declareCalls).toBeGreaterThan(0)
  })
})

describe('planning#1763: the boot timings are logged once', () => {
  const timings = (message: string) => log.lines.filter((l) => l.message === message)

  it('says once how long the first apply, the first rows read and the declaration took', async () => {
    const composer = makeComposer()
    clock += 5_000
    await composer.apply(input([]))
    await composer.apply(input([]))
    await composer.apply(input([block('own', NEW_DEVICE)]))

    for (const [message, ms] of [
      ['composer boot: first apply received', 5_000],
      ['composer boot: first read of its own rows done', 40],
      ['composer boot: first declaration of its own rows done', 700],
    ] as const) {
      expect(timings(message).map((l) => [l.level, l.extras?.meta?.['ms']])).toEqual([['info', ms]])
    }
  })
})
