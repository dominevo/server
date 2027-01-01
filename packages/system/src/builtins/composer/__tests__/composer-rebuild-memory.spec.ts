/**
 * planning#1763: a live block built again keeps what its old runtime saw, so a
 * press made around the rebuild rings exactly once and a restored stamp never
 * does. Driven through `Composer.apply` over the `FakeHub`.
 */
import {
  type ComposerApplyInput,
  type Composition,
  CompositionSchema,
  type CompositionSourceRef,
  DeviceType,
  EventCategory,
  type SystemEvent,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { Composer } from '../composer.js'
import { SourceTracker } from '../source-tracker.js'
import {
  FakeHub,
  FakeTimer,
  LOOKUP_CAP,
  type RecordingLogger,
  recordingLogger,
} from './fixtures.js'

const SWITCH: CompositionSourceRef = { addonId: 'provider-a', stableId: 'switch-1' }
const CAM: CompositionSourceRef = { addonId: 'provider-a', stableId: 'cam-1' }
const OTHER: CompositionSourceRef = { addonId: 'provider-a', stableId: 'cam-2' }
const SWITCH_ID = 51
const CAM_ID = 52
const OTHER_ID = 53

function doorbellOn(camera: CompositionSourceRef): Composition {
  const read = (fieldPath: string) => ({ kind: 'from', source: SWITCH, cap: 'binary', fieldPath })
  return CompositionSchema.parse({
    target: { kind: 'existing', device: camera },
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
                source: camera,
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

type Block = ComposerApplyInput['blocks'][number]

function block(id: string, camera: CompositionSourceRef, updatedAt = 1): Block {
  return { id, name: id, enabled: true, updatedAt, composition: doorbellOn(camera) }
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
/** Runs once, when a runtime next disarms its timer: the moment it stops. */
let onStop: (() => void) | null
/** Reads of this device's slice wait for it. */
let held: { readonly deviceId: number; readonly until: Promise<void> } | null
let timers: FakeTimer[]

function makeComposer(): Composer {
  log = recordingLogger()
  const ports = hub.ports(log.logger)
  return new Composer({
    logger: log.logger,
    tracker: new SourceTracker(ports),
    lookupCap: LOOKUP_CAP,
    readPersisted: async () => [],
    declare: async () => ({ devices: new Map() }),
    devices: {
      setName: async () => undefined,
      decommission: async () => undefined,
      setRole: async () => undefined,
      applyDerivedSpec: async () => undefined,
    },
    claims: hub.claimsApi(),
    events: { emit: (event) => emitted.push(event) },
    readExistingTargetCap: async (deviceId, capName) => {
      if (held?.deviceId === deviceId) await held.until
      const read = await ports.readSlice(deviceId, capName, 'effective')
      return read.kind === 'slice' ? read.slice : null
    },
    describeTarget: (deviceId) => ports.readBoundCaps(deviceId),
    now: () => clock,
    newTimer: () => {
      const timer = new FakeTimer()
      timers.push(timer)
      const disarm = timer.disarm.bind(timer)
      timer.disarm = () => {
        const fire = onStop
        onStop = null
        fire?.()
        disarm()
      }
      return timer
    },
  })
}

const rings = () => emitted.filter((e) => e.category === EventCategory.DoorbellOnPressed)
const count = (deviceId = CAM_ID) => hub.claim(deviceId, 'doorbell')?.values['pressCountSinceStart']

let composer: Composer

async function level(on: boolean, at: number): Promise<void> {
  const slice = { on, lastChangedAt: at }
  hub.setSlice(SWITCH_ID, 'binary', slice)
  await composer.onStateChanged({ deviceId: SWITCH_ID, capName: 'binary', slice })
}

beforeEach(async () => {
  hub = new FakeHub()
  hub.add(SWITCH, SWITCH_ID, { binary: { on: false, lastChangedAt: 10 } })
  hub.add(CAM, CAM_ID, {}, DeviceType.Camera)
  hub.add(OTHER, OTHER_ID, {}, DeviceType.Camera)
  emitted = []
  clock = 1_000_000
  onStop = null
  held = null
  timers = []
  composer = makeComposer()
  await composer.apply(input([]))
  await composer.apply(input([]))
})

describe('planning#1763: a rebuild keeps the old runtime memory', () => {
  it('a press between the stop and the first pass rings exactly once', async () => {
    await composer.apply(input([block('bell', CAM)]))
    await flush()
    clock += 100
    const at = clock
    onStop = () => void level(true, at)
    await composer.apply(input([block('bell', CAM, 2)]))
    await flush()

    expect(onStop).toBeNull()
    expect(rings()).toHaveLength(1)
    expect(count()).toBe(1)
  })

  it('a stamp already rung does not ring again, and a later press does', async () => {
    await composer.apply(input([block('bell', CAM)]))
    await flush()
    clock += 100
    await level(true, clock)
    await flush()
    await composer.apply(input([block('bell', CAM, 2)]))
    await flush()
    expect(rings()).toHaveLength(1)
    expect(count()).toBe(1)

    clock += 5_000
    await level(false, clock)
    clock += 5_000
    await level(true, clock)
    await flush()
    expect(rings()).toHaveLength(2)
    expect(count()).toBe(2)
  })

  it('a press while a later block is still being read rings: the old runtime is not stopped yet', async () => {
    const blocks = (updatedAt: number) => [
      block('bell', CAM, updatedAt),
      block('other', OTHER, updatedAt),
    ]
    await composer.apply(input(blocks(1)))
    await flush()
    let release = (): void => undefined
    held = {
      deviceId: OTHER_ID,
      until: new Promise<void>((resolve) => {
        release = resolve
      }),
    }
    const applied = composer.apply(input(blocks(2)))
    await flush()
    clock += 100
    await level(true, clock)
    await flush()
    const during = rings().length
    release()
    held = null
    await applied
    await flush()

    // Both blocks still ran their old runtime: both rang at once, and once only.
    expect(during).toBe(2)
    expect(rings()).toHaveLength(2)
    expect([count(), count(OTHER_ID)]).toEqual([1, 1])
  })
})

describe('planning#1763: a source that was down is a baseline after the rebuild (D716)', () => {
  /** Two pushes of the level found on return: neither may ring. */
  async function pushTwice(): Promise<void> {
    for (let i = 0; i < 2; i++) {
      clock += 5_000
      await level(true, clock)
      await flush()
    }
  }

  async function laterPressRings(): Promise<void> {
    clock += 5_000
    await level(false, clock)
    clock += 5_000
    await level(true, clock)
    await flush()
    expect(rings()).toHaveLength(1)
  }

  it('disable, switch turned on and left on, enable: silent', async () => {
    const bell = block('bell', CAM)
    await composer.apply(input([bell]))
    await flush()
    await composer.apply(input([{ ...bell, updatedAt: 2, enabled: false }]))
    clock += 5_000
    await level(true, clock)
    await composer.apply(input([{ ...bell, updatedAt: 3 }]))
    await flush()
    await pushTwice()

    expect(rings()).toEqual([])
    await laterPressRings()
  })

  it('edit while the source is unbound, switch left on: silent when it returns', async () => {
    const bindings = (reason: 'native-registered' | 'native-unregistered') =>
      composer.onBindingsChanged({
        deviceId: SWITCH_ID,
        capName: 'binary',
        reason,
        addonId: 'provider-a',
      })
    await composer.apply(input([block('bell', CAM)]))
    await flush()
    hub.unbind(SWITCH_ID, 'binary')
    await bindings('native-unregistered')
    await flush()
    await composer.apply(input([block('bell', CAM, 2)]))
    await flush()
    hub.setSlice(SWITCH_ID, 'binary', { on: true, lastChangedAt: clock + 1_000 })
    hub.bind(SWITCH_ID, 'binary')
    await bindings('native-registered')
    await flush()
    await pushTwice()

    expect(rings()).toEqual([])
    await laterPressRings()
  })
})

// A dwell takes its previous output from the field only when that is a boolean,
// so the field here is one (a lock's `state` is text and takes none).
describe('planning#1763: a state built on a dwell never goes back to an older one', () => {
  const DWELLED: CompositionSourceRef = { addonId: 'provider-a', stableId: 'sensor-9' }
  const DWELL_ID = 54
  beforeEach(() => {
    hub.add(DWELLED, DWELL_ID, {}, DeviceType.Sensor)
  })

  /** A companion field the cap requires and this spec does not read. */
  const zero = {
    kind: 'expression',
    expr: 'zero',
    bindings: { zero: { kind: 'literal', value: 0 } },
  }
  const dwelled = (updatedAt: number): Block => ({
    id: 'dwell',
    name: 'dwell',
    enabled: true,
    updatedAt,
    composition: CompositionSchema.parse({
      target: { kind: 'existing', device: DWELLED },
      features: [
        {
          kind: 'fields',
          cap: 'power-source',
          fields: {
            switchOn: {
              kind: 'expression',
              expr: 'dwell(locked, 1000, 1000)',
              bindings: {
                locked: { kind: 'from', source: SWITCH, cap: 'binary', fieldPath: 'on' },
              },
            },
            offSeconds: zero,
            lastFetchedAt: zero,
          },
        },
      ],
    }),
  })
  const shown = () => hub.claim(DWELL_ID, 'power-source')?.values['switchOn']

  async function elapse(): Promise<void> {
    clock += 1_000
    for (const timer of [...timers]) timer.trigger()
    await flush()
  }

  it('keeps the newer state written while the rebuild was reading', async () => {
    await level(true, clock)
    await composer.apply(input([dwelled(1), block('other', OTHER)]))
    await flush()
    await elapse()
    expect(shown()).toBe(true)

    let release = (): void => undefined
    held = {
      deviceId: OTHER_ID,
      until: new Promise<void>((resolve) => {
        release = resolve
      }),
    }
    const applied = composer.apply(input([dwelled(2), block('other', OTHER, 2)]))
    await flush()
    await level(false, clock)
    await flush()
    await elapse()
    expect(shown()).toBe(false)
    release()
    held = null
    await applied
    await flush()

    expect(shown()).toBe(false)
  })
})

describe('planning#1763: nothing starts after shutdown', () => {
  it('a rebuild still reading when the composer shuts down builds no runtime', async () => {
    const blocks = (updatedAt: number) => [
      block('bell', CAM, updatedAt),
      block('other', OTHER, updatedAt),
    ]
    await composer.apply(input(blocks(1)))
    await flush()
    let release = (): void => undefined
    held = {
      deviceId: OTHER_ID,
      until: new Promise<void>((resolve) => {
        release = resolve
      }),
    }
    const applied = composer.apply(input(blocks(2)))
    await flush()
    composer.shutdown()
    const built = timers.length
    release()
    await applied
    clock += 100
    await level(true, clock)
    await flush()

    expect(timers).toHaveLength(built)
    expect(rings()).toEqual([])
  })
})
