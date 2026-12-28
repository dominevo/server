import { describe, expect, it } from 'vitest'
import {
  SELECTOR_SEARCH_MIN_OPTIONS,
  filterSelectorOptions,
  isSearchable,
  partitionSelected,
  selectorHeaderAction,
  selectorSummary,
  shouldRenderSelector,
  shouldShowCreateRow,
  toggleSelectorValue,
} from '../selector-model'
import { selectorA11y } from '../selector-a11y'
import { SELECTOR_CONFORMANCE_CASES, coreHarness } from '../../conformance/selector-conformance'
import type { SelectorOption } from '../selector-types'

const cams: readonly SelectorOption[] = [
  { value: 'c1', label: 'Front door', detail: 'Hikvision' },
  { value: 'c2', label: 'Garage' },
  { value: 'c3', label: 'Café terrace' },
]

describe('filterSelectorOptions', () => {
  it('returns the same array for an empty query', () => {
    expect(filterSelectorOptions(cams, '  ')).toBe(cams)
  })
  it('matches label, detail and value, accent-insensitive', () => {
    expect(filterSelectorOptions(cams, 'cafe').map((o) => o.value)).toEqual(['c3'])
    expect(filterSelectorOptions(cams, 'hikv').map((o) => o.value)).toEqual(['c1'])
    expect(filterSelectorOptions(cams, 'c2').map((o) => o.value)).toEqual(['c2'])
  })
  it('requires every word of the query, in any order', () => {
    expect(filterSelectorOptions(cams, 'door front').map((o) => o.value)).toEqual(['c1'])
    expect(filterSelectorOptions(cams, 'front garage')).toEqual([])
    expect(filterSelectorOptions(cams, 'hikvision door').map((o) => o.value)).toEqual(['c1'])
  })
  it('forgives a typing mistake and lists the best match first (planning#1713)', () => {
    expect(filterSelectorOptions(cams, 'garaeg').map((o) => o.label)).toEqual(
      filterSelectorOptions(cams, 'garage').map((o) => o.label),
    )
    const doors: readonly SelectorOption[] = [
      { value: '1', label: 'Contact', detail: 'Porta' },
      { value: '2', label: 'Seconda porta' },
      { value: '3', label: 'Porta ingresso' },
    ]
    expect(filterSelectorOptions(doors, 'porta').map((o) => o.value)).toEqual(['3', '2', '1'])
  })
  it('keeps a parent whose child matches, with only the matching children', () => {
    const tree: readonly SelectorOption[] = [
      {
        value: 'p',
        label: 'Vehicles',
        children: [
          { value: 'car', label: 'Car' },
          { value: 'bus', label: 'Bus' },
        ],
      },
      { value: 'x', label: 'Person' },
    ]
    const out = filterSelectorOptions(tree, 'bus')
    expect(out.map((o) => o.value)).toEqual(['p'])
    expect(out[0]?.children?.map((o) => o.value)).toEqual(['bus'])
  })
})

describe('isSearchable', () => {
  it('auto turns search on at 8 options, or for an async source', () => {
    expect(SELECTOR_SEARCH_MIN_OPTIONS).toBe(8)
    expect(isSearchable(7, 'auto')).toBe(false)
    expect(isSearchable(8, undefined)).toBe(true)
    expect(isSearchable(2, 'auto', { asyncSource: true })).toBe(true)
  })
  it('a creatable selector is searchable whatever the count', () => {
    expect(isSearchable(2, 'auto', { creatable: true })).toBe(true)
    expect(isSearchable(2, undefined, { creatable: true })).toBe(true)
    expect(isSearchable(2, false, { creatable: true })).toBe(false)
  })
  it('an explicit flag wins', () => {
    expect(isSearchable(50, false)).toBe(false)
    expect(isSearchable(1, true)).toBe(true)
  })
})

describe('toggleSelectorValue', () => {
  it('adds and removes without mutating', () => {
    const start = ['a']
    expect(toggleSelectorValue(start, 'b')).toEqual(['a', 'b'])
    expect(toggleSelectorValue(['a', 'b'], 'a')).toEqual(['b'])
    expect(start).toEqual(['a'])
  })
  it('refuses to add past maxItems but still removes', () => {
    expect(toggleSelectorValue(['a', 'b'], 'c', 2)).toEqual(['a', 'b'])
    expect(toggleSelectorValue(['a', 'b'], 'b', 2)).toEqual(['a'])
  })
})

describe('selectorSummary', () => {
  it('names the count once something is ticked', () => {
    expect(selectorSummary('Cameras', 0)).toBe('Cameras')
    expect(selectorSummary('Cameras', 3)).toBe('Cameras · 3')
  })
})

describe('selectorHeaderAction', () => {
  it('emptyMeans all: All, pressed while nothing is ticked', () => {
    expect(selectorHeaderAction('all', 0)).toEqual({
      kind: 'all',
      pressed: true,
    })
    expect(selectorHeaderAction('all', 2)).toEqual({
      kind: 'all',
      pressed: false,
    })
  })
  it('emptyMeans none: Clear only when something is ticked', () => {
    expect(selectorHeaderAction('none', 0)).toBeNull()
    expect(selectorHeaderAction('none', 1)).toEqual({ kind: 'clear' })
  })
})

describe('partitionSelected', () => {
  it('lists selected first in selection order, synthesising unknown values', () => {
    const { selectedOptions, rest } = partitionSelected(cams, ['c3', 'gone'])
    expect(selectedOptions.map((o) => o.label)).toEqual(['Café terrace', 'gone'])
    expect(rest.map((o) => o.value)).toEqual(['c1', 'c2'])
  })
})

describe('shouldRenderSelector', () => {
  it('is false for one option or none', () => {
    expect(shouldRenderSelector(0)).toBe(false)
    expect(shouldRenderSelector(1)).toBe(false)
    expect(shouldRenderSelector(2)).toBe(true)
  })
})

describe('shouldShowCreateRow', () => {
  it('needs creatable, a draft, and no option already named like it', () => {
    expect(shouldShowCreateRow(false, 'x', cams)).toBe(false)
    expect(shouldShowCreateRow(true, '  ', cams)).toBe(false)
    expect(shouldShowCreateRow(true, 'garage', cams)).toBe(false)
    expect(shouldShowCreateRow(true, 'Porch', cams)).toBe(true)
  })
})

describe('selectorA11y', () => {
  it('lists are listboxes, multi is multiselectable, menus are menus', () => {
    expect(selectorA11y('single')).toMatchObject({
      triggerRole: 'combobox',
      popupRole: 'listbox',
      optionRole: 'option',
      multiselectable: false,
      nativeRowRole: 'radio',
    })
    expect(selectorA11y('multi')).toMatchObject({
      multiselectable: true,
      nativeRowRole: 'checkbox',
    })
    expect(selectorA11y('menu')).toMatchObject({
      triggerRole: 'button',
      popupRole: 'menu',
      optionRole: 'menuitem',
      nativeRowRole: 'menuitem',
    })
    expect(selectorA11y('date').popupRole).toBe('grid')
    expect(selectorA11y('datetime').popupRole).toBe('grid')
  })
})

describe('conformance cases run against the core harness', () => {
  for (const c of SELECTOR_CONFORMANCE_CASES) {
    it(c.name, () => {
      c.run(coreHarness(cams))
    })
  }
})
