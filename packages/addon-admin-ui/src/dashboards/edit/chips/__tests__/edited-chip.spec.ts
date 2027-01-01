/** A chip while it is edited (planning#1697): what is stored of it, and what the editor draws of it. */
import type { DashboardChip } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { lampOff } from '../../../__fixtures__/tiles'
import {
  type ChipDraft,
  chipDraftOf,
  copiedChip,
  editedChipFace,
  isComplete,
  movedChip,
  storedChip,
} from '../edited-chip'

const WORDS = {
  language: 'en',
  unknown: 'Unknown',
  offline: 'Offline',
  unknownChip: 'Unknown chip',
  missing: 'Missing device',
  battery: 'Battery',
  people: 'People at home',
  peopleCount: (count: number) => `${count} people`,
}
const NEW: ChipDraft = chipDraftOf(null)

describe('what is stored of a chip', () => {
  it('stores a new one of a device with the press that runs it, and no default', () => {
    expect(isComplete(NEW)).toBe(false)
    const draft = { ...NEW, deviceId: 7 }
    expect(isComplete(draft)).toBe(true)
    expect(storedChip('chipchip001', null, draft)).toEqual({
      id: 'chipchip001',
      source: 'device',
      devices: [7],
      tap: 'action',
    })
  })

  it('stores what was chosen: the battery, the hidden name, the details', () => {
    const draft: ChipDraft = {
      ...NEW,
      deviceId: 7,
      show: 'battery',
      nameHidden: true,
      tap: 'details',
    }
    expect(storedChip('chipchip001', null, draft)).toEqual({
      id: 'chipchip001',
      source: 'device',
      devices: [7],
      show: 'battery',
      name: 'hidden',
    })
  })

  it('keeps what this version does not know of one, unless that very choice was changed', () => {
    const unknown = { colour: 'later' }
    const later: DashboardChip = {
      ...unknown,
      id: 'chipchip002',
      source: 'device',
      devices: [3],
      show: 'trend',
      tap: 'hold',
    }
    const first = chipDraftOf(later)
    // Read as absent.
    expect(first).toMatchObject({ show: 'state', tap: 'details', nameHidden: false })
    expect(storedChip(later.id, later, { ...first, nameHidden: true })).toEqual({
      ...later,
      name: 'hidden',
    })
    expect(storedChip(later.id, later, { ...first, show: 'battery' })).toEqual({
      ...later,
      show: 'battery',
    })
  })

  it('stores the people of a chip of who is home, and nothing of a device', () => {
    const draft: ChipDraft = { ...NEW, source: 'people', people: [4, 5], show: 'battery' }
    expect(isComplete({ ...draft, people: [] })).toBe(false)
    expect(storedChip('chipchip003', null, draft)).toEqual({
      id: 'chipchip003',
      source: 'people',
      devices: [4, 5],
    })
  })
})

describe('the chips of a page while they are arranged', () => {
  const chips: readonly DashboardChip[] = [1, 2, 3].map((n) => ({
    id: `chipchip00${n}`,
    source: n === 2 ? 'weather' : 'device',
    devices: [n],
  }))
  const ids = (list: readonly DashboardChip[]): string =>
    list.map(({ id }) => id.slice(-1)).join('')

  it('moves one a place, and never off an end', () => {
    expect(ids(movedChip(chips, 'chipchip001', 1))).toBe('213')
    expect(ids(movedChip(chips, 'chipchip003', -1))).toBe('132')
    expect(movedChip(chips, 'chipchip001', -1)).toBe(chips)
    expect(movedChip(chips, 'chipchip003', 1)).toBe(chips)
  })

  it('copies one beside itself, whole, under another id', () => {
    const copied = copiedChip(chips, 'chipchip002', 'chipchip009')
    expect(ids(copied)).toBe('1293')
    expect(copied[2]).toEqual({ ...chips[1], id: 'chipchip009' })
  })
})

describe('what the editor draws of a chip', () => {
  const tileOf = (id: number) => (id === 1 ? lampOff(1, 'Sofa') : null)
  const face = (chip: object) =>
    editedChipFace({ id: 'chipchip001', source: 'device', devices: [1], ...chip }, tileOf, WORDS)

  it('draws the state of its device, and its name unless hidden', () => {
    expect(face({})).toMatchObject({ name: 'Sofa', value: 'Off' })
    expect(face({ name: 'hidden' })).toMatchObject({ name: null, title: 'Sofa' })
  })

  it('says of a battery that it is one: the editor reads no charge', () => {
    expect(face({ show: 'battery' })).toMatchObject({ name: 'Sofa', value: 'Battery' })
  })

  it('says that a device is missing, and that a chip is of a kind it does not know', () => {
    expect(face({ devices: [9] })).toMatchObject({ name: 'Missing device', outline: true })
    expect(face({ source: 'weather' })).toMatchObject({ name: 'Unknown chip', outline: true })
  })

  it('says how many people a chip of who is home counts', () => {
    expect(face({ source: 'people', devices: [4, 5] })).toMatchObject({
      name: 'People at home',
      value: '2 people',
    })
  })
})
