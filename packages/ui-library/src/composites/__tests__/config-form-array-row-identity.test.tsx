// @vitest-environment jsdom
/**
 * A row of an `editable-array` keeps its identity while its id field is typed in
 * (planning#1530): the extra headers of an AI provider are identified by their NAME, which is
 * the first input of the row. Keyed by that name, the row was mounted afresh at every keystroke
 * and the input lost the focus after one letter.
 *
 * The identity is kept beside the rows: nothing is added to what the form holds or saves.
 */
import type { ConfigField } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { FormField } from '../config-form-field'
import { NO_ROW_KEYS, rowKeysFor } from '../editable-array-row-keys'

const HEADERS: ConfigField = {
  type: 'editable-array',
  key: 'extraHeaders',
  label: 'Extra request headers',
  itemIdKey: 'name',
  reorderable: true,
  itemFields: [
    { type: 'text', key: 'name', label: 'Header' },
    { type: 'password', key: 'value', label: 'Value' },
  ],
}

let latest: unknown

/** The form as a page holds it: what the field sends comes back as its value. */
function Host({ initial }: { readonly initial: readonly unknown[] }): ReactElement {
  const [values, setValues] = useState<Record<string, unknown>>({ extraHeaders: initial })
  latest = values['extraHeaders']
  return (
    <FormField
      field={HEADERS}
      values={values}
      onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
    />
  )
}

// The text input of a row carries no accessible name of its own: it is found by its type.
const inputs = (type: string): HTMLInputElement[] => [
  ...document.querySelectorAll<HTMLInputElement>(`input[type="${type}"]`),
]
const names = (): HTMLInputElement[] => inputs('text')
const values = (): HTMLInputElement[] => inputs('password')

function at<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`no item ${String(index)}`)
  return item
}

describe('editable-array: a row is the same row while its id field is typed', () => {
  it('typing a name letter by letter stays in the same focused input', () => {
    render(<Host initial={[{ name: '' }]} />)
    const input = at(names(), 0)
    input.focus()
    for (const typed of ['X', 'X-', 'X-G', 'X-Ga', 'X-Gate']) {
      fireEvent.change(at(names(), 0), { target: { value: typed } })
      expect(at(names(), 0)).toBe(input)
      expect(document.activeElement).toBe(input)
    }
    expect(input.value).toBe('X-Gate')
    expect(latest).toEqual([{ name: 'X-Gate' }])
  })

  it('renaming a row to the name another row has does not merge or swap them', () => {
    render(<Host initial={[{ name: 'A' }, { name: 'B' }]} />)
    const [first, second] = [at(names(), 0), at(names(), 1)]
    fireEvent.change(first, { target: { value: 'B' } })
    expect(names()).toEqual([first, second])
    expect(latest).toEqual([{ name: 'B' }, { name: 'B' }])
  })

  it('what was typed in a row follows it when it moves, and stays behind when another is removed', () => {
    render(<Host initial={[{ name: 'A' }, { name: 'B' }, { name: 'C' }]} />)
    fireEvent.change(at(values(), 1), { target: { value: 'typed-in-b' } })
    const valueOfB = at(values(), 1)
    fireEvent.click(at(screen.getAllByRole('button', { name: 'Move up' }), 0))
    expect(names().map((i) => i.value)).toEqual(['B', 'A', 'C'])
    expect(at(values(), 0)).toBe(valueOfB)
    fireEvent.click(at(screen.getAllByRole('button', { name: /Remove/ }), 1))
    expect(names().map((i) => i.value)).toEqual(['B', 'C'])
    expect(at(values(), 0)).toBe(valueOfB)
    expect(values().map((i) => i.value)).toEqual(['typed-in-b', ''])
  })

  it('adds nothing to the rows', () => {
    render(<Host initial={[{ name: 'A' }]} />)
    fireEvent.change(at(names(), 0), { target: { value: 'AB' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(latest).toEqual([{ name: 'AB' }, {}])
  })
})

describe('rowKeysFor', () => {
  const keysOf = (rows: readonly Record<string, unknown>[], previous = NO_ROW_KEYS) =>
    rowKeysFor(previous, rows, 'name')

  it('a host that hands back COPIES of its rows keeps each key: by id, then by position', () => {
    const start = keysOf([{ name: 'A' }, { name: 'B' }])
    const moved = keysOf([{ name: 'B' }, { name: 'A' }], start)
    expect(moved.keys).toEqual([start.keys[1], start.keys[0]])
    const renamed = keysOf([{ name: 'B' }, { name: 'Z' }], moved)
    expect(renamed.keys).toEqual(moved.keys)
  })

  it('never hands one key to two rows, and never reuses the key of a removed row', () => {
    const start = keysOf([{ name: 'A' }, { name: 'A' }])
    expect(new Set(start.keys).size).toBe(2)
    const [kept] = start.rows
    if (kept === undefined) throw new Error('no row')
    const one = rowKeysFor(start, [kept], 'name')
    const grown = rowKeysFor(one, [kept, { name: 'N' }], 'name')
    expect(grown.keys[0]).toBe(start.keys[0])
    expect(start.keys).not.toContain(grown.keys[1])
  })
})
