import { describe, expect, it } from 'vitest'
import { CcuDeviceRowSchema } from '../../ccu/ccu-schemas.js'
import {
  foundDevices,
  foundSaveAction,
  justAdded,
  pairingRenameInput,
  renameReady,
} from '../ccu-model.js'

function row(address: string, inbox: boolean | null = null) {
  return CcuDeviceRowSchema.parse({
    address,
    inbox,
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

describe('foundDevices', () => {
  const none = new Set<string>()

  it('lists an inbox device that was there before the tab opened, and one added since', () => {
    const devices = [row('OLD', true), row('PLAIN', false), row('NEW', null)]
    const baseline = new Set(['OLD', 'PLAIN'])
    expect(foundDevices(baseline, devices, none).map((d) => d.address)).toEqual(['OLD', 'NEW'])
  })

  it('lists the inbox before the baseline is known, and never lists a plain device then', () => {
    const devices = [row('OLD', true), row('PLAIN', false)]
    expect(foundDevices(null, devices, none).map((d) => d.address)).toEqual(['OLD'])
  })

  it('lists a device once when it is both in the inbox and new', () => {
    expect(foundDevices(new Set(), [row('A1', true)], none)).toHaveLength(1)
  })

  it('drops a device confirmed in this session, even while the read still says inbox', () => {
    const devices = [row('A1', true), row('B2', true)]
    expect(foundDevices(null, devices, new Set(['A1'])).map((d) => d.address)).toEqual(['B2'])
  })

  it('drops a device the CCU no longer holds in the inbox', () => {
    expect(foundDevices(null, [row('A1', false)], none)).toEqual([])
  })
})

describe('foundSaveAction', () => {
  it('renames when the name changed, confirms alone when it is unchanged but in the inbox', () => {
    expect(foundSaveAction('Roller', '', true)).toBe('rename')
    expect(foundSaveAction('Roller', 'Roller', true)).toBe('confirm')
    expect(foundSaveAction(' Roller ', 'Roller', true)).toBe('confirm')
  })

  it('does nothing for an unchanged name outside the inbox (or one the CCU could not be asked about)', () => {
    expect(foundSaveAction('Roller', 'Roller', false)).toBeNull()
    expect(foundSaveAction('Roller', 'Roller', null)).toBeNull()
  })
})
