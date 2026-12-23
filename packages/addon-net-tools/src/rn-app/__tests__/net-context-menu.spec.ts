import { describe, expect, it } from 'vitest'
import { rowKeyAt, type MenuNode } from '../net-context-menu.js'

/** A tiny tree: each node knows its parent and the marked descendants under it. */
function node(parent: MenuNode | null, marks: readonly string[]): MenuNode {
  return {
    parentElement: parent,
    querySelectorAll: () => marks.map((id) => ({ getAttribute: () => id })),
  }
}

describe('the row a right click landed on', () => {
  const list = node(null, ['net-file:a', 'net-file:b'])
  const rowA = node(list, ['net-file:a'])
  const cell = node(rowA, [])
  const text = node(cell, [])

  it('is the nearest ancestor holding exactly one row marker, from any cell of the row', () => {
    expect(rowKeyAt(text, 'net-file:')).toBe('a')
    expect(rowKeyAt(rowA, 'net-file:')).toBe('a')
  })
  it('is nothing when the click was between rows or outside the list', () => {
    expect(rowKeyAt(list, 'net-file:')).toBeNull()
    expect(rowKeyAt(node(null, []), 'net-file:')).toBeNull()
    expect(rowKeyAt(null, 'net-file:')).toBeNull()
  })
  it('keeps a key that itself contains the prefix separator', () => {
    const row = node(list, ['net-file:dir/a:b.txt'])
    expect(rowKeyAt(node(row, []), 'net-file:')).toBe('dir/a:b.txt')
  })
})
