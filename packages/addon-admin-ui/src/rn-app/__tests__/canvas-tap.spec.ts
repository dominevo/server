import { describe, expect, it } from 'vitest'
import { isCanvasTap, pressPointOf } from '../edit/canvas-tap'

describe('a press on the page under the tiles', () => {
  it('is a tap where it ends where it began, or a hair beside it', () => {
    expect(isCanvasTap({ x: 100, y: 100 }, { x: 100, y: 100 })).toBe(true)
    expect(isCanvasTap({ x: 100, y: 100 }, { x: 104, y: 103 })).toBe(true)
  })

  it('is no tap after it travelled: a corner stretched and let go', () => {
    expect(isCanvasTap({ x: 100, y: 100 }, { x: 100, y: 120 })).toBe(false)
    expect(isCanvasTap({ x: 100, y: 100 }, { x: 70, y: 70 })).toBe(false)
  })

  it('is a tap where nobody told where it began', () => {
    expect(isCanvasTap(null, { x: 5, y: 5 })).toBe(true)
    expect(isCanvasTap({ x: 5, y: 5 }, null)).toBe(true)
    expect(pressPointOf({ pageX: 3 })).toBeNull()
    expect(pressPointOf({ pageX: 3, pageY: 4 })).toEqual({ x: 3, y: 4 })
  })
})
