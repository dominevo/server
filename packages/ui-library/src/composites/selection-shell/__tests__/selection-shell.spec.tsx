import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ColumnsShell } from '../../columns-shell/ColumnsShell'
import { SelectionShell, SelectionShellGroup, SelectionShellRow } from '../SelectionShell'
import { layoutForWidth } from '../use-container-layout'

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
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: FakeResizeObserver,
  })
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: query === '(pointer: coarse)' ? coarse : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  })
  coarse = false
})
afterEach(() => {
  cleanup()
  fire = null
})

let coarse = false

const NAMES = ['Luce salone', 'Luce cucina', 'Luce studio', 'Luce veranda']

function Harness({ initial }: { readonly initial: readonly number[] }) {
  const [picked, setPicked] = useState<readonly number[]>(initial)
  return (
    <SelectionShell
      search={<input aria-label="Search" />}
      selected={picked.map((id) => ({ id, label: NAMES[id] ?? '' }))}
      onRemove={(id) => setPicked((prev) => prev.filter((x) => x !== id))}
      onClear={() => setPicked([])}
      onConfirm={() => {}}
      listLabel="Devices"
    >
      <SelectionShellGroup title="Area" count={NAMES.length}>
        {NAMES.map((name, id) => (
          <SelectionShellRow
            key={name}
            label={name}
            checked={picked.includes(id)}
            onToggle={() =>
              setPicked((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
              )
            }
          />
        ))}
      </SelectionShellGroup>
    </SelectionShell>
  )
}

function resizeTo(width: number): void {
  act(() => {
    fire?.([{ contentRect: { width } }])
  })
}

describe('SelectionShell scrolling', () => {
  it('scrolls the list inside a bounded shell, never the page', () => {
    render(<Harness initial={[]} />)
    const shell = screen.getByTestId('selection-shell')
    const list = screen.getByTestId('selection-shell-list')
    expect(list.className).toContain('overflow-y-auto')
    expect(list.className).toContain('min-h-0')
    expect(shell.className).toContain('max-h-[min(70vh,34rem)]')
    expect(shell.className).toContain('overflow-hidden')
  })

  it('lets a group header scroll away with its own group (never pinned, so headers cannot stack)', () => {
    render(<Harness initial={[]} />)
    const header = screen.getByRole('heading', { name: /Area/ })
    expect(header.className).not.toContain('sticky')
    expect(header.closest('div')?.className ?? '').not.toContain('sticky')
    // The header sits inside the section that holds its rows.
    const group = header.closest('section')
    expect(group).not.toBeNull()
    expect(group?.querySelectorAll('label').length).toBeGreaterThan(0)
  })
})

describe('SelectionShell picked items', () => {
  it('keeps every picked item outside the scrolling list, each removable by name', () => {
    render(<Harness initial={[0, 2]} />)
    const list = screen.getByTestId('selection-shell-list')
    const tray = screen.getByTestId('selection-shell-tray')
    expect(list.contains(tray)).toBe(false)
    fireEvent.scroll(list, { target: { scrollTop: 500 } })
    expect(within(tray).getByText('Luce salone')).toBeTruthy()
    expect(within(tray).getByText('Luce studio')).toBeTruthy()
    fireEvent.click(within(tray).getByRole('button', { name: 'Remove Luce salone' }))
    expect(within(tray).queryByText('Luce salone')).toBeNull()
    expect(within(tray).getByText('Luce studio')).toBeTruthy()
  })

  it('Clear empties the tray', () => {
    render(<Harness initial={[0, 1]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText('Nothing picked yet.')).toBeTruthy()
  })
})

describe('SelectionShell container breakpoints', () => {
  it('maps widths to layouts', () => {
    expect(layoutForWidth(1000, false)).toBe('wide')
    expect(layoutForWidth(719, false)).toBe('narrow')
    expect(layoutForWidth(400, true)).toBe('phone')
    expect(layoutForWidth(900, true)).toBe('wide')
  })

  it('wide container: a tray column on the right', () => {
    render(<Harness initial={[0]} />)
    resizeTo(1000)
    expect(screen.getByTestId('selection-shell').getAttribute('data-layout')).toBe('wide')
    expect(screen.getByTestId('selection-shell-tray')).toBeTruthy()
    expect(screen.queryByTestId('selection-shell-strip')).toBeNull()
  })

  it('narrow container: a pill strip above the list, every pick shown, removable, with no collapse control', () => {
    render(<Harness initial={[0, 1]} />)
    resizeTo(500)
    expect(screen.getByTestId('selection-shell').getAttribute('data-layout')).toBe('narrow')
    const strip = screen.getByTestId('selection-shell-strip')
    expect(screen.queryByTestId('selection-shell-tray')).toBeNull()
    expect(within(strip).getByText('Selected · 2')).toBeTruthy()
    expect(within(strip).queryByRole('button', { name: /Show all|Collapse/ })).toBeNull()
    expect(within(strip).queryByRole('button', { expanded: false })).toBeNull()
    expect(within(strip).getByRole('button', { name: 'Remove Luce salone' })).toBeTruthy()
    fireEvent.click(within(strip).getByRole('button', { name: 'Remove Luce cucina' }))
    expect(within(strip).getByText('Selected · 1')).toBeTruthy()
  })

  it('narrow, nothing picked: the hint follows the title on its line and wraps, with no empty list under it', () => {
    render(<Harness initial={[]} />)
    resizeTo(500)
    const strip = screen.getByTestId('selection-shell-strip')
    expect(within(strip).queryByRole('list')).toBeNull()
    const hint = within(strip).getByText('Nothing picked yet.')
    expect(hint.parentElement).toBe(within(strip).getByRole('heading').parentElement)
    expect(hint.className).not.toContain('truncate')
    expect(hint.parentElement?.className).toContain('flex-wrap')
  })

  it('remove buttons are touch targets when compact, dense from sm', () => {
    render(<Harness initial={[0]} />)
    resizeTo(500)
    const remove = screen.getByRole('button', { name: 'Remove Luce salone' })
    // the pill is 44 px high below `sm` and its remove button fills it, 44 px wide
    expect(remove.className).toContain('h-full w-11')
    expect(remove.className).toContain('sm:w-7')
    expect(remove.closest('li')?.className).toContain('h-11')
    expect(remove.closest('li')?.className).toContain('sm:h-7')
    // 96 px = two 44 px rows or three 28 px rows with 4 px gaps: the strip ends on a whole row
    expect(remove.closest('ul')?.className).toContain('max-h-24')
  })

  it('phone: bottom bar toggles a Selected view and brings Confirm', () => {
    coarse = true
    render(<Harness initial={[3]} />)
    resizeTo(390)
    expect(screen.getByTestId('selection-shell').getAttribute('data-layout')).toBe('phone')
    const bar = screen.getByTestId('selection-shell-bar')
    expect(screen.queryByTestId('selection-shell-tray')).toBeNull()
    expect(within(bar).getByRole('button', { name: 'Confirm' })).toBeTruthy()
    fireEvent.click(within(bar).getByRole('button', { name: 'Selected · 1' }))
    const tray = screen.getByTestId('selection-shell-tray')
    expect(within(tray).getByText('Luce veranda')).toBeTruthy()
    fireEvent.click(within(tray).getByRole('button', { name: 'Remove Luce veranda' }))
    expect(
      within(screen.getByTestId('selection-shell-bar')).getByRole('button', {
        name: 'Selected · 0',
      }),
    ).toBeTruthy()
  })

  it('phone: the Selected button shows its active state while the view is open', () => {
    coarse = true
    render(<Harness initial={[3]} />)
    resizeTo(390)
    const bar = screen.getByTestId('selection-shell-bar')
    const toggle = within(bar).getByRole('button', { name: 'Selected · 1' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    const idleClass = toggle.className
    fireEvent.click(toggle)
    const active = within(screen.getByTestId('selection-shell-bar')).getByRole('button', {
      name: 'Selected · 1',
    })
    expect(active.getAttribute('aria-pressed')).toBe('true')
    // A pressed state is drawn, not only announced: it takes the primary fill.
    expect(active.className).not.toBe(idleClass)
    expect(active.className).toContain('bg-primary-fill')
  })

  it('an explicit layout skips the measurement', () => {
    const onRemove = vi.fn()
    render(
      <SelectionShell
        layout="narrow"
        search={<input aria-label="Search" />}
        selected={[{ id: 1, label: 'A' }]}
        onRemove={onRemove}
      >
        <div />
      </SelectionShell>,
    )
    expect(screen.getByTestId('selection-shell').getAttribute('data-layout')).toBe('narrow')
  })
})

describe('SelectionShell per-item control', () => {
  const picked = [{ id: 1, label: 'Luce salone', trailing: <select aria-label="Field" /> }]
  it('draws the control in the wide tray row', () => {
    render(
      <SelectionShell layout="wide" search={<input />} selected={picked} onRemove={() => {}}>
        <div />
      </SelectionShell>,
    )
    expect(within(screen.getByTestId('selection-shell-tray')).getByLabelText('Field')).toBeTruthy()
  })

  it('narrow: pills have no room for it, so the strip draws full rows that carry it', () => {
    render(
      <SelectionShell layout="narrow" search={<input />} selected={picked} onRemove={() => {}}>
        <div />
      </SelectionShell>,
    )
    const strip = screen.getByTestId('selection-shell-strip')
    expect(within(strip).getByLabelText('Field')).toBeTruthy()
  })
})

describe('ColumnsShell', () => {
  const columns = [
    { id: 'a', title: 'Device', content: <p>one</p> },
    { id: 'b', title: 'Value', content: <p>two</p> },
  ]

  it('wide: numbered columns, each scrolling on its own', () => {
    render(<ColumnsShell columns={columns} />)
    resizeTo(1000)
    expect(screen.getByText('1 · Device')).toBeTruthy()
    expect(screen.getByText('2 · Value')).toBeTruthy()
    expect(screen.getByTestId('columns-shell-a').className).toContain('overflow-y-auto')
    expect(screen.getByTestId('columns-shell-b').className).toContain('overflow-y-auto')
  })

  it('narrow: opens on the step it is given', () => {
    render(<ColumnsShell columns={columns} initialStep={1} layout="narrow" />)
    expect(screen.getByText('two')).toBeTruthy()
    expect(screen.queryByText('one')).toBeNull()
  })

  it('narrow: Next is not drawn on the last step', () => {
    render(<ColumnsShell columns={columns} layout="narrow" />)
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })

  it('a summary stays above the columns in both layouts', () => {
    render(<ColumnsShell columns={columns} summary={<p>picked thing</p>} />)
    resizeTo(1000)
    expect(screen.getByText('picked thing')).toBeTruthy()
    resizeTo(400)
    expect(screen.getByText('picked thing')).toBeTruthy()
  })

  it('a column that scrolls itself is not wrapped in a scrolling box', () => {
    render(
      <ColumnsShell
        layout="wide"
        columns={[
          { id: 'a', title: 'Device', content: <p>one</p>, scroll: 'self' },
          { id: 'b', title: 'Value', content: <p>two</p> },
        ]}
      />,
    )
    expect(screen.getByTestId('columns-shell-a').className).not.toContain('overflow-y-auto')
    expect(screen.getByTestId('columns-shell-b').className).toContain('overflow-y-auto')
  })

  it('narrow: steps with Back', () => {
    render(<ColumnsShell columns={columns} />)
    resizeTo(400)
    expect(screen.getByText('one')).toBeTruthy()
    expect(screen.queryByText('two')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('two')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('one')).toBeTruthy()
  })
})

it('Enter in the search or on a row does not send the form it stands in', () => {
  render(
    <SelectionShell search={<input aria-label="Find" />} selected={[]} onRemove={() => {}}>
      <SelectionShellRow label="Luce salone" checked={false} onToggle={() => {}} />
    </SelectionShell>,
  )
  const enter = { key: 'Enter' }
  expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), enter)).toBe(false)
  expect(fireEvent.keyDown(screen.getByRole('checkbox'), enter)).toBe(false)
  expect(fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), { key: 'a' })).toBe(true)
})
