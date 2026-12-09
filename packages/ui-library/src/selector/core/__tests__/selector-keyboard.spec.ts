import { describe, expect, it } from 'vitest'
import {
  TYPE_AHEAD_RESET_MS,
  findByPrefix,
  firstEnabled,
  lastEnabled,
  nextEnabled,
  type SelectorKeyboardEntry,
} from '../selector-keyboard'
import {
  nextEnabled as legacyNext,
  findByPrefix as legacyFind,
} from '../../../primitives/select-model'

const rows: readonly SelectorKeyboardEntry[] = [
  { label: 'Alpha', disabled: true },
  { label: 'Bravo' },
  { label: 'Beta' },
  { label: 'Charlie', disabled: true },
  { label: 'Delta' },
]

describe('selector keyboard', () => {
  it('skips disabled rows and wraps in both directions', () => {
    expect(nextEnabled(rows, 1, 1)).toBe(2)
    expect(nextEnabled(rows, 2, 1)).toBe(4)
    expect(nextEnabled(rows, 4, 1)).toBe(1)
    expect(nextEnabled(rows, 1, -1)).toBe(4)
  })

  it('answers -1 when nothing is enabled or the list is empty', () => {
    expect(nextEnabled([{ label: 'x', disabled: true }], 0, 1)).toBe(-1)
    expect(nextEnabled([], 0, 1)).toBe(-1)
  })

  it('Home and End land on the first and last enabled row', () => {
    expect(firstEnabled(rows)).toBe(1)
    expect(lastEnabled(rows)).toBe(4)
    expect(firstEnabled([])).toBe(-1)
    expect(lastEnabled([{ label: 'x', disabled: true }])).toBe(-1)
  })

  it('type-ahead finds the next enabled label with the prefix, wrapping', () => {
    expect(findByPrefix(rows, 'b', 0)).toBe(1)
    expect(findByPrefix(rows, 'b', 2)).toBe(2)
    expect(findByPrefix(rows, 'a', 0)).toBe(-1)
    expect(findByPrefix(rows, 'd', 3)).toBe(4)
  })

  it('a repeated letter cycles through the matches', () => {
    expect(findByPrefix(rows, 'bb', 1)).toBe(2)
    expect(findByPrefix(rows, 'bb', 2)).toBe(1)
  })

  it('keeps the 700 ms type-ahead window', () => {
    expect(TYPE_AHEAD_RESET_MS).toBe(700)
  })

  it('primitives/select-model re-exports the same functions', () => {
    expect(legacyNext).toBe(nextEnabled)
    expect(legacyFind).toBe(findByPrefix)
  })
})
