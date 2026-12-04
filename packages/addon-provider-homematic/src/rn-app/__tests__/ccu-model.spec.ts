import { describe, expect, it } from 'vitest'
import {
  CcuDeviceRowSchema,
  CcuLinkSchema,
  ProgramKeySchema,
  type CcuDeviceRow,
  type CcuLink,
  type CcuProgram,
} from '../../ccu/ccu-schemas.js'
import {
  CCU_TABS,
  deviceAddressOf,
  deviceChoices,
  filterDevices,
  issueCounts,
  linkMatches,
  parsePairingSeconds,
  selectCcu,
  showsCcuPicker,
  sortPrograms,
  toggleIn,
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

describe('toggleIn', () => {
  it('adds a missing item and removes a present one without touching the input', () => {
    const list = ['a', 'b']
    expect(toggleIn(list, 'c')).toEqual(['a', 'b', 'c'])
    expect(toggleIn(list, 'a')).toEqual(['b'])
    expect(list).toEqual(['a', 'b'])
  })
})

describe('linkMatches', () => {
  const link: CcuLink = CcuLinkSchema.parse({
    sender: { address: 'ABC:1', name: 'Wall key', deviceName: 'Hall key', deviceType: 'HmIP-WRC2' },
    receiver: { address: 'DEF:3', name: null, deviceName: 'Lamp', deviceType: null },
    name: 'Hall light',
    description: '',
    profile: null,
  })

  it('matches every word across the ends and the name', () => {
    expect(linkMatches(link, '')).toBe(true)
    expect(linkMatches(link, 'hall lamp')).toBe(true)
    expect(linkMatches(link, 'abc:1')).toBe(true)
  })
  it('rejects a word found nowhere', () => {
    expect(linkMatches(link, 'hall garage')).toBe(false)
  })
})

describe('key program devices', () => {
  const key = (address: string, deviceAddress: string, deviceName: string | null) =>
    ProgramKeySchema.parse({
      address,
      name: null,
      deviceAddress,
      deviceName,
      deviceType: 'HmIP-WRC2',
    })

  it('derives the device address of a channel', () => {
    expect(deviceAddressOf('ABC:2')).toBe('ABC')
    expect(deviceAddressOf('ABC')).toBe('ABC')
  })
  it('groups the keys by device in listed order, named by the device', () => {
    const choices = deviceChoices([
      key('A:1', 'A', 'Hall'),
      key('B:1', 'B', null),
      key('A:2', 'A', 'Hall'),
    ])
    expect(choices.map((choice) => [choice.address, choice.label, choice.keys.length])).toEqual([
      ['A', 'Hall', 2],
      ['B', 'B', 1],
    ])
  })
})

describe('the tab list', () => {
  it('offers every section of the admin page', () => {
    expect(CCU_TABS.map((tab) => tab.id)).toEqual([
      expect.any(String),
      expect.any(String),
      expect.any(String),
      'links',
      'heating',
      'rooms',
      'pairing',
    ])
  })
})
