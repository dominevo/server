/**
 * A child is seeded online and `unknown` at every start. Unless the CCU connection confirms it, the
 * hub keeps one that was last known offline as "presumed" for ever (planning#1709).
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HmActuatorDevice } from '../devices/hm-actuator-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import type { HmSessionStatus } from '../homematic-integration-manager.js'
import { setIntegrationDevicesOnline } from '../homematic-integration-offline.js'
import {
  ACTUATOR_CHANNEL,
  ADDRESS,
  type DeviceHarness,
  INTEGRATION_ID,
  makeDeviceCtx,
  makeFacade,
} from './hm-container-fold-harness.js'
import { hmDataPoint, hmDevice } from './hm-test-fixtures.js'

function connect(status: HmSessionStatus, unreach = false): void {
  const device = hmDevice({
    address: ADDRESS,
    type: 'HmIP-DLD',
    channels: [
      {
        address: `${ADDRESS}:0`,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: [hmDataPoint({ parameter: 'UNREACH', type: 'BOOL', value: unreach })],
      },
    ],
  })
  homematicFacades.set(INTEGRATION_ID, makeFacade(device, []).facade)
  homematicFacades.setSession(INTEGRATION_ID, {
    getInfo: () => ({
      id: INTEGRATION_ID,
      name: 'CCU',
      kind: 'homematic',
      status,
      info: {},
      lastCheckedAt: null,
      error: null,
    }),
    getConnection: () => {
      throw new Error('not read here')
    },
  })
}

function lock(): { readonly h: DeviceHarness; readonly device: HmActuatorDevice } {
  const h = makeDeviceCtx({
    type: DeviceType.Lock,
    config: {
      address: ADDRESS,
      integrationId: INTEGRATION_ID,
      channel: ACTUATOR_CHANNEL,
      kind: 'lock',
    },
  })
  return { h, device: new HmActuatorDevice(h.ctx) }
}

const status = (h: DeviceHarness): unknown => h.runtime().getCapState('device-status')
const sweep = (device: HmActuatorDevice): number =>
  setIntegrationDevicesOnline([device], INTEGRATION_ID, true)

afterEach(() => homematicFacades.clear())

describe('a child seeded online and unknown', () => {
  it('is confirmed when the CCU connects after it, and is not counted as a change', () => {
    const { h, device } = lock()
    expect(status(h)).toMatchObject({ online: true, unknown: true })
    connect('connected')
    expect(sweep(device)).toBe(0)
    expect(status(h)).toMatchObject({ online: true })
    expect(status(h)).not.toHaveProperty('unknown')
  })

  it('is confirmed at its start when the CCU connected before it', async () => {
    connect('connected')
    const { h, device } = lock()
    await device.onActivate()
    expect(status(h)).toMatchObject({ online: true })
    expect(status(h)).not.toHaveProperty('unknown')
  })

  it('stays unknown while the CCU is not connected', async () => {
    connect('connecting')
    const { h, device } = lock()
    await device.onActivate()
    expect(status(h)).toMatchObject({ online: true, unknown: true })
  })

  it('is not confirmed over a CCU that says the device is out of reach', async () => {
    connect('connected', true)
    const { h, device } = lock()
    await device.onActivate()
    sweep(device)
    expect(status(h)).toMatchObject({ online: true, unknown: true })
  })
})
