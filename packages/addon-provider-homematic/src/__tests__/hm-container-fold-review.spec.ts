/**
 * planning#1445 review: a rebuild during activation, the two-read confirmation of the fold,
 * the name of a second actuator, the first snapshot of a restored folded device, and a stale
 * primary-child preference.
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { hmActuatorFactsOf } from '../devices/hm-container-fold.js'
import { deriveHmEntitySpecs } from '../devices/hm-entity-spec.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  INTEGRATION_ID,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  setSessionStatus,
  twoSwitchesFixture,
  valueEvent,
} from './hm-container-fold-harness.js'

const ACTUATOR_KEY = `act-${ACTUATOR_CHANNEL}`
const SECOND_CHANNEL = `${ADDRESS}:4`
const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' as const }

const built: HmContainerDevice[] = []
function track(device: HmContainerDevice): HmContainerDevice {
  built.push(device)
  return device
}

afterEach(async () => {
  for (const device of built.splice(0)) await device.removeDevice()
  homematicFacades.set(INTEGRATION_ID, null)
})

function factsOf(fixture: {
  device: Parameters<typeof deriveHmEntitySpecs>[0]
  entities: Parameters<typeof deriveHmEntitySpecs>[1]
}) {
  return hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities))
}

describe('a rebuild during activation', () => {
  it('leaves nothing subscribed on the instance the kernel replaced', async () => {
    const fixture = kindFixture('switch')
    const handle = makeFacade(fixture.device, fixture.entities)
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    const second = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: factsOf(fixture), actuatorsConfirmed: false },
    })
    let old: HmContainerDevice | null = null
    const first = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE },
      onApplyDerived: async () => {
        // What the kernel does: decommission this instance, register the rebuilt one.
        await old?.removeDevice()
        track(new HmContainerDevice(second.ctx))
      },
    })
    old = track(new HmContainerDevice(first.ctx))
    await old.onActivate()

    // Only the replacement listens.
    expect(handle.listenerCount('valueChanged')).toBe(1)
    const readsBefore = first.reads.children
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // A snapshot runs nothing on the dead instance: no reconcile, no re-attached listener.
    expect(first.reads.children).toBe(readsBefore)
    expect(handle.listenerCount('valueChanged')).toBe(1)
  })
})

describe('the fold is declared after two separate reads agree', () => {
  function container(config: Record<string, unknown>, fixture = kindFixture('switch')) {
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const harness = makeDeviceCtx({ type: DeviceType.Container, config: { ...BASE, ...config } })
    return { harness, device: track(new HmContainerDevice(harness.ctx)) }
  }

  it('writes the facts unconfirmed', async () => {
    const fixture = kindFixture('switch')
    const { harness, device } = container({})
    await device.onActivate()
    expect(harness.derivedSpecs[0]?.config).toEqual({
      actuators: factsOf(fixture),
      actuatorsConfirmed: false,
    })
  })

  it('persisted facts that no second read confirmed declare nothing', () => {
    const fixture = kindFixture('switch')
    const { device } = container({ actuators: factsOf(fixture), actuatorsConfirmed: false })
    expect(device.getContainerFold()).toBeNull()
  })

  it('a later read that agrees confirms them, and the confirmation is what declares the fold', async () => {
    const fixture = kindFixture('switch')
    const { harness, device } = container({
      actuators: factsOf(fixture),
      actuatorsConfirmed: false,
    })
    await device.onActivate()
    expect(harness.derivedSpecs).toHaveLength(1)
    expect(harness.derivedSpecs[0]?.config).toEqual({ actuatorsConfirmed: true })
    const { device: rebuilt } = container({ actuators: factsOf(fixture), actuatorsConfirmed: true })
    expect(rebuilt.getContainerFold()).toEqual({
      type: DeviceType.Switch,
      primaryChildKey: ACTUATOR_KEY,
    })
  })

  it('a confirmed set the live device no longer agrees with declares nothing', () => {
    const fixture = twoSwitchesFixture()
    const { device } = container(
      { actuators: factsOf(kindFixture('switch')), actuatorsConfirmed: true },
      { ...kindFixture('switch'), ...fixture },
    )
    expect(device.getContainerFold()).toBeNull()
  })

  it('a device that first lists ONE of its two actuators never declares a fold', async () => {
    const one = kindFixture('switch')
    const two = twoSwitchesFixture()
    // Read 1: partial. It writes one fact, unconfirmed.
    const a = container({}, one)
    await a.device.onActivate()
    const written = a.harness.derivedSpecs[0]?.config
    expect(written?.['actuatorsConfirmed']).toBe(false)
    // Read 2: the full device. It disagrees: the set is rewritten, still unconfirmed.
    homematicFacades.set(INTEGRATION_ID, makeFacade(two.device, two.entities).facade)
    const harnessB = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, ...written },
    })
    const b = track(new HmContainerDevice(harnessB.ctx))
    await b.onActivate()
    expect(b.getContainerFold()).toBeNull()
    const rewritten = harnessB.derivedSpecs[0]?.config
    expect(rewritten?.['actuators']).toHaveLength(2)
    expect(rewritten?.['actuatorsConfirmed']).toBe(false)
    // Read 3 agrees with two: confirmed, so both are forms to pick. Still no fold of its own.
    const harnessC = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, ...rewritten },
    })
    const c = track(new HmContainerDevice(harnessC.ctx))
    await c.onActivate()
    expect(c.getContainerFold()).toBeNull()
    expect(harnessC.derivedSpecs.map((spec) => spec.config)).toEqual([{ actuatorsConfirmed: true }])
  })
})

describe('a second actuator that appears under a folded device', () => {
  function foldedWithSecond() {
    const fixture = kindFixture('switch')
    const two = twoSwitchesFixture()
    const handle = makeFacade(two.device, two.entities)
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: { ...BASE, actuators: factsOf(fixture), actuatorsConfirmed: true },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    return track(new HmContainerDevice(harness.ctx))
  }

  it('is not named like its parent', () => {
    const device = foldedWithSecond()
    const second = device
      .getAccessoryChildren()
      .find((spec) => spec.stableIdSuffix === `act-${SECOND_CHANNEL}`)
    expect(second).toBeDefined()
    expect(second?.meta.name).not.toBe(device.name)
  })
})

describe('a folded device restored while the library was down', () => {
  it('is online at the first snapshot when the CCU reports it reachable, with no UNREACH event', async () => {
    const fixture = kindFixture('switch')
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: { ...BASE, actuators: factsOf(fixture), actuatorsConfirmed: true },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
    })
    const device = track(new HmContainerDevice(harness.ctx))
    await device.onActivate()
    expect(device.online).toBe(false)
    const handle = makeFacade(fixture.device, fixture.entities)
    setSessionStatus('connected')
    homematicFacades.set(INTEGRATION_ID, handle.facade)
    homematicFacades.emitSnapshot(INTEGRATION_ID)
    expect(device.online).toBe(true)
    handle.emit(valueEvent(`${ADDRESS}:0`, 'UNREACH', true))
    expect(device.online).toBe(false)
  })
})

describe('a stale primary-child preference on a folded device', () => {
  it('drops the absorbed key from it', async () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const writes: unknown[] = []
    const harness = makeDeviceCtx({
      type: DeviceType.Switch,
      config: { ...BASE, actuators: factsOf(fixture), actuatorsConfirmed: true },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 1 },
      api: {
        deviceManager: {
          setPrimaryChildPreference: {
            mutate: async (input: unknown) => {
              writes.push(input)
            },
          },
          getChildren: { query: async () => [] },
          loadMeta: { query: async () => null },
          setName: { mutate: async () => undefined },
        },
      },
    })
    Object.assign(harness.ctx.deviceMeta, { primaryChildPreference: [ACTUATOR_KEY, 'events'] })
    await track(new HmContainerDevice(harness.ctx)).onActivate()
    expect(writes).toEqual([{ deviceId: 7, primaryChildPreference: ['events'] }])
  })
})
