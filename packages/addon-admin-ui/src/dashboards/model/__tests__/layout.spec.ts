import type { GridItem } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { type GridRect, moveItem, overlaps, pack, placeNew, reflow, resizeItem } from '../layout'

const at = (id: string, x: number, y: number, w: number, h: number): GridItem => ({
  id,
  x,
  y,
  w,
  h,
})

function rectOf(items: readonly GridItem[], id: string): GridRect {
  const found = items.find((item) => item.id === id)
  if (!found) throw new Error(`no item ${id}`)
  return { x: found.x, y: found.y, w: found.w, h: found.h }
}

function expectSound(items: readonly GridItem[], columns: number): void {
  for (const [index, item] of items.entries()) {
    expect(item.x).toBeGreaterThanOrEqual(0)
    expect(item.y).toBeGreaterThanOrEqual(0)
    expect(item.w).toBeGreaterThanOrEqual(1)
    expect(item.h).toBeGreaterThanOrEqual(1)
    expect(item.x + item.w).toBeLessThanOrEqual(columns)
    for (const other of items.slice(index + 1)) expect(overlaps(item, other)).toBe(false)
  }
}

describe('moveItem', () => {
  const items = [at('a', 0, 0, 2, 2), at('b', 2, 0, 2, 1), at('c', 2, 1, 2, 1)]

  it('pushes down what it lands on, then packs upwards', () => {
    const moved = moveItem(items, 'c', { x: 0, y: 0 }, 4)
    expect(moved).toEqual([at('a', 0, 1, 2, 2), at('b', 2, 0, 2, 1), at('c', 0, 0, 2, 1)])
  })

  it('wins its place even when it lands on the lower part of an item', () => {
    const moved = moveItem(items, 'c', { x: 0, y: 1 }, 4)
    expect(rectOf(moved, 'c')).toEqual({ x: 0, y: 0, w: 2, h: 1 })
    expect(rectOf(moved, 'a')).toEqual({ x: 0, y: 1, w: 2, h: 2 })
  })

  it('packs upwards from an empty place far below, and stops at the edges', () => {
    expect(rectOf(moveItem(items, 'b', { x: 0, y: 9 }, 4), 'b')).toEqual({ x: 0, y: 2, w: 2, h: 1 })
    expect(rectOf(moveItem(items, 'b', { x: 9, y: -3 }, 4), 'b')).toEqual({
      x: 2,
      y: 0,
      w: 2,
      h: 1,
    })
  })

  it('keeps the order of the items and leaves the given ones alone', () => {
    const before = structuredClone(items)
    const moved = moveItem(items, 'c', { x: 0, y: 0 }, 4)
    expect(moved.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(items).toEqual(before)
  })
})

describe('resizeItem', () => {
  const items = [at('top', 0, 0, 8, 2), at('it', 2, 2, 4, 3), at('low', 0, 5, 8, 1)]

  it.each([
    ['south-east', { x: 2, y: 2, w: 6, h: 4 }, { x: 2, y: 2 }],
    ['south-west', { x: 1, y: 2, w: 5, h: 4 }, { x: 6, y: 2 }],
    ['north-east', { x: 2, y: 1, w: 5, h: 4 }, { x: 2, y: 5 }],
    ['north-west', { x: 3, y: 3, w: 3, h: 2 }, { x: 6, y: 5 }],
  ])('from the %s corner keeps the opposite one still', (_corner, rect, still) => {
    const resized = resizeItem(items, 'it', rect, 8)
    const now = rectOf(resized, 'it')
    expect(now).toEqual(rect)
    expect([now.x, now.x + now.w]).toContain(still.x)
    expect([now.y, now.y + now.h]).toContain(still.y)
    expectSound(resized, 8)
  })

  it('stops at the edges and at one cell without moving the opposite corner', () => {
    const past = resizeItem(items, 'it', { x: -2, y: 2, w: 8, h: 3 }, 8)
    expect(rectOf(past, 'it')).toEqual({ x: 0, y: 2, w: 6, h: 3 })
    const wide = resizeItem(items, 'it', { x: 2, y: 2, w: 40, h: 0 }, 8)
    expect(rectOf(wide, 'it')).toEqual({ x: 2, y: 2, w: 6, h: 1 })
    const inverted = resizeItem(items, 'it', { x: 7, y: 6, w: -1, h: -1 }, 8)
    expect(rectOf(inverted, 'it')).toEqual({ x: 5, y: 4, w: 1, h: 1 })
  })
})

describe('placeNew', () => {
  it('takes the first free place that fits, else a new row', () => {
    const items = [at('a', 0, 0, 3, 1), at('b', 0, 1, 1, 1)]
    expect(placeNew(items, { w: 1, h: 1 }, 4)).toEqual({ x: 3, y: 0, w: 1, h: 1 })
    expect(placeNew(items, { w: 2, h: 1 }, 4)).toEqual({ x: 1, y: 1, w: 2, h: 1 })
    expect(placeNew(items, { w: 9, h: 1 }, 4)).toEqual({ x: 0, y: 2, w: 4, h: 1 })
    expect(placeNew([], { w: 2, h: 2 }, 4)).toEqual({ x: 0, y: 0, w: 2, h: 2 })
  })

  it('fills a gap in the middle before opening a new row', () => {
    const items = [at('a', 0, 0, 4, 2), at('b', 0, 2, 2, 1), at('c', 0, 3, 4, 1)]
    expect(placeNew(items, { w: 2, h: 1 }, 4)).toEqual({ x: 2, y: 2, w: 2, h: 1 })
  })

  it('answers at once under an absurdly tall item', () => {
    const tall = 2 ** 50
    expect(placeNew([at('a', 0, 0, 4, tall)], { w: 1, h: 1 }, 4).y).toBe(tall)
  })
})

describe('reflow', () => {
  it('keeps the reading order and clamps the width', () => {
    const items = [at('c', 0, 1, 2, 1), at('b', 6, 0, 6, 1), at('a', 0, 0, 2, 3)]
    const phone = reflow(items, 4)
    expect(phone).toEqual([at('a', 0, 0, 2, 3), at('b', 0, 3, 4, 1), at('c', 0, 4, 2, 1)])
  })
})

/** Deterministic, so a failure names a seed that fails again. */
function randomFrom(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return (state >>> 8) % below
  }
}

describe('500 random edits', () => {
  it.each([1, 2, 3])('never overlap and never leave the columns (seed %i)', (seed) => {
    const random = randomFrom(seed)
    const columns = 12
    const rect = (): GridRect => ({
      x: random(18) - 3,
      y: random(14) - 2,
      w: random(16) - 1,
      h: random(6) - 1,
    })
    let items: readonly GridItem[] = []
    for (let edit = 0; edit < 500; edit += 1) {
      const id = items[random(Math.max(1, items.length))]?.id ?? ''
      // Between 10 and 25 items, so every edit has neighbours to disturb.
      const kind = items.length < 10 ? 4 : random(items.length > 25 ? 4 : 5)
      if (kind === 0)
        items = pack(
          items.filter((item) => item.id !== id),
          columns,
        )
      else if (kind === 1) items = resizeItem(items, id, rect(), columns)
      else if (kind < 4) items = moveItem(items, id, rect(), columns)
      else items = [...items, { id: `w${edit}`, ...placeNew(items, rect(), columns) }]
      expectSound(items, columns)
    }
    expect(items.length).toBeGreaterThanOrEqual(9)
  })
})
