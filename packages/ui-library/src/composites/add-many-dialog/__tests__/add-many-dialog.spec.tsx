import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectOption, selectOptionValues } from '../../../testing/select-option'
import { AddManyDialog } from '../AddManyDialog'
import { type AddManyItem, buildListing } from '../add-many-model'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false
  }
  class FakeResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: FakeResizeObserver,
  })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  })
})
afterEach(cleanup)

const ITEMS: readonly AddManyItem<number>[] = [
  { id: 1, name: 'Lamp', group: 'Hall' },
  { id: 2, name: 'Sensor', group: 'Hall' },
  { id: 3, name: 'Blind', group: 'Kitchen' },
]

interface OpenOptions {
  readonly lockedIds?: readonly number[]
  readonly listState?: 'pending' | 'answered' | 'failed'
  readonly items?: readonly AddManyItem<number>[]
}

function open(options: OpenOptions = {}) {
  const onConfirm = vi.fn()
  render(
    <AddManyDialog<number>
      open
      title="Add devices"
      items={options.items ?? ITEMS}
      listState={options.listState ?? 'answered'}
      {...(options.lockedIds !== undefined ? { lockedIds: options.lockedIds } : {})}
      confirmLabel={(n) => `Add ${String(n)}`}
      onConfirm={onConfirm}
      onClose={vi.fn()}
    />,
  )
  return onConfirm
}

const isOn = (el: HTMLElement): boolean =>
  (el as HTMLInputElement).checked || el.getAttribute('aria-checked') === 'true'
const isOff = (el: HTMLElement): boolean =>
  el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'

describe('AddManyDialog', () => {
  it('pre-selects nothing, and confirm returns exactly the ticked ids', () => {
    const onConfirm = open()
    expect(
      screen.getAllByRole('button', { name: 'Add 0' }).every((b) => b.hasAttribute('disabled')),
    ).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Lamp/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Blind/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add 2' })[0] as HTMLElement)
    expect(onConfirm).toHaveBeenCalledWith([1, 3])
  })

  it('shows locked ids checked and disabled, and never returns them', () => {
    const onConfirm = open({ lockedIds: [2] })
    const locked = screen.getByRole('checkbox', { name: /Sensor/ })
    expect(isOn(locked)).toBe(true)
    expect(isOff(locked)).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Lamp/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add 1' })[0] as HTMLElement)
    expect(onConfirm).toHaveBeenCalledWith([1])
  })

  it('keeps a ticked item in the tray while the search hides it, and removes it from the tray', () => {
    const onConfirm = open()
    fireEvent.click(screen.getByRole('checkbox', { name: /Lamp/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), {
      target: { value: 'blind' },
    })
    expect(screen.queryByRole('checkbox', { name: /Lamp/ })).toBeNull()
    const tray = screen.getByTestId('selection-shell-tray')
    fireEvent.click(within(tray).getByRole('button', { name: /Lamp/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Blind/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Add 1' })[0] as HTMLElement)
    expect(onConfirm).toHaveBeenCalledWith([3])
  })

  it('offers no "show unsupported" link', () => {
    open()
    expect(screen.queryByText(/unsupported/i)).toBeNull()
  })

  it('says the list failed instead of looking empty', () => {
    open({ listState: 'failed', items: [] })
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByText('Nothing to add.')).toBeNull()
  })
})

describe('buildListing', () => {
  const base = {
    query: '',
    suggestedIds: [] as readonly number[],
    suggestedTitle: 'Suggested',
    ungroupedTitle: 'Other',
  }
  it('leads with suggestions once, then groups in first-seen order', () => {
    const groups = buildListing<number>({ ...base, items: ITEMS, suggestedIds: [3] })
    expect(groups.map((g) => g.title)).toEqual(['Suggested', 'Hall'])
    expect(groups[0]?.items.map((i) => i.id)).toEqual([3])
  })
  it('filters by name, detail and group', () => {
    const groups = buildListing<number>({ ...base, items: ITEMS, query: 'kitchen' })
    expect(groups.flatMap((g) => g.items.map((i) => i.id))).toEqual([3])
  })
  it('sorts rows by name; named groups first, "Other" last', () => {
    const items: readonly AddManyItem<number>[] = [
      { id: 1, name: 'Zed' },
      { id: 2, name: 'Walnut', group: 'Study' },
      { id: 3, name: 'Alpha', group: 'Attic' },
      { id: 4, name: 'Beta', group: 'Study' },
    ]
    const groups = buildListing<number>({ ...base, items })
    expect(groups.map((g) => g.title)).toEqual(['Attic', 'Study', 'Other'])
    expect(groups[1]?.items.map((i) => i.name)).toEqual(['Beta', 'Walnut'])
  })
  it('sorts a location grouping the same way, "Other" last', () => {
    const items: readonly AddManyItem<number>[] = [
      { id: 1, name: 'A' },
      { id: 2, name: 'B', location: 'Yard' },
      { id: 3, name: 'C', location: 'Cellar' },
    ]
    const groups = buildListing<number>({ ...base, items, groupBy: 'location' })
    expect(groups.map((g) => g.title)).toEqual(['Cellar', 'Yard', 'Other'])
  })
  it('keeps two rooms of one name on different floors apart, named by their chain', () => {
    const items: readonly AddManyItem<number>[] = [
      { id: 1, name: 'Lamp', group: 'Bedroom', groupPath: ['Home', 'First floor', 'Bedroom'] },
      { id: 2, name: 'Bed', group: 'Bedroom', groupPath: ['Home', 'Ground floor', 'Bedroom'] },
    ]
    const groups = buildListing<number>({ ...base, items })
    expect(groups).toHaveLength(2)
    expect(groups.map((g) => g.title)).toEqual([
      'Home › First floor › Bedroom',
      'Home › Ground floor › Bedroom',
    ])
  })
})

const RICH: readonly AddManyItem<number>[] = [
  { id: 1, name: 'Lamp', group: 'Hall', location: 'Ground', type: 'light' },
  { id: 2, name: 'Sensor', group: 'Hall', location: 'Ground', type: 'sensor' },
  { id: 3, name: 'Blind', group: 'Kitchen', location: 'Upstairs', type: 'cover' },
]

describe('AddManyDialog group All / None', () => {
  it('ticks a group, leaving locked items and other groups alone', () => {
    const onConfirm = open({ items: RICH, lockedIds: [2] })
    selectOption(screen.getByRole('combobox', { name: 'Group by' }), 'area')
    fireEvent.click(screen.getByRole('button', { name: 'Select all in Hall' }))
    expect(isOn(screen.getByRole('checkbox', { name: /Lamp/ }))).toBe(true)
    expect(isOn(screen.getByRole('checkbox', { name: /Blind/ }))).toBe(false)
    // The locked sensor stays checked and disabled, and is not part of the draft.
    expect(isOff(screen.getByRole('checkbox', { name: /Sensor/ }))).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: 'Add 1' })[0] as HTMLElement)
    expect(onConfirm).toHaveBeenCalledWith([1])
  })

  it('None clears only that group', () => {
    open({ items: RICH })
    selectOption(screen.getByRole('combobox', { name: 'Group by' }), 'area')
    fireEvent.click(screen.getByRole('checkbox', { name: /Blind/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Select all in Hall' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection in Hall' }))
    expect(isOn(screen.getByRole('checkbox', { name: /Lamp/ }))).toBe(false)
    expect(isOn(screen.getByRole('checkbox', { name: /Blind/ }))).toBe(true)
  })
})

