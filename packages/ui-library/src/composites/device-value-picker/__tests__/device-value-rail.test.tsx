// @vitest-environment jsdom
/**
 * The filter rail while a search narrows the fleet: its facets collapse to one
 * option each and the rail draws nothing. That re-render must keep the same
 * hooks (React #300 "Rendered fewer hooks than expected" on a phone).
 */
import type { DeviceSearchFacets } from '@dominevo/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../generated/system-hooks', () => ({
  useIntegrationsList: () => ({ data: [] }),
  useAddonsList: () => ({ data: [] }),
}))

import { defaultUiText, type UiTextFn, UiTextProvider } from '../../../contexts/ui-text'
import { NO_FACETS } from '../device-value-picker-model'
import { DeviceValueRail } from '../device-value-rail'

afterEach(cleanup)

const WIDE: DeviceSearchFacets = {
  areas: [],
  locations: [
    { value: 'Kitchen', count: 2 },
    { value: 'Hall', count: 3 },
  ],
  integrations: [
    { id: 'a', label: 'A', count: 2 },
    { id: 'b', label: 'B', count: 3 },
  ],
  types: [
    { value: 'light', count: 2 },
    { value: 'camera', count: 3 },
  ],
}

const NARROW: DeviceSearchFacets = {
  areas: [],
  locations: [{ value: 'Hall', count: 1 }],
  integrations: [{ id: 'b', label: 'B', count: 1 }],
  types: [{ value: 'camera', count: 1 }],
}

describe('DeviceValueRail', () => {
  it('keeps its hooks when the facets collapse to nothing to choose between', () => {
    const view = render(
      <DeviceValueRail facets={WIDE} selection={NO_FACETS} onToggle={() => undefined} />,
    )
    expect(view.container.querySelector('nav')).not.toBeNull()
    expect(() =>
      view.rerender(
        <DeviceValueRail facets={NARROW} selection={NO_FACETS} onToggle={() => undefined} />,
      ),
    ).not.toThrow()
    expect(view.container.querySelector('nav')).toBeNull()
    expect(() =>
      view.rerender(
        <DeviceValueRail facets={WIDE} selection={NO_FACETS} onToggle={() => undefined} />,
      ),
    ).not.toThrow()
    expect(view.container.querySelector('nav')).not.toBeNull()
  })

  it('names the kinds in the language of the page', () => {
    const italian: UiTextFn = (key, fallback, vars) =>
      key === 'uiLibrary.deviceMeta.type.light' ? 'Luce' : defaultUiText(key, fallback, vars)
    render(
      <UiTextProvider t={italian}>
        <DeviceValueRail
          facets={{
            ...WIDE,
            types: [
              { value: 'light', count: 3 },
              { value: 'camera', count: 2 },
            ],
          }}
          selection={NO_FACETS}
          onToggle={() => undefined}
        />
      </UiTextProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Type/ }))
    expect(screen.getByText('Luce')).toBeTruthy()
    expect(screen.queryByText('Light')).toBeNull()
  })
})
