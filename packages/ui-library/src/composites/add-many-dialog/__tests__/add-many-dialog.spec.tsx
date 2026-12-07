import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
})
