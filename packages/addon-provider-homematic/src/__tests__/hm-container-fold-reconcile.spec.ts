/**
 * planning#1445: what the container persists so it can fold, and what its reconcile leaves
 * alone once it did.
 */
import { DeviceFeature, DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  buttonsOnlyFixture,
  INTEGRATION_ID,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  setSessionStatus,
  twoSwitchesFixture,
  valueEvent,
} from './hm-container-fold-harness.js'

const ACTUATOR_KEY = `act-${ACTUATOR_CHANNEL}`
const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' as const }

/** Every device a spec builds, so each one lets go of the shared facade registry afterwards. */
const built: HmContainerDevice[] = []

function track(device: HmContainerDevice): HmContainerDevice {
  built.push(device)
  return device
}

afterEach(async () => {
  for (const device of built.splice(0)) await device.removeDevice()
  homematicFacades.set(INTEGRATION_ID, null)
})

/** A device manager whose primary-child writes are recorded: a folded device must make none. */
function managerStub() {
  const primaryWrites: unknown[] = []
  const api = {
    deviceManager: {
      setPrimaryChildPreference: {
        mutate: async (input: unknown) => {
          primaryWrites.push(input)
        },
      },
      getChildren: { query: async () => [] },
      loadMeta: { query: async () => null },
      setName: { mutate: async () => undefined },
    },
  }
  return { api, primaryWrites }
}

describe('a container persists the facts its fold is built from', () => {
  it('writes the only actuator it is made of, once the live device is read', async () => {
    const fixture = kindFixture('cover')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({ type: DeviceType.Container, config: { ...BASE } })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toHaveLength(1)
    expect(harness.derivedSpecs[0]?.config).toEqual({
      actuators: [
        {
          key: ACTUATOR_KEY,
          channel: ACTUATOR_CHANNEL,
          kind: 'cover',
          capabilities: ['cover'],
          role: 'cover-shutter',
        },
      ],
      actuatorsConfirmed: false,
    })
  })

  it('writes both actuators of a device that has two: each is a form it can take', async () => {
    const fixture = twoSwitchesFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({ type: DeviceType.Container, config: { ...BASE } })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toHaveLength(1)
    expect(harness.derivedSpecs[0]?.config).toMatchObject({
      actuators: [{ key: ACTUATOR_KEY }, { key: `act-${ADDRESS}:4` }],
      actuatorsConfirmed: false,
    })
  })

  it('writes nothing for a device with buttons only', async () => {
    const fixture = buttonsOnlyFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({ type: DeviceType.Container, config: { ...BASE } })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toEqual([])
  })

  it('rewrites a persisted set the live device no longer agrees with', async () => {
    const fixture = twoSwitchesFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const stale = hmActuatorFactsOf(
      deriveHmEntitySpecs(kindFixture('switch').device, kindFixture('switch').entities),
    )
    const harness = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: stale },
    })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toHaveLength(1)
    expect(harness.derivedSpecs[0]?.config?.['actuators']).toHaveLength(2)
  })

  it('does not rewrite an unchanged set', async () => {
    const fixture = kindFixture('lock')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({
      type: DeviceType.Container,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
        actuatorsConfirmed: true,
      },
    })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toEqual([])
  })
})

describe('the reconcile of a folded device', () => {
  it('does not stamp a primary child (the stored fold is the answer) and keeps the others', async () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { api, primaryWrites } = managerStub()
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
      api,
    })
    const device = track(new HmContainerDevice(harness.ctx))
    await device.onActivate()
    expect(primaryWrites).toEqual([])
    const keys = device.getAccessoryChildren().map((spec) => spec.stableIdSuffix)
    expect(keys).not.toContain(ACTUATOR_KEY)
    expect(keys).toContain('events')
    expect(harness.derivedSpecs).toEqual([])
  })

  it('an unfolded container still stamps its primary child', async () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { api, primaryWrites } = managerStub()
    const harness = makeDeviceCtx({
      type: DeviceType.Container,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      },
      api,
    })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(primaryWrites).toHaveLength(1)
  })

  it('takes a battery gained by the absorbed actuator into its stored facts, nothing else', async () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const live = hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities))
    const stored = live.map((fact) => ({
      ...fact,
      capabilities: [...fact.capabilities, 'battery'],
    }))
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: { ...BASE, actuators: stored },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(harness.derivedSpecs).toHaveLength(1)
    expect(harness.derivedSpecs[0]?.config).toEqual({ actuators: live })
  })
})

describe('a folded device restored before the CCU library is connected', () => {
  it('serves the actuator as soon as the library arrives', async () => {
    const fixture = kindFixture('switch')
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    const device = track(new HmContainerDevice(harness.ctx))
    await device.onActivate()
    // Typed from the stored fold alone: the cap exists, no value yet.
    expect(device.type).toBe(DeviceType.Switch)
    expect(harness.providers.has('switch')).toBe(true)
    expect(harness.runtime().getCapState('switch')).not.toMatchObject({ on: true })

    const handle = makeFacade(fixture.device, fixture.entities)
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    expect(harness.runtime().getCapState('switch')).toMatchObject({ on: true })
    handle.emit(valueEvent(ACTUATOR_CHANNEL, 'STATE', false))
    expect(harness.runtime().getCapState('switch')).toMatchObject({ on: false })
    expect(device.features).toContain(DeviceFeature.Resyncable)
  })

  it('follows the reachability of the device once the library arrives', async () => {
    const fixture = kindFixture('switch')
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    const device = track(new HmContainerDevice(harness.ctx))
    await device.onActivate()
    const handle = makeFacade(fixture.device, fixture.entities)
    setSessionStatus('connected')
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    handle.emit(valueEvent(`${ADDRESS}:0`, 'UNREACH', true))
    expect(device.online).toBe(false)
    handle.emit(valueEvent(`${ADDRESS}:0`, 'UNREACH', false))
    expect(device.online).toBe(true)
  })

  it('attaches once per library, however many snapshots arrive', async () => {
    const fixture = kindFixture('switch')
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: {
        ...BASE,
        actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    const handle = makeFacade(fixture.device, fixture.entities)
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    const afterFirst = handle.listenerCount('valueChanged')
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    expect(afterFirst).toBe(2)
    expect(handle.listenerCount('valueChanged')).toBe(afterFirst)
  })
})