const ROWS: readonly AddManyItem<number>[] = [
  {
    id: 1,
    name: 'Porch lamp',
    group: 'Porch',
    type: 'Light',
    role: 'Floodlight',
    integration: 'Hue',
  },
  { id: 2, name: 'Hall lamp', group: 'Hall', type: 'Light', integration: 'Hue' },
  {
    id: 3,
    name: 'Hall motion',
    group: 'Hall',
    type: 'Sensor',
    role: 'PIR sensor',
    integration: 'Zigbee',
  },
  {
    id: 4,
    name: 'Cellar siren',
    group: 'Cellar',
    type: 'Siren',
    role: 'Siren',
    integration: 'Zigbee',
  },
]

const headings = (): string[] =>
  screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '')
const names = (): string[] =>
  within(screen.getByTestId('selection-shell-list'))
    .queryAllByRole('checkbox')
    .map((c) => c.closest('label')?.textContent ?? '')

describe('AddManyDialog filter row', () => {
  it('is one row under the search, grouped by Device type by default', () => {
    open({ items: ROWS })
    expect(screen.getAllByTestId('shell-filter-row')).toHaveLength(1)
    expect(headings()).toEqual(['Light · 2', 'Siren · 1', 'Sensor · 1'].sort())
    expect(screen.getByRole('combobox', { name: 'Group by' }).textContent).toBe('Device type')
  })

  it('Group by is ONE selector, never a run of chips, and the row never scrolls sideways', () => {
    open({ items: ROWS })
    const groupBy = screen.getByRole('combobox', { name: 'Group by' })
    expect(selectOptionValues(groupBy)).toEqual(['type', 'area', 'integration', 'none'])
    expect(screen.queryByRole('button', { name: 'Integration' })).toBeNull()
    const row = screen.getByTestId('shell-filter-row')
    expect(row.outerHTML).not.toContain('overflow-x-auto')
    // The controls wrap; the X sits outside the wrapping run, so it never drops to a line of its own.
    const wrapping = row.querySelector('.flex-wrap')
    expect(wrapping).not.toBeNull()
    expect(wrapping?.contains(screen.getByRole('button', { name: 'Clear filters' }))).toBe(false)
  })

  it('regroups by Area, by Integration, and flat', () => {
    open({ items: ROWS })
    const groupBy = (): HTMLElement => screen.getByRole('combobox', { name: 'Group by' })
    selectOption(groupBy(), 'area')
    expect(headings()).toEqual(['Cellar · 1', 'Hall · 2', 'Porch · 1'])
    expect(groupBy().textContent).toBe('Area')
    selectOption(groupBy(), 'integration')
    expect(headings()).toEqual(['Hue · 2', 'Zigbee · 2'])
    selectOption(groupBy(), 'none')
    expect(headings()).toEqual([])
    expect(names()).toHaveLength(4)
  })

  it('one X clears the search text and every facet, and is disabled with nothing to clear', () => {
    open({ items: ROWS })
    const clear = (): HTMLButtonElement =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Clear filters' })
    expect(clear().disabled).toBe(true)
    const search = screen.getByRole<HTMLInputElement>('textbox', { name: 'Search' })
    fireEvent.change(search, { target: { value: 'lmp' } })
    expect(clear().disabled).toBe(false)
    fireEvent.click(screen.getByTestId('shell-facet-type'))
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Device type' })).getByRole('checkbox', {
        name: /Light/,
      }),
    )
    selectOption(screen.getByRole('combobox', { name: 'Group by' }), 'area')
    fireEvent.click(clear())
    expect(search.value).toBe('')
    expect(names()).toHaveLength(4)
    expect(screen.getByTestId('shell-facet-type').textContent).not.toContain('·')
    expect(clear().disabled).toBe(true)
    // Group by is a view, not a filter: the X leaves it alone.
    expect(screen.getByRole('combobox', { name: 'Group by' }).textContent).toBe('Area')
  })

  it('lists only the values present, with counts, and several ticked values widen the list', () => {
    open({ items: ROWS })
    fireEvent.click(screen.getByTestId('shell-facet-type'))
    const list = screen.getByRole('list', { name: 'Device type' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Light2', 'Sensor1', 'Siren1'])
    fireEvent.click(within(list).getByRole('checkbox', { name: /Light/ }))
    expect(names()).toHaveLength(2)
    fireEvent.click(within(list).getByRole('checkbox', { name: /Siren/ }))
    expect(names()).toHaveLength(3)
    expect(screen.getByTestId('shell-facet-type').textContent).toContain('2')
  })

  it('role filter narrows to the ticked roles', () => {
    open({ items: ROWS })
    fireEvent.click(screen.getByTestId('shell-facet-role'))
    // Roles are offered only where an item has one: 3 of the 4 do.
    const list = screen.getByRole('list', { name: 'Device role' })
    fireEvent.click(within(list).getByRole('checkbox', { name: /PIR sensor/ }))
    expect(names()).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: /Hall motion/ })).toBeTruthy()
  })

  it('searches fuzzily over area, integration, type and role, INSIDE the active filters', () => {
    open({ items: ROWS })
    const search = screen.getByRole('textbox', { name: 'Search' })
    fireEvent.change(search, { target: { value: 'zigbee' } })
    expect(names()).toHaveLength(2)
    fireEvent.change(search, { target: { value: 'flood' } })
    expect(names()).toHaveLength(1)
    // Letters in order: "pr lmp" is not a prefix, "plmp" is not either; "lmp" is in "lamp".
    fireEvent.change(search, { target: { value: 'lmp' } })
    expect(names()).toHaveLength(2)
    // The type filter Sensor leaves no lamp for the same search.
    fireEvent.click(screen.getByTestId('shell-facet-type'))
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Device type' })).getByRole('checkbox', {
        name: /Sensor/,
      }),
    )
    expect(screen.getByTestId('add-many-no-match')).toBeTruthy()
  })

  it('hides a group the search leaves empty', () => {
    open({ items: ROWS })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), {
      target: { value: 'siren' },
    })
    expect(headings()).toEqual(['Siren · 1'])
  })

  it('draws the row even with nothing to choose: Group by and the X keep their place, disabled', () => {
    open({ items: [{ id: 1, name: 'Lamp' }] })
    expect(screen.getAllByTestId('shell-filter-row')).toHaveLength(1)
    expect(screen.getByRole<HTMLButtonElement>('combobox', { name: 'Group by' }).disabled).toBe(
      true,
    )
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Clear filters' }).disabled).toBe(
      true,
    )
  })

  it("keeps the owner's own narrowing (Show) working", () => {
    const onFilterChange = vi.fn()
    render(
      <AddManyDialog<number>
        open
        title="Add"
        items={ROWS}
        listState="answered"
        filters={[
          { id: 'motion', label: 'Motion' },
          { id: 'all', label: 'All' },
        ]}
        filterId="motion"
        onFilterChange={onFilterChange}
        confirmLabel={(n) => `Add ${String(n)}`}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Motion', pressed: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(onFilterChange).toHaveBeenCalledWith('all')
  })
})

