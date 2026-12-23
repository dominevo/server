import { describe, expect, it } from 'vitest'
import { besideAfterSelect, besideOf, nextBeside } from '../net-split.js'

const tab = (ids: readonly string[], active: string | null) => ({
  shells: ids.map((id) => ({ id })),
  activeShell: active,
})

describe('the shell beside the active one', () => {
  it('is the kept one while it is still open and not the active shell', () => {
    expect(besideOf(tab(['a', 'b', 'c'], 'a'), 'c')).toBe('c')
  })
  it('is nothing once that shell was closed', () => {
    expect(besideOf(tab(['a', 'b'], 'a'), 'c')).toBeNull()
  })
  it('is nothing when it became the active shell: one shell is never drawn twice', () => {
    expect(besideOf(tab(['a', 'b'], 'b'), 'b')).toBeNull()
  })
})

describe('turning side by side on', () => {
  it('takes the shell after the active one, wrapping round', () => {
    expect(nextBeside(tab(['a', 'b', 'c'], 'b'))).toBe('c')
    expect(nextBeside(tab(['a', 'b', 'c'], 'c'))).toBe('a')
  })
  it('has nothing to take with one shell: the app opens a second one', () => {
    expect(nextBeside(tab(['a'], 'a'))).toBeNull()
  })
})

describe('picking a shell while two are on screen', () => {
  it('swaps the two when the one beside is picked', () => {
    expect(besideAfterSelect(tab(['a', 'b', 'c'], 'a'), 'b', 'b')).toBe('a')
  })
  it('keeps the one beside when a third shell becomes the active one', () => {
    expect(besideAfterSelect(tab(['a', 'b', 'c'], 'a'), 'b', 'c')).toBe('b')
  })
  it('stays off when it was off', () => {
    expect(besideAfterSelect(tab(['a', 'b'], 'a'), null, 'b')).toBeNull()
  })
})
