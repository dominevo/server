// @vitest-environment jsdom
/**
 * <ScopeList> (D1138): the scope list without the choices row — a field that
 * just says "which ones" (cameras, nodes, packages). Pinned: it draws no
 * choices row, the picked items stay in view with a working remove (also an id
 * the list does not offer, D49), an empty pick that means "every item" warns on
 * widening, and a failed camera list says "devices".
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AddManyItem } from '../../add-many-dialog/add-many-model'
import { ScopeList } from '../ScopeSelector'

beforeEach(() => {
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

const ITEMS: readonly AddManyItem<string>[] = [
  { id: 'hub', name: 'Hub', group: 'Hub' },
  { id: 'a', name: 'Garage agent', group: 'Agents' },
]

function Harness({
  initial,
  listState = 'answered',
  noun = 'node',
}: {
  readonly initial: readonly string[]
  readonly listState?: 'answered' | 'failed'
  readonly noun?: 'node' | 'camera'
}) {
  const [value, setValue] = useState<readonly string[]>(initial)
  return (
    <ScopeList<string>
      items={ITEMS}
      listState={listState}
      noun={noun}
      value={value}
      onChange={(next) => setValue(next)}
      emptyMeansAll
      testId="list"
    />
  )
}

describe('ScopeList', () => {
  it('has no choices row and removes a picked item, an unknown one included', () => {
    render(<Harness initial={['hub', 'gone']} />)
    expect(screen.queryByRole('radiogroup')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /remove.*gone/i })[0]!)
    expect(screen.queryByText(/gone/)).toBeNull()
  })

  it('warns once an emptied selection means every item', () => {
    render(<Harness initial={['hub']} />)
    expect(screen.queryByTestId('devices-widen-warning')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /remove.*hub/i })[0]!)
    expect(screen.getByTestId('devices-widen-warning')).toBeTruthy()
  })

  it('a failed camera list says devices', () => {
    render(<Harness initial={[]} listState="failed" noun="camera" />)
    expect(screen.getByRole('alert').textContent).toMatch(/did not return its devices/)
  })
})
