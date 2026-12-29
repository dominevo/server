/** The forms a Homematic device offers to Customize (planning#1462). */
import { type ContainerFoldRecord, DeviceType } from '@dominevo/types'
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
  twoSwitchesFixture,
} from './hm-container-fold-harness.js'

const FIRST = `act-${ACTUATOR_CHANNEL}`
const SECOND = `act-${ADDRESS}:4`
const BASE = { address: ADDRESS, integrationId: INTEGRATION_ID, system: 'homematic' as const }

const built: HmContainerDevice[] = []

afterEach(async () => {
  for (const device of built.splice(0)) await device.removeDevice()
  homematicFacades.set(INTEGRATION_ID, null)
})

interface Setup {
  readonly fixture: Pick<ReturnType<typeof twoSwitchesFixture>, 'device' | 'entities'>
  readonly confirmed?: boolean
  readonly connected?: boolean
  readonly fold?: ContainerFoldRecord
}

function build({ fixture, confirmed = true, connected = true, fold }: Setup): HmContainerDevice {
  if (connected) {
    homematicFacades.set(INTEGRATION_ID, makeFacade(fixture.device, fixture.entities).facade)
  }
  const harness = makeDeviceCtx({
    type: fold?.type ?? DeviceType.Container,
    config: {
      ...BASE,
      actuators: hmActuatorFactsOf(deriveHmEntitySpecs(fixture.device, fixture.entities)),
      actuatorsConfirmed: confirmed,
    },
    ...(fold === undefined ? {} : { fold }),
  })
  const device = new HmContainerDevice(harness.ctx)
  built.push(device)
  return device
}

const foldedInto = (primaryChildKey: string): ContainerFoldRecord => ({
  type: DeviceType.Switch,
  primaryChildKey,
  appliedAt: 1,
})

describe('the forms of a Homematic device', () => {
  it('the only actuator is one form, and the automatic rule picks it', () => {
    const device = build({ fixture: kindFixture('cover') })
    expect(device.getContainerForms()).toEqual([
      { key: FIRST, type: DeviceType.Cover, label: 'Cover' },
    ])
    expect(device.getContainerFold()?.primaryChildKey).toBe(FIRST)
  })

  it('two actuators are two forms told apart by channel, and none is automatic', () => {
    const device = build({ fixture: twoSwitchesFixture() })
    expect(device.getContainerForms()).toEqual([
      { key: FIRST, type: DeviceType.Switch, label: 'Switch, channel 3' },
      { key: SECOND, type: DeviceType.Switch, label: 'Switch, channel 4' },
    ])
    expect(device.getContainerFold()).toBeNull()
  })

  it('a folded device still offers the others, with the gateway away', () => {
    const device = build({
      fixture: twoSwitchesFixture(),
      connected: false,
      fold: foldedInto(SECOND),
    })
    expect(device.getContainerForms().map((form) => form.key)).toEqual([FIRST, SECOND])
  })

  it('a set only one read has seen offers nothing', () => {
    expect(build({ fixture: twoSwitchesFixture(), confirmed: false }).getContainerForms()).toEqual(
      [],
    )
  })

  it('folded into its second actuator the device is that switch, and the first stays a child', () => {
    const device = build({ fixture: twoSwitchesFixture(), fold: foldedInto(SECOND) })
    expect(device.type).toBe(DeviceType.Switch)
    const keys = device.getAccessoryChildren().map((spec) => spec.stableIdSuffix)
    expect(keys).toContain(FIRST)
    expect(keys).not.toContain(SECOND)
  })
})
