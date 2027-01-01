/**
 * planning#1763: a block that waits for its target is planned again while the
 * own rows are declared, and a live block built again says why. Driven through
 * `Composer.apply` over the `FakeHub`; the re-check timer is a manual one.
 */
import {
  COMPOSER_ADDON_ID,
  type ComposerApplyInput,
  type Composition,
  CompositionSchema,
  type CompositionSourceRef,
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
/** What the declaration does: `hang` answers when {@link answer} is called. */
let declaring: 'answer' | 'hang'
let answer: () => void
/** Re-checks armed and not cancelled. */
let armed: Set<() => void>
/** Every capability lookup throws: a plan that fails. */
let lookupFails: boolean
let declareCalls: number

function makeComposer(): Composer {
  log = recordingLogger()
  const ports = hub.ports(log.logger)
  return new Composer({
    logger: log.logger,
    tracker: new SourceTracker(ports),
    lookupCap: (name) => {
      if (lookupFails) throw new Error('no lookup')
      return LOOKUP_CAP(name)
    },
    readPersisted: async () => {
      clock += 40
      return []
    },
    declare: async (_integrationId, devices): Promise<ComposerDeclareResult> => {
      declareCalls += 1
      hub.calls.push('declare')
      if (declaring === 'hang' && devices.length > 0) {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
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
    schedule: (_ms, fire) => {
      armed.add(fire)
      return () => armed.delete(fire)
    },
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
  armed = new Set()
  lookupFails = false
  answer = () => undefined
})

/** A fresh composer whose two boot reads are confirmed (both read empty twice). */
async function seeded(): Promise<Composer> {
  const composer = makeComposer()
  await composer.apply(input([]))
  await composer.apply(input([]))
  hub.calls.length = 0
  return composer
}

describe('planning#1763: a waiting block is planned again while the own rows are declared', () => {
  const blocks = () => [block('own', NEW_DEVICE), block('bell', doorbellFrom(SWITCH))]
  const bound = (deviceId: number) => ({
    deviceId,
    capName: 'binary',
    reason: 'native-registered' as const,
    addonId: 'provider-a',
  })
  const claims = () => hub.calls.filter((c) => c === `claim:${CAM_ID}#doorbell`)

  /** The bell waits because its target's bindings do not read; the declaration is pending. */
  async function waitingBell(all: readonly Block[] = blocks()) {
    declaring = 'hang'
    const composer = await seeded()
    hub.failBindings(CAM_ID)
    const applied = composer.apply(input(all))
    await flush()
    expect(composer.getStates(['bell'])[0]?.status).not.toBe('running')
    expect(claims()).toEqual([])
    return { composer, applied }
  }

  it('claims and rings on the bindings event of its target, the declaration still pending', async () => {
    const { composer } = await waitingBell()
    hub.healBindings(CAM_ID)
    void composer.onBindingsChanged(bound(CAM_ID))
    await flush()

    expect(composer.getStates(['bell'])[0]?.status).toBe('running')
    await press(composer, clock + 1)
    expect(rings()).toHaveLength(1)
  })

  it('many events bring up one runtime, and the other blocks are kept', async () => {
    const other = { addonId: 'provider-a', stableId: 'cam-2' }
    hub.add(other, 53, {}, DeviceType.Camera)
    // Every mention of the first camera, the counter's own read included.
    const second = CompositionSchema.parse(
      JSON.parse(JSON.stringify(doorbellFrom(SWITCH)).replaceAll(CAM.stableId, other.stableId)),
    )
    const { composer, applied } = await waitingBell([...blocks(), block('second', second)])
    hub.healBindings(CAM_ID)
    for (let i = 0; i < 4; i++) void composer.onBindingsChanged(bound(CAM_ID))
    await flush()
    answer()
    await applied
    await flush()

    expect(claims()).toHaveLength(1)
    expect(hub.calls.filter((c) => c === 'claim:53#doorbell')).toHaveLength(1)
    expect(log.lines.filter((l) => l.message === 'composition rebuilt')).toHaveLength(1)
    await press(composer, clock + 1)
    expect(rings()).toHaveLength(2)
  })

  it('a target with no resolved id is looked at again by the re-check, which ends with the phase', async () => {
    declaring = 'hang'
    const composer = await seeded()
    hub.scriptedLists.set('provider-a', [{ kind: 'unreadable', error: 'cold' }])
    const applied = composer.apply(input(blocks()))
    await flush()
    expect(claims()).toEqual([])
    expect(armed.size).toBe(1)

    for (const fire of [...armed]) fire()
    await flush()
    expect(claims()).toHaveLength(1)

    answer()
    await applied
    expect(armed.size).toBe(0)
  })

  it('a target with no resolved id is looked at again on any bindings event', async () => {
    declaring = 'hang'
    const composer = await seeded()
    hub.scriptedLists.set('provider-a', [{ kind: 'unreadable', error: 'cold' }])
    void composer.apply(input(blocks()))
    await flush()
    void composer.onBindingsChanged(bound(999))
    await flush()

    expect(claims()).toHaveLength(1)
  })

  it('stops re-checking after its bound', async () => {
    declaring = 'hang'
    const composer = await seeded()
    hub.scriptedLists.set(
      'provider-a',
      Array.from({ length: 40 }, () => ({ kind: 'unreadable' as const, error: 'cold' })),
    )
    void composer.apply(input(blocks()))
    await flush()
    let fired = 0
    while (armed.size > 0 && fired < 40) {
      for (const fire of [...armed]) {
        armed.delete(fire)
        fire()
      }
      fired += 1
      await flush()
    }

    expect(fired).toBe(12)
  })
})

describe('planning#1763: the re-plan after shutdown', () => {
  it('cancels the re-check and brings nothing up', async () => {
    declaring = 'hang'
    const composer = await seeded()
    hub.scriptedLists.set('provider-a', [{ kind: 'unreadable', error: 'cold' }])
    const applied = composer.apply(
      input([block('own', NEW_DEVICE), block('bell', doorbellFrom(SWITCH))]),
    )
    await flush()
    expect(armed.size).toBe(1)

    composer.shutdown()
    expect(armed.size).toBe(0)
    void composer.onBindingsChanged({
      deviceId: CAM_ID,
      capName: 'binary',
      reason: 'native-registered',
      addonId: 'provider-a',
    })
    await flush()
    // The loop ran on after the shutdown: it must not have armed a re-check again.
    expect(armed.size).toBe(0)
    answer()
    await applied
    await flush()

    expect(hub.calls.filter((c) => c.startsWith('claim:'))).toEqual([])
    await press(composer, clock + 1)
    expect(rings()).toEqual([])
  })
})

describe('planning#1763: a failing re-plan', () => {
  it('warns with the device and the block', async () => {
    declaring = 'hang'
    const composer = await seeded()
    hub.failBindings(CAM_ID)
    void composer.apply(input([block('own', NEW_DEVICE), block('bell', doorbellFrom(SWITCH))]))
    await flush()
    hub.healBindings(CAM_ID)
    lookupFails = true
    void composer.onBindingsChanged({
      deviceId: CAM_ID,
      capName: 'binary',
      reason: 'native-registered',
      addonId: 'provider-a',
    })
    await flush()

    const warned = log.lines.filter((l) => l.message.includes('planning a waiting block again'))
    expect(warned.map((l) => [l.level, l.extras?.tags, l.extras?.meta?.['blockId']])).toEqual([
      ['warn', { deviceId: CAM_ID }, 'bell'],
    ])
  })
})

describe('planning#1763: a live block built again says why, once', () => {
  const rebuilt = () => log.lines.filter((l) => l.message === 'composition rebuilt')

  it('names a save and the enabled switch, and says nothing for an unchanged apply', async () => {
    const composer = await seeded()
    const bell = block('bell', doorbellFrom(SWITCH))
    await composer.apply(input([bell]))
    await composer.apply(input([bell]))
    expect(rebuilt()).toEqual([])
    await composer.apply(input([{ ...bell, updatedAt: 2 }]))
    await composer.apply(input([{ ...bell, updatedAt: 2, enabled: false }]))

    expect(rebuilt().map((l) => [l.extras?.tags, l.extras?.meta?.['reasons']])).toEqual([
      [{ deviceId: CAM_ID }, ['the block was saved']],
      [{ deviceId: CAM_ID }, ['the enabled switch changed']],
    ])
  })

  it('names a wait that ended', async () => {
    const composer = await seeded()
    hub.failBindings(CAM_ID)
    await composer.apply(input([block('bell', doorbellFrom(SWITCH))]))
    hub.healBindings(CAM_ID)
    await composer.apply(input([block('bell', doorbellFrom(SWITCH))]))

    expect(rebuilt().map((l) => l.extras?.meta?.['reasons'])).toEqual([
      ['it had waited for its target'],
    ])
  })
})
