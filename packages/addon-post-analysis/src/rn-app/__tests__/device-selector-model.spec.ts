import { describe, expect, it } from 'vitest'

import { idsAfterSelection, pickerViewOf, selectorGroupsOf } from '../editor/device-selector-model.js'
import { PICKER_NO_FILTERS } from '../form/device-picker-model.js'
import { supportsSelector } from '../nc-kit-gate.js'

const FLEET = [
  { id: 1, name: 'Front door', type: 'camera', location: 'Outside' },
  { id: 2, name: 'Garden', type: 'camera', location: 'Outside', detail: 'in Yard' },
  { id: 3, name: 'Hall', type: 'camera', location: 'Inside' },
]

describe('selectorGroupsOf', () => {
  it('one group per (type, room), titled by the caller, options carry the id as text and the detail', () => {
    const { groups, byValue } = selectorGroupsOf(FLEET, (g) => `${g.type ?? '-'} · ${g.location ?? '-'}`)
    expect(groups.map((g) => g.title)).toEqual(['camera · Inside', 'camera · Outside'])
    expect(groups[1]?.options).toEqual([
      { value: '1', label: 'Front door' },
      { value: '2', label: 'Garden', detail: 'in Yard' },
    ])
    expect(byValue.get('3')).toBe(3)
  })

  it('string ids come back as strings, not numbers', () => {
    const { byValue } = selectorGroupsOf([{ id: 'agent-1', name: 'A', type: 'agent' }], () => 'g')
    expect(byValue.get('agent-1')).toBe('agent-1')
  })
})

describe('idsAfterSelection', () => {
  const { byValue } = selectorGroupsOf(FLEET, () => 'g')

  it('maps the selector answer to ids', () => {
    expect(idsAfterSelection([], ['1', '3'], byValue)).toEqual([1, 3])
  })

  it('keeps a selected id the list does not draw, and drops an unticked listed one', () => {
    expect(idsAfterSelection([99, 1], ['2'], byValue)).toEqual([99, 2])
  })
})

describe('supportsSelector', () => {
  it('is the presence of the export, not a version', () => {
    expect(supportsSelector({ Selector: () => null })).toBe(true)
    expect(supportsSelector({})).toBe(false)
    expect(supportsSelector({ Selector: undefined })).toBe(false)
  })
})

describe('pickerViewOf — what the operator could always do', () => {
  const MIXED = [
    ...FLEET,
    { id: 7, name: 'Probe', type: 'sensor', location: 'Cellar' },
  ]

  it('the search finds a device by its room and by its type, not only its name', () => {
    expect(pickerViewOf(MIXED, { ...PICKER_NO_FILTERS, query: 'cellar' }, []).matches.map((d) => d.id)).toEqual([7])
    expect(pickerViewOf(MIXED, { ...PICKER_NO_FILTERS, query: 'sensor' }, []).matches.map((d) => d.id)).toEqual([7])
  })

  it('the Type chip has its options and narrows the list', () => {
    const view = pickerViewOf(MIXED, { ...PICKER_NO_FILTERS, types: ['sensor'] }, [])
    expect(view.typeOptions.length).toBe(2)
    expect(view.matches.map((d) => d.id)).toEqual([7])
  })

  it('a selected device the filters hide is counted, and selecting through the view keeps it', () => {
    const view = pickerViewOf(MIXED, { ...PICKER_NO_FILTERS, query: 'cellar' }, [1])
    expect(view.hiddenSelected).toBe(1)
    const { byValue } = selectorGroupsOf(view.matches, () => 'g')
    expect(idsAfterSelection([1], ['7'], byValue)).toEqual([1, 7])
  })
})
