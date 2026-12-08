// @vitest-environment jsdom
/**
 * <OneItemPicker> (D1138): choosing a row replaces the pick, the pick stays in
 * the tray with a working remove (also one the list does not offer), and the
 * list states say what happened.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AddManyItem } from '../../add-many-dialog/add-many-model'
import { OneItemPicker } from '../OneItemPicker'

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

const ITEMS: readonly AddManyItem<number>[] = [
  { id: 1, name: 'Porch', group: 'Outside' },
  { id: 2, name: 'Garage', group: 'Outside' },
]

function Harness({
  initial = null,
  listState = 'answered',
  items = ITEMS,
}: {
  readonly initial?: number | null
  readonly listState?: 'answered' | 'pending' | 'failed'
  readonly items?: readonly AddManyItem<number>[]
}) {
  const [value, setValue] = useState<number | null>(initial)
  return (
    <>
      <OneItemPicker items={items} listState={listState} value={value} onChange={setValue} />
      <output data-testid="value">{String(value)}</output>
    </>
  )
}

describe('OneItemPicker', () => {
  it('picking a row replaces the pick and the tray names it', () => {
    render(<Harness initial={1} />)
    fireEvent.click(screen.getByRole('radio', { name: /Garage/ }))
    expect(screen.getByTestId('value').textContent).toBe('2')
    expect(screen.getByRole('button', { name: 'Remove Garage' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove Porch' })).toBeNull()
  })

  it('shows the preselected pick and removes it from the tray', () => {
    render(<Harness initial={1} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Porch' }))
    expect(screen.getByTestId('value').textContent).toBe('null')
  })

  it('keeps a pick the list does not offer removable once the list answered', () => {
    render(<Harness initial={99} />)
    fireEvent.click(screen.getByRole('button', { name: /^Remove / }))
    expect(screen.getByTestId('value').textContent).toBe('null')
  })

  it('says the list failed instead of claiming it is empty', () => {
    render(<Harness listState="failed" items={[]} />)
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('says nothing is available on an answered empty list', () => {
    render(<Harness items={[]} />)
    expect(screen.getByText('No devices available.')).toBeTruthy()
  })
})
