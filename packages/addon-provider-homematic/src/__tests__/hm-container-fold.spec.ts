/**
 * planning#1445: a Homematic container folds into its ONLY actuator. These specs pin
 *  - the declaration (exactly one actuator, from persisted facts agreeing with the live device),
 *  - the folded device (its caps, commands to the ACTUATOR channel, decode, seed, restore
 *    from stored facts with the library not yet connected, and the gone-actuator case),
 *  - the reconcile that no longer recreates the absorbed child.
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
  FOLD_KINDS,
  INTEGRATION_ID,
  buttonsOnlyFixture,
  kindFixture,
  makeDeviceCtx,
  makeFacade,
  twoSwitchesFixture,
} from './hm-container-fold-harness.js'

const ACTUATOR_KEY = `act-${ACTUATOR_CHANNEL}`
const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' as const }

afterEach(() => {
  homematicFacades.set(INTEGRATION_ID, null)
})

function factsOf(fixture: {
  device: Parameters<typeof deriveHmEntitySpecs>[0]
  entities: Parameters<typeof deriveHmEntitySpecs>[1]
}) {
  return hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities))
}

describe('the fold a Homematic container declares', () => {
  for (const kind of FOLD_KINDS) {
    it(`declares the ${kind} it is made of`, () => {
      const fixture = kindFixture(kind)
      homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
      const { ctx } = makeDeviceCtx({
        type: DeviceType.Container,
        config: { ...BASE, actuators: factsOf(fixture), actuatorsConfirmed: true },
      })
      expect(new HmContainerDevice(ctx).getContainerFold()).toEqual({
        type: fixture.deviceType,
        primaryChildKey: ACTUATOR_KEY,
      })
    })
  }

  it('stays a container with two actuators', () => {
    const fixture = twoSwitchesFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: factsOf(fixture) },
    })
    expect(new HmContainerDevice(ctx).getContainerFold()).toBeNull()
  })

  it('stays a container when it has buttons only', () => {
    const fixture = buttonsOnlyFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: factsOf(fixture) },
    })
    expect(new HmContainerDevice(ctx).getContainerFold()).toBeNull()
  })

  it('declares nothing while the actuator set is not persisted yet', () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({ type: DeviceType.Container, config: { ...BASE } })
    expect(new HmContainerDevice(ctx).getContainerFold()).toBeNull()
  })

  it('declares nothing while the persisted set disagrees with the live device', () => {
    const fixture = kindFixture('switch')
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const stale = [
      { key: ACTUATOR_KEY, channel: ACTUATOR_CHANNEL, kind: 'cover' as const, capabilities: [] },
    ]
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: stale },
    })
    expect(new HmContainerDevice(ctx).getContainerFold()).toBeNull()
  })

  it('declares nothing while the library is not connected', () => {
    const fixture = kindFixture('switch')
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Container,
      config: { ...BASE, actuators: factsOf(fixture) },
    })
    expect(new HmContainerDevice(ctx).getContainerFold()).toBeNull()
  })

  it('returns the stored fold once it was applied, whatever the device derives now', () => {
    const fixture = twoSwitchesFixture()
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
    const { ctx } = makeDeviceCtx({
      type: DeviceType.Switch,
      config: { ...BASE, actuators: factsOf(kindFixture('switch')) },
      fold: { type: DeviceType.Switch, primaryChildKey: ACTUATOR_KEY, appliedAt: 5 },
    })
    expect(new HmContainerDevice(ctx).getContainerFold()).toEqual({
      type: DeviceType.Switch,
      primaryChildKey: ACTUATOR_KEY,
    })
  })
})
