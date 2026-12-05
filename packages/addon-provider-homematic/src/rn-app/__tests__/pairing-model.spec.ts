import { describe, expect, it } from 'vitest'
import { CcuDeviceRowSchema } from '../../ccu/ccu-schemas.js'
import { justAdded, pairingRenameInput, renameReady } from '../ccu-model.js'

function row(address: string) {
  return CcuDeviceRowSchema.parse({
    address,
    type: 'HmIP-BROLL',
    name: null,
    rooms: [],
    functions: [],
    firmware: null,
    updatable: null,
    availableFirmware: null,
    rssi: null,
    dutyCycle: null,
    dutyCycleLimited: null,
    unreach: null,
    lowBattery: null,
    configPending: null,
    deviceId: null,
    rssiPeer: null,
    sabotage: null,
  })
}

describe('justAdded', () => {
  it('is empty until the baseline is taken, then only the addresses it did not hold', () => {
    const devices = [row('A1'), row('B2')]
    expect(justAdded(null, devices)).toEqual([])
    expect(justAdded(new Set(['A1']), devices).map((d) => d.address)).toEqual(['B2'])
    expect(justAdded(new Set(['A1', 'B2']), devices)).toEqual([])
  })
})

describe('pairingRenameInput', () => {
  it('renames the channels too, with the trimmed name', () => {
    expect(pairingRenameInput('ccu-1', 'A1', '  Roller  ')).toEqual({
      integrationId: 'ccu-1',
      address: 'A1',
      name: 'Roller',
      renameChannels: true,
    })
  })
})

describe('renameReady', () => {
  it('needs a typed name that differs from the current one', () => {
    expect(renameReady('', '')).toBe(false)
    expect(renameReady(' Roller ', 'Roller')).toBe(false)
    expect(renameReady('Roller', '')).toBe(true)
  })
})
