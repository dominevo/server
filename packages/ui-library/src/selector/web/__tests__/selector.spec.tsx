import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Selector } from '../Selector'
import {
  CAMERAS,
  DESKTOP,
  MANY,
  PHONE,
  PHONE_LANDSCAPE,
  setWindowSize,
} from './selector-test-utils'

afterEach(cleanup)

function openTrigger(): void {
  fireEvent.click(screen.getByTestId('sel'))
}

function optionAt(index: number): HTMLElement {
  const el = screen.getAllByRole('option')[index]
  if (el === undefined) throw new Error(`no option at ${index}`)
  return el
}

function rowByValue(value: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-value="${value}"]`)
  if (el === null) throw new Error(`no row ${value}`)
  return el
}

describe('Selector presentation, by window size', () => {
  it('opens an anchored popover on a regular window', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByRole('dialog', { name: 'Camera' }).getAttribute('aria-modal')).toBeNull()
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('opens a modal bottom sheet on a phone', () => {
    setWindowSize(PHONE.width, PHONE.height)
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByRole('dialog', { name: 'Camera' }).getAttribute('aria-modal')).toBe('true')
  })

  it('opens a sheet on a phone in landscape (short window)', () => {
    setWindowSize(PHONE_LANDSCAPE.width, PHONE_LANDSCAPE.height)
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByRole('dialog', { name: 'Camera' }).getAttribute('aria-modal')).toBe('true')
  })

  it('switches presentation when the window is resized while open', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    setWindowSize(PHONE.width, PHONE.height)
    expect(screen.getByRole('dialog', { name: 'Camera' }).getAttribute('aria-modal')).toBe('true')
  })
})

describe('Selector single', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('exposes combobox roles and marks the current value selected', () => {
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value="c2"
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    const trigger = screen.getByTestId('sel')
    expect(trigger.getAttribute('role')).toBe('combobox')
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.textContent).toContain('Garden')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const selected = screen
      .getAllByRole('option')
      .filter((o) => o.getAttribute('aria-selected') === 'true')
    expect(selected.map((o) => o.getAttribute('data-value'))).toEqual(['c2'])
  })

  it('is not rendered with fewer than two options', () => {
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS.slice(0, 1)}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    expect(screen.queryByTestId('sel')).toBeNull()
  })

  it('does not commit a disabled option', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="single"
        label="Camera"
        options={[...CAMERAS, { value: 'off', label: 'Offline', disabled: true }]}
        value={null}
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    fireEvent.click(screen.getByText('Offline'))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('is driven from the keyboard: arrows, Enter picks and closes, Escape closes', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    const list = screen.getByRole('listbox')
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(list.getAttribute('aria-activedescendant')).toBe(
      document.querySelector('[role="option"][data-value="c2"]')?.id,
    )
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('c2')
    expect(screen.queryByRole('listbox')).toBeNull()

    openTrigger()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it.each([
    ['popover', DESKTOP],
    ['sheet', PHONE],
  ])('returns focus to the trigger after Escape and after a pick (%s)', (_name, size) => {
    setWindowSize(size.width, size.height)
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    const trigger = screen.getByTestId('sel')
    openTrigger()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    trigger.blur()
    openTrigger()
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('type-ahead jumps to the row starting with the typed letters', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="single"
        label="Camera"
        options={CAMERAS}
        value={null}
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    const list = screen.getByRole('listbox')
    fireEvent.keyDown(list, { key: 'g' })
    fireEvent.keyDown(list, { key: 'a' })
    fireEvent.keyDown(list, { key: 'r' })
    fireEvent.keyDown(list, { key: 'a' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('c3')
  })
})

describe('Selector search', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('shows no search box under eight options, a search box from eight', () => {
    const { unmount } = render(
      <Selector
        kind="single"
        label="X"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.queryByTestId('selector-search')).toBeNull()
    unmount()
    render(
      <Selector
        kind="single"
        label="X"
        options={MANY}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByTestId('selector-search')).toBeTruthy()
  })

  it('filters, folds accents and says "No matches" for a miss', () => {
    render(
      <Selector
        kind="single"
        label="X"
        options={[...MANY, { value: 'cafe', label: 'Café' }]}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    const search = screen.getByTestId('selector-search')
    fireEvent.change(search, { target: { value: 'cafe' } })
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('data-value'))).toEqual(['cafe'])
    fireEvent.change(search, { target: { value: 'zzzz' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No matches')).toBeTruthy()
  })

  it('focuses the search box on a regular window and not on a phone', () => {
    render(
      <Selector
        kind="single"
        label="X"
        options={MANY}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(document.activeElement === screen.getByTestId('selector-search')).toBe(true)
    cleanup()
    setWindowSize(PHONE.width, PHONE.height)
    render(
      <Selector
        kind="single"
        label="X"
        options={MANY}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(document.activeElement === screen.getByTestId('selector-search')).toBe(false)
  })

  it('reports the query for a server-side search', () => {
    const onSearchChange = vi.fn()
    render(
      <Selector
        kind="single"
        label="X"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        onSearchChange={onSearchChange}
        testId="sel"
      />,
    )
    openTrigger()
    fireEvent.change(screen.getByTestId('selector-search'), { target: { value: 'gar' } })
    expect(onSearchChange).toHaveBeenCalledWith('gar')
  })

  it('renders a window of rows for a very long list', () => {
    const long = Array.from({ length: 1000 }, (_, i) => ({
      value: `v${String(i)}`,
      label: `Row ${String(i)}`,
    }))
    render(
      <Selector
        kind="single"
        label="X"
        options={long}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getAllByRole('option').length).toBeLessThan(120)
  })
})

describe('Selector multi', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('marks the list multiselectable, applies each toggle at once and keeps the list open', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="multi"
        label="Cameras"
        options={CAMERAS}
        value={['c1']}
        emptyMeans="all"
        onChange={onChange}
        testId="sel"
      />,
    )
    expect(screen.getByTestId('sel').textContent).toContain('Cameras · 1')
    openTrigger()
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true')
    fireEvent.click(document.querySelector('[role="option"][data-value="c2"]') as Element)
    expect(onChange).toHaveBeenCalledWith(['c1', 'c2'])
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('"All" is pressed while nothing is ticked and clears the ticks otherwise', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <Selector
        kind="multi"
        label="C"
        options={CAMERAS}
        value={[]}
        emptyMeans="all"
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByTestId('selector-header-action').getAttribute('aria-pressed')).toBe('true')
    rerender(
      <Selector
        kind="multi"
        label="C"
        options={CAMERAS}
        value={['c1']}
        emptyMeans="all"
        onChange={onChange}
        testId="sel"
      />,
    )
    const action = screen.getByTestId('selector-header-action')
    expect(action.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(action)
    expect(onChange).toHaveBeenCalledWith([])
  })

  it('refuses a tick past maxItems but still unticks', () => {
    const onChange = vi.fn()
    render(
      <Selector
        kind="multi"
        label="C"
        options={CAMERAS}
        value={['c1']}
        emptyMeans="none"
        maxItems={1}
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    fireEvent.click(document.querySelector('[role="option"][data-value="c2"]') as Element)
    expect(onChange).toHaveBeenCalledWith(['c1'])
    fireEvent.click(document.querySelector('[role="option"][data-value="c1"]') as Element)
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('compact: a Done button closes; regular has none', () => {
    const props = {
      kind: 'multi',
      label: 'C',
      options: CAMERAS,
      value: [],
      emptyMeans: 'all',
      onChange: vi.fn(),
      testId: 'sel',
    } as const
    render(<Selector {...props} />)
    openTrigger()
    expect(screen.queryByTestId('selector-done')).toBeNull()
    cleanup()
    setWindowSize(PHONE.width, PHONE.height)
    render(<Selector {...props} />)
    openTrigger()
    fireEvent.click(screen.getByTestId('selector-done'))
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keeps ticked rows first for a long list, frozen while open', () => {
    const { rerender } = render(
      <Selector
        kind="multi"
        label="C"
        options={MANY}
        value={['o9']}
        emptyMeans="none"
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(optionAt(0).getAttribute('data-value')).toBe('o9')
    rerender(
      <Selector
        kind="multi"
        label="C"
        options={MANY}
        value={['o9', 'o2']}
        emptyMeans="none"
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    expect(optionAt(1).getAttribute('data-value')).not.toBe('o2')
  })

  it('a parent row ticks its children and shows mixed when only some are ticked', () => {
    const onChange = vi.fn()
    const tree = [
      {
        value: 'motion',
        label: 'Motion',
        children: [
          { value: 'm1', label: 'Door' },
          { value: 'm2', label: 'Yard' },
        ],
      },
      { value: 'sound', label: 'Sound' },
    ]
    render(
      <Selector
        kind="multi"
        label="Kinds"
        options={tree}
        value={['m1']}
        emptyMeans="all"
        onChange={onChange}
        testId="sel"
      />,
    )
    openTrigger()
    expect(rowByValue('motion').getAttribute('aria-checked')).toBe('mixed')
    fireEvent.click(document.querySelector('[data-value="motion"]') as Element)
    expect(onChange).toHaveBeenCalledWith(['m1', 'm2'])
  })
})

describe('Selector menu', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('runs the action, closes, and uses menu roles', () => {
    const onAction = vi.fn()
    render(
      <Selector
        kind="menu"
        label="Actions"
        trigger="icon"
        options={[
          { value: 'edit', label: 'Edit' },
          { value: 'rm', label: 'Delete', tone: 'danger' },
        ]}
        onAction={onAction}
        testId="sel"
      />,
    )
    const trigger = screen.getByTestId('sel')
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(trigger)
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
    expect(screen.getByText('Delete').closest('[role="menuitem"]')?.className).toContain(
      'text-danger',
    )
    fireEvent.click(screen.getByText('Delete'))
    expect(onAction).toHaveBeenCalledWith('rm')
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('Selector states', () => {
  beforeEach(() => setWindowSize(DESKTOP.width, DESKTOP.height))

  it('loading shows skeleton rows, failed shows a retry, never an empty list', () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <Selector
        kind="single"
        label="X"
        options={[]}
        state="loading"
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    openTrigger()
    expect(screen.getByTestId('selector-loading')).toBeTruthy()
    expect(screen.queryByText('No options available.')).toBeNull()
    rerender(
      <Selector
        kind="single"
        label="X"
        options={[]}
        state="failed"
        onRetry={onRetry}
        value={null}
        onChange={vi.fn()}
        testId="sel"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('a controlled trigger="none" selector opens from the owner and reports closing', () => {
    const onOpenChange = vi.fn()
    render(
      <Selector
        kind="single"
        label="X"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        trigger="none"
        open
        onOpenChange={onOpenChange}
      />,
    )
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('renders a footer and a custom option', () => {
    render(
      <Selector
        kind="single"
        label="X"
        options={CAMERAS}
        value={null}
        onChange={vi.fn()}
        testId="sel"
        footer={<button type="button">Add new…</button>}
        renderOption={(o) => <b>{o.label.toUpperCase()}</b>}
      />,
    )
    openTrigger()
    expect(screen.getByText('GARDEN')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add new…' })).toBeTruthy()
  })
})

describe('Selector trigger sizing', () => {
  it('merges triggerClassName onto the trigger itself, keeping the chip look', () => {
    setWindowSize(DESKTOP.width, DESKTOP.height)
    render(
      <Selector
        kind="multi"
        emptyMeans="all"
        trigger="chip"
        label="Camera"
        testId="sel"
        triggerClassName="h-11 sm:h-8"
        options={CAMERAS}
        value={[]}
        onChange={vi.fn()}
      />,
    )
    const trigger = screen.getByTestId('sel')
    expect(trigger.className).toContain('h-11')
    expect(trigger.className).toContain('sm:h-8')
    expect(trigger.className).toContain('rounded-full')
  })
})
