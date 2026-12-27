/** Which place is the home: one that was removed is said, not left out. */
import type { Place } from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { HOUSE_PLACE } from '../../__fixtures__/demo-people'
import { widget } from '../../__fixtures__/documents'
import { HomePlaceField } from '../PeopleFields'

const hub = vi.hoisted(() => ({ places: { current: undefined as unknown } }))
vi.mock('../../data/people', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/people')>()),
  usePlaces: () => ({ data: hub.places.current, isError: false, refetch: vi.fn() }),
}))

function chosen(places: readonly Place[] | undefined): string | undefined {
  hub.places.current = places
  render(
    <HomePlaceField
      widget={widget('people01', 'people', [], { homePlaceId: HOUSE_PLACE.id })}
      size={{ w: 4, h: 1 }}
      callerId="alice"
      onChange={() => undefined}
    />,
  )
  const select = screen.getByRole('combobox', { name: 'Which place is the home' })
  return select instanceof HTMLSelectElement
    ? select.selectedOptions[0]?.textContent?.trim()
    : select.textContent?.trim()
}

afterEach(cleanup)

it('names the place chosen, and says when it is no longer there', () => {
  expect(chosen([HOUSE_PLACE])).toBe('Villa')
  cleanup()
  expect(chosen([{ ...HOUSE_PLACE, id: 'pl-home', name: 'Home' }])).toBe(
    'A place that is no longer there',
  )
  cleanup()
  expect(chosen(undefined)).toBe('The place chosen before')
})
