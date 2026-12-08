// @vitest-environment jsdom
/**
 * <ScopeSelector> (D1138): the "all, or only some" control on the selection
 * shell. Pinned: the list scrolls INSIDE its box, a picked item stays in view
 * with a working remove (also one the list does not draw), only the items the
 * caller hands over are listed or counted, and an empty pick that means
 * "every item" warns on widening.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AddManyItem } from '../../add-many-dialog/add-many-model'
import { ScopeSelector } from '../ScopeSelector'

type ObserverCallback = (entries: readonly { contentRect: { width: number } }[]) => void
let fire: ObserverCallback | null = null

beforeEach(() => {
  class FakeResizeObserver {
    constructor(callback: ObserverCallback) {
      fire = callback
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { writable: true, value: FakeResizeObserver })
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
afterEach(() => {
  cleanup()
  fire = null
})

const ITEMS: readonly AddManyItem<number>[] = [
  { id: 1, name: 'Luce salone', group: 'Salone' },
  { id: 2, name: 'Luce cucina', group: 'Cucina' },
  { id: 3, name: 'Luce studio', group: 'Studio' },
]

const OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'only', label: 'Only these' },
]

function Harness({
  initial,
  items = ITEMS,
  emptyMeansAll = false,
}: {
  readonly initial: readonly number[]
  readonly items?: readonly AddManyItem<number>[]
  readonly emptyMeansAll?: boolean
}) {
  const [value, setValue] = useState<readonly number[]>(initial)
  return (
    <ScopeSelector<number>
      options={OPTIONS}
      active="only"
      onActiveChange={() => {}}
      ariaLabel="Which devices"
      list={{
        items,
        listState: 'answered',
        noun: 'device',
        value,
        onChange: (next) => setValue(next),
        emptyMeansAll,
      }}
    />
  )
}

describe('ScopeSelector', () => {
  it('lists the handed-over items only, none of the others', () => {
    render(<Harness initial={[]} items={ITEMS.slice(0, 2)} />)
    expect(screen.getByText('Luce salone')).toBeDefined()
    expect(screen.getByText('Luce cucina')).toBeDefined()
    expect(screen.queryByText('Luce studio')).toBeNull()
  })

  it('keeps a picked item in view with a remove that works', () => {
    render(<Harness initial={[2]} />)
    const remove = screen.getByRole('button', { name: /Remove Luce cucina/i })
    fireEvent.click(remove)
    expect(screen.queryByRole('button', { name: /Remove Luce cucina/i })).toBeNull()
  })

  it('leads the tray with a pick the list no longer offers, so a narrow strip shows it', () => {
    // Stored LAST: without the reorder it would sit behind the other pills.
    render(<Harness initial={[1, 2, 3, 99]} />)
    const removes = screen.getAllByRole('button', { name: /^Remove /i })
    expect(removes[0]?.getAttribute('aria-label')).toMatch(/99/)
  })

  it('shows a stored id the list does not draw as a removable row', () => {
    render(<Harness initial={[99]} />)
    const remove = screen.getByRole('button', { name: /Remove .*99/i })
    fireEvent.click(remove)
    expect(screen.queryByRole('button', { name: /Remove .*99/i })).toBeNull()
  })

  it('scrolls the list inside its box', () => {
    render(<Harness initial={[]} />)
    const box = screen.getByTestId('scope-selector-list')
    const scroller = box.querySelector('.overflow-y-auto')
    expect(scroller).not.toBeNull()
  })

  it('switches layout from the container width', () => {
    render(<Harness initial={[1]} />)
    const box = screen.getByTestId('scope-selector-list')
    act(() => fire?.([{ contentRect: { width: 900 } }]))
    const wide = box.getAttribute('data-layout')
    act(() => fire?.([{ contentRect: { width: 500 } }]))
    expect(box.getAttribute('data-layout')).not.toBe(wide)
  })

  it('warns when an empty pick that meant every item gets its first pick', () => {
    render(<Harness initial={[]} emptyMeansAll />)
    expect(screen.getByText(/Every device/i)).toBeDefined()
    const row = within(screen.getByTestId('scope-selector-list')).getByText('Luce salone')
    fireEvent.click(row)
    expect(screen.getByRole('button', { name: /Remove Luce salone/i })).toBeDefined()
  })
})

describe('ScopeSelector — Group by and Filters (one button, as in AddManyDialog)', () => {
  const RICH: readonly AddManyItem<number>[] = [
    { id: 1, name: 'Lamp', group: 'Hall', location: 'Upstairs', type: 'light' },
    { id: 2, name: 'Blind', group: 'Kitchen', location: 'Ground', type: 'cover' },
    { id: 3, name: 'Hall sensor', group: 'Hall', location: 'Upstairs', type: 'sensor' },
  ]
  const openMenu = (): void => {
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
  }

  it('offers Group by Area / Location / None, then Type and Area, behind ONE button', () => {
    render(<Harness initial={[]} items={RICH} />)
    expect(screen.getAllByRole('button', { name: /Filters/ })).toHaveLength(1)
    openMenu()
    for (const name of ['Area', 'Location', 'None']) {
      expect(screen.getAllByRole('menuitem', { name })).not.toHaveLength(0)
    }
    expect(screen.getByRole('menuitem', { name: 'light' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Kitchen' })).toBeDefined()
  })

  it('regroups by location and flattens to no headers', () => {
    render(<Harness initial={[]} items={RICH} />)
    expect(screen.getByRole('heading', { name: /Hall/ })).toBeDefined()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Location' }))
    expect(screen.getByRole('heading', { name: /Upstairs/ })).toBeDefined()
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'None' }))
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0)
  })

  it('Type narrows the list', () => {
    render(<Harness initial={[]} items={RICH} />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'light' }))
    expect(screen.queryByText('Blind')).toBeNull()
    expect(screen.getByText('Lamp')).toBeDefined()
  })

  it('names the grouping after what it groups by when it is not an area', () => {
    render(
      <ScopeSelector<number>
        options={OPTIONS}
        active="only"
        onActiveChange={() => {}}
        ariaLabel="Which zones"
        list={{
          items: RICH,
          listState: 'answered',
          noun: 'zone',
          value: [],
          onChange: () => {},
          groupLabel: 'Camera',
          testId: 'zone-picker',
        }}
      />,
    )
    expect(screen.getByTestId('zone-picker')).toBeDefined()
    openMenu()
    expect(screen.getAllByRole('menuitem', { name: 'Camera' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('menuitem', { name: 'Area' })).toBeNull()
  })

  it('draws a row second line when the item has a detail', () => {
    render(<Harness initial={[]} items={[{ id: 1, name: 'Yard', detail: 'Camera · Reolink' }]} />)
    expect(screen.getByText('Camera · Reolink')).toBeDefined()
  })
})
