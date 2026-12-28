import { describe, expect, it } from 'vitest'
import type { GridSize } from '../layout'
import { nearestSize, nextSize, refitSize } from '../size-scale'

const sizes = (words: string): readonly GridSize[] =>
  words.split(' ').map((one) => ({ w: Number(one[0]), h: Number(one[2]) }))
const size = (word: string): GridSize => sizes(word)[0] ?? { w: 0, h: 0 }
const word = (one: GridSize | null): string | null => one && `${one.w}x${one.h}`

const LIGHT = sizes('1x1 2x1 4x1 2x2 2x3 4x2')
const SIMPLE = sizes('1x1 2x1 3x1 4x1')
const LOCK = sizes('1x1 2x1 2x2')
const ALARM = sizes('2x3 4x2 4x3')
const ROOM: GridSize = { w: 12, h: 40 }

describe('the size a widget takes when its style changes', () => {
  it.each([
    ['a size it may have', LIGHT, '4x2', 4, '4x2'],
    ['the same width before another one', SIMPLE, '4x2', 4, '4x1'],
    ['fewer rows', SIMPLE, '2x3', 4, '2x1'],
    ['fewer columns', LOCK, '4x1', 4, '2x1'],
    ['as far to both sides: the smaller', LIGHT, '3x1', 4, '2x1'],
    ['as far, with the same width', sizes('1x2 2x1'), '2x2', 4, '2x1'],
    ['no wider than its section', LIGHT, '4x2', 3, '2x2'],
    ['a section narrower than all: filled', ALARM, '4x2', 1, '1x3'],
  ] as const)('%s', (_name, from, now, columns, to) => {
    expect(word(refitSize(from, size(now), columns))).toBe(to)
  })

  it('stays as it is while no size is known', () => {
    expect(word(refitSize([], size('5x4'), 4))).toBe('5x4')
  })
})

describe('the size a drag asks for', () => {
  it('snaps both sides together', () => {
    expect(word(nearestSize(LIGHT, { w: 2.1, h: 2.6 }, ROOM))).toBe('2x3')
    expect(word(nearestSize(LIGHT, { w: 3.6, h: 2.6 }, ROOM))).toBe('4x2')
    expect(word(nearestSize(LIGHT, { w: 9, h: 9 }, ROOM))).toBe('4x2')
  })

  it('goes no further than the room there is', () => {
    expect(word(nearestSize(LIGHT, { w: 4, h: 1 }, { w: 3, h: 40 }))).toBe('2x1')
    expect(nearestSize(ALARM, { w: 1, h: 1 }, { w: 1, h: 40 })).toBeNull()
  })
})

describe('the next size to a side', () => {
  it.each([
    ['2x1', 'wider', '4x1'],
    ['2x3', 'wider', '4x2'],
    ['4x1', 'wider', null],
    ['2x3', 'narrower', '1x1'],
    ['4x2', 'narrower', '2x2'],
    ['2x1', 'taller', '2x2'],
    ['2x2', 'taller', '2x3'],
    ['4x2', 'taller', '2x3'],
    ['2x3', 'taller', null],
    ['2x3', 'shorter', '2x2'],
    ['1x1', 'shorter', null],
    // Out of scale: the next one there all the same.
    ['3x3', 'wider', '4x2'],
  ] as const)('%s, %s', (from, side, to) => {
    const step = {
      wider: { w: 1, h: 0 },
      narrower: { w: -1, h: 0 },
      taller: { w: 0, h: 1 },
      shorter: { w: 0, h: -1 },
    } as const
    expect(word(nextSize(LIGHT, size(from), step[side], ROOM))).toBe(to)
  })
})
