import { describe, expect, it } from 'vitest'
import type { HmChannel, HmDataPoint, HmDevice, HmValue } from 'nodehomematic'
import { buildCcuDevicesHandlers } from '../ccu/ccu-devices-actions.js'
import { toCcuDeviceRow } from '../ccu/ccu-device-rows.js'
import { fakeDeps } from './ccu-fake.js'

function dp(parameter: string, value: HmValue): HmDataPoint {
  return {
    id: parameter.toLowerCase(),
    parameter,
    type: 'FLOAT',
    value,
    readable: true,
    writable: false,
    hasEvents: true,
  }
}
function maintenance(params: Record<string, HmValue>): HmChannel {
  return {
    address: 'ABC:0',
    index: 0,
    name: null,
    type: 'MAINTENANCE',
    dataPoints: Object.entries(params).map(([k, v]) => dp(k, v)),
  }
}
function device(overrides: Partial<HmDevice>, params: Record<string, HmValue>): HmDevice {
  return {
    address: 'ABC',
    type: 'HmIP-eTRV-2',
    channels: [maintenance(params)],
    ...overrides,
    name: overrides.name ?? null,
  }
}

describe('toCcuDeviceRow', () => {
  it('reads identity, firmware and maintenance health', () => {
    const row = toCcuDeviceRow(
      device(
        {
          name: 'Bedroom radiator',
          rooms: ['Bedroom'],
          functions: ['Heating'],
          firmware: '1.0.6',
          availableFirmware: '1.0.8',
          updatable: true,
        },
        {
          RSSI_DEVICE: -61,
          RSSI_PEER: -58,
          DUTY_CYCLE: false,
          LOW_BAT: true,
          UNREACH: false,
          CONFIG_PENDING: true,
          SABOTAGE: false,
        },
      ),
    )
    expect(row).toMatchObject({
      address: 'ABC',
      name: 'Bedroom radiator',
      rooms: ['Bedroom'],
      functions: ['Heating'],
      firmware: '1.0.6',
      availableFirmware: '1.0.8',
      updatable: true,
      rssi: -61,
      rssiPeer: -58,
      dutyCycle: null,
      dutyCycleLimited: false,
      lowBattery: true,
      unreach: false,
      configPending: true,
      sabotage: false,
    })
  })

  it('reports what the device does not report as null, never as a healthy default', () => {
    const row = toCcuDeviceRow(device({}, {}))
    expect(row.rssi).toBeNull()
    expect(row.lowBattery).toBeNull()
    expect(row.unreach).toBeNull()
    expect(row.configPending).toBeNull()
    expect(row.sabotage).toBeNull()
    expect(row.name).toBeNull()
  })

  it('treats the CCU "no reading" RSSI marker as unknown', () => {
    expect(toCcuDeviceRow(device({}, { RSSI_DEVICE: 65535 })).rssi).toBeNull()
  })

  it('reads a numeric duty cycle as a percentage', () => {
    const row = toCcuDeviceRow(device({}, { DUTY_CYCLE: 7 }))
    expect(row.dutyCycle).toBe(7)
    expect(row.dutyCycleLimited).toBeNull()
  })
})

describe('listCcuDevices', () => {
  it('lists the devices of a connected integration', async () => {
    const { deps } = fakeDeps({ devices: () => [device({ name: 'Lamp' }, { UNREACH: true })] })
    const handlers = buildCcuDevicesHandlers(deps)
    const out = await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices).toHaveLength(1)
    expect(out.devices[0]?.unreach).toBe(true)
    expect(out.devices[0]?.deviceId).toBeNull()
    expect(out.devicesRead).toBe('ok')
    expect(out.devicesError).toBeNull()
    await expect(handlers.listCcuDevices({ integrationId: 'nope' })).rejects.toThrow(
      /not connected/,
    )
  })

  it('a failing device read says failed with its reason, never an empty list that reads as ok', async () => {
    const { deps, logger } = fakeDeps({
      devices: () => {
        throw new Error('registry unavailable')
      },
    })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices).toEqual([])
    expect(out.devicesRead).toBe('failed')
    expect(out.devicesError).toBe('registry unavailable')
    expect(logger.lines.some((r) => r.level === 'warn')).toBe(true)
  })

  it('an integration that is known but not connected is not-read, not an empty answer', async () => {
    const { deps } = fakeDeps(null, {
      integrations: [{ integrationId: 'hm_1', name: 'Casa', connected: false }],
    })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices).toEqual([])
    expect(out.devicesRead).toBe('not-read')
    expect(out.devicesError).toMatch(/not connected/)
  })

  it('a CCU that answered with no devices is ok and empty', async () => {
    const { deps } = fakeDeps({ devices: () => [] })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out).toMatchObject({ devices: [], devicesRead: 'ok', devicesError: null })
  })

  it('lists HmIP devices (WRCC2, BRC2, BSM, DLD) next to classic ones', async () => {
    const types = ['HmIP-WRCC2', 'HmIP-BRC2', 'HmIP-BSM', 'HmIP-DLD', 'HM-LC-Sw1-FM']
    const { deps } = fakeDeps({
      devices: () => types.map((type, i) => device({ address: `A${i}`, type }, {})),
    })
    const out = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices.map((row) => row.type)).toEqual(types)
    expect(out.devicesRead).toBe('ok')
  })

  it('attaches the Dominevo device id for an adopted address', async () => {
    const { deps } = fakeDeps({
      devices: () => [
        device({ name: 'Lamp' }, {}),
        device({ address: 'OTHER', name: 'Other' }, {}),
      ],
    })
    const handlers = buildCcuDevicesHandlers({
      ...deps,
      adoptedAddresses: async () => new Map([['ABC', 42]]),
    })
    const out = await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices.find((row) => row.address === 'ABC')?.deviceId).toBe(42)
    expect(out.devices.find((row) => row.address === 'OTHER')?.deviceId).toBeNull()
  })

  it('gives each row the picture of its device TYPE, and null where the cache has none yet', async () => {
    const { deps } = fakeDeps({
      devices: () => [
        device({ name: 'Lamp' }, {}),
        device({ address: 'OTHER', name: 'Other' }, {}),
      ],
    })
    const asked: string[] = []
    const handlers = buildCcuDevicesHandlers({
      ...deps,
      deviceImageRef: (integrationId, type) => {
        asked.push(`${integrationId}:${type}`)
        return type === 'HmIP-eTRV-2' ? '/addon/hm/ccu-images/HmIP-eTRV-2.png' : null
      },
    })
    const out = await handlers.listCcuDevices({ integrationId: 'hm_1' })
    expect(out.devices.map((row) => row.imageRef)).toEqual([
      '/addon/hm/ccu-images/HmIP-eTRV-2.png',
      '/addon/hm/ccu-images/HmIP-eTRV-2.png',
    ])
    expect(asked.every((a) => a.startsWith('hm_1:'))).toBe(true)
    const without = await buildCcuDevicesHandlers(deps).listCcuDevices({ integrationId: 'hm_1' })
    expect(without.devices.every((row) => row.imageRef === null)).toBe(true)
  })
})