describe('scroll containment', () => {
  it('locks the page scroll while a dialog is open and restores it on close', () => {
    document.body.style.overflow = ''
    const { unmount } = render(
      <AddManyDialog<number>
        open
        title="Add"
        items={ROWS}
        listState="answered"
        confirmLabel={(n) => `Add ${String(n)}`}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(document.body.style.overflow).toBe('hidden')
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('keeps wheel scrolling inside the list, the filter list and the dialog body', () => {
    open({ items: ROWS })
    expect(screen.getByTestId('selection-shell-list').className).toContain('overscroll-contain')
    fireEvent.click(screen.getByTestId('shell-facet-type'))
    expect(screen.getByRole('list', { name: 'Device type' }).parentElement?.className).toContain(
      'overscroll-contain',
    )
  })
})

describe('AddManyDialog empty states', () => {
  it('says there is no match when search hides every row, even with locked items', () => {
    open({ items: RICH, lockedIds: [2] })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), {
      target: { value: 'zzz' },
    })
    expect(screen.getByTestId('add-many-no-match')).toBeTruthy()
  })

  it('says the custom empty message when there is nothing to offer at all', () => {
    render(
      <AddManyDialog<number>
        open
        title="Add"
        items={[]}
        listState="answered"
        emptyMessage="Everything is already linked."
        confirmLabel={(n) => `Add ${String(n)}`}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('Everything is already linked.')).toBeTruthy()
  })
})

describe('AddManyDialog filter row on a phone', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 639px') || query.includes('max-width: 767px'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    })
  })

  it('shows compact triggers in a grid, no inline Group by segments', () => {
    open({ items: ROWS })
    const row = screen.getByTestId('shell-filter-row')
    expect(row.getAttribute('data-layout')).toBe('phone')
    expect(row.className).not.toContain('overflow-x-auto')
    expect(screen.queryByRole('button', { name: 'None', pressed: false })).toBeNull()
    expect(screen.getByTestId('shell-group-by').textContent).toContain('Device type')
    // caption and value are two truncating lines, so a long value ellipsises the same in every theme
    expect(screen.getByTestId('shell-group-by-value').className).toContain('truncate')
    expect(screen.getByTestId('shell-group-by-value').textContent).toBe('Device type')
    expect(screen.getByTestId('shell-facet-type')).toBeTruthy()
    expect(screen.getByTestId('shell-facet-role')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeTruthy()
  })

  it('regroups from the Group by sheet', () => {
    open({ items: ROWS })
    fireEvent.click(screen.getByTestId('shell-group-by'))
    const list = screen.getByRole('list', { name: 'Group by' })
    fireEvent.click(within(list).getByRole('button', { name: 'Area' }))
    expect(headings()).toEqual(['Cellar · 1', 'Hall · 2', 'Porch · 1'])
    // a single-choice pick closes the sheet
    expect(screen.queryByRole('list', { name: 'Group by' })).toBeNull()
  })

  it('opens the choice as a bottom sheet dialog', () => {
    open({ items: ROWS })
    fireEvent.click(screen.getByTestId('shell-group-by'))
    const list = screen.getByRole('list', { name: 'Group by' })
    expect(list.closest('[role="dialog"]')).not.toBeNull()
  })

  it('filters from a facet sheet with a count on its trigger', () => {
    open({ items: ROWS })
    fireEvent.click(screen.getByTestId('shell-facet-type'))
    const list = screen.getByRole('list', { name: 'Device type' })
    fireEvent.click(within(list).getAllByRole('checkbox')[0]!)
    expect(screen.getByTestId('shell-facet-type').textContent).toContain('1')
    expect(names().length).toBeLessThan(4)
    // a multi-choice facet sheet stays open for further ticks
    expect(screen.getByRole('list', { name: 'Device type' })).toBeTruthy()
  })
})
