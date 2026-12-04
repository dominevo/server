import { describe, expect, it } from 'vitest'
import { CcuDeviceRowSchema, type CcuDeviceRow, type CcuProgram } from '../../ccu/ccu-schemas.js'
import {
  filterDevices,
  issueCounts,
  parsePairingSeconds,
  selectCcu,
  showsCcuPicker,
  sortPrograms,
} from '../ccu-model.js'

function device(over: Partial<CcuDeviceRow> & { readonly address: string }): CcuDeviceRow {
  return CcuDeviceRowSchema.parse({
    type: 'HmIP-BROLL',
    name: null,
    rooms: [],
    functions: [],
    firmware: null,
    availableFirmware: null,
    updatable: null,
    rssi: null,
    rssiPeer: null,
    dutyCycle: null,
    dutyCycleLimited: null,
    lowBattery: null,
    unreach: null,
    configPending: null,
    sabotage: null,
    ...over,
  })
}

const ccu = (id: string, connected: boolean) => ({ integrationId: id, name: id, connected })

describe('the CCU picker', () => {
  it('shows only when there is more than one CCU', () => {
    expect(showsCcuPicker([])).toBe(false)
    expect(showsCcuPicker([ccu('a', true)])).toBe(false)
    expect(showsCcuPicker([ccu('a', true), ccu('b', true)])).toBe(true)
  })

  it('picks the chosen CCU, else the first connected, else the first', () => {
    const list = [ccu('a', false), ccu('b', true), ccu('c', true)]
    expect(selectCcu(list, 'c')?.integrationId).toBe('c')
    expect(selectCcu(list, null)?.integrationId).toBe('b')
    expect(selectCcu([ccu('a', false)], 'zzz')?.integrationId).toBe('a')
    expect(selectCcu([], null)).toBeUndefined()
  })
})

describe('devices', () => {
  const rows = [
    device({ address: 'A1', name: 'Kitchen blind', rooms: ['Kitchen'] }),
    device({ address: 'B2', name: 'Door', type: 'HmIP-SWDO', unreach: true }),
    device({ address: 'C3', name: 'Alarm', type: 'HmIP-SWSD', lowBattery: true }),
  ]

  it('needs every search word to match somewhere, and sorts by name', () => {
    expect(filterDevices(rows, { search: '', issue: null }).map((r) => r.address)).toEqual([
      'C3',
      'B2',
      'A1',
    ])
    expect(filterDevices(rows, { search: 'kitchen blind', issue: null })).toHaveLength(1)
    expect(filterDevices(rows, { search: 'kitchen door', issue: null })).toHaveLength(0)
  })

  it('filters by health and counts only the states someone is in', () => {
    expect(filterDevices(rows, { search: '', issue: 'unreach' }).map((r) => r.address)).toEqual([
      'B2',
    ])
    expect(issueCounts(rows)).toEqual([
      { issue: 'unreach', count: 1 },
      { issue: 'lowBattery', count: 1 },
      { issue: 'ok', count: 1 },
    ])
  })
})

describe('pairing window length', () => {
  it('accepts a whole number of seconds from 1 to 3600 and nothing else', () => {
    expect(parsePairingSeconds(' 60 ')).toBe(60)
    expect(parsePairingSeconds('3600')).toBe(3600)
    for (const bad of ['', '0', '3601', '1.5', '-5', 'abc', '1e3']) {
      expect(parsePairingSeconds(bad)).toBeNull()
    }
  })
})

describe('programs', () => {
  it('lists the operator’s programs first and Dominevo’s key programs last, each by name', () => {
    const base = { active: true, internal: false, lastRunMs: null, channels: [] }
    const programs: CcuProgram[] = [
      { ...base, id: '1', name: 'Zeta', createdByDominevo: false },
      { ...base, id: '2', name: 'Dominevo: A events', createdByDominevo: true },
      { ...base, id: '3', name: 'Alpha', createdByDominevo: false },
    ]
    expect(sortPrograms(programs).map((p) => p.id)).toEqual(['3', '1', '2'])
  })
})
