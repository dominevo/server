/**
 * The filter bar's Area dropdown against a areas read that has not answered
 * (D315, D697): drawn DISABLED and saying why — even with an area already
 * chosen, when it would otherwise vanish — the chosen area is reported paused,
 * and Reset still clears it.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceFilterBar } from '../device-filter-bar'
import {
  PICKER_NO_AREAS,
  PICKER_NO_FILTERS,
  type PickerFilters,
  type PickerAreasRead,
} from '../device-picker-model'

const CHOSEN_AREA: PickerFilters = { ...PICKER_NO_FILTERS, areas: ['night'] }

function mount(filters: PickerFilters, areas: PickerAreasRead) {
  const onFiltersChange = vi.fn<(next: PickerFilters) => void>()
  render(
    <DeviceFilterBar
      filters={filters}
      onFiltersChange={onFiltersChange}
      typeOptions={[]}
      areaOptions={[]}
      locationOptions={[]}
      areas={areas}
      searchPlaceholder="Search"
      searchLabel="Search devices"
    />,
  )
  return onFiltersChange
}

describe('DeviceFilterBar — Area dropdown without an answered areas read', () => {
  afterEach(cleanup)

  it.each([
    ['pending', /loading areas/],
    ['failed', /areas unavailable/],
  ] as const)('%s: a chosen area keeps a disabled, explained dropdown and a paused note', (state, words) => {
    mount(CHOSEN_AREA, { state })
    const trigger = screen.getByTestId('picker-filter-area').querySelector('button')
    expect(trigger?.disabled).toBe(true)
    expect(trigger?.textContent).toMatch(words)
    expect(screen.getByTestId('picker-area-filter-paused')).toBeTruthy()
  })

  it('Reset clears the chosen area', () => {
    const onFiltersChange = mount(CHOSEN_AREA, { state: 'pending' })
    fireEvent.click(screen.getByTestId('picker-reset-filters'))
    expect(onFiltersChange).toHaveBeenCalledWith(PICKER_NO_FILTERS)
  })

  it('an answered read with one area value draws no Area dropdown', () => {
    mount(PICKER_NO_FILTERS, PICKER_NO_AREAS)
    expect(screen.queryByTestId('picker-filter-area')).toBeNull()
  })
})
