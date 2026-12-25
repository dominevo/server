import { describe, expect, it } from 'vitest'
import { pillScroll } from '../media-pill-scroll.js'

describe('bringing a pill into view', () => {
  it('leaves a row alone that shows the whole pill', () => {
    expect(pillScroll({ x: 0, width: 60 }, 0, 300)).toBeNull()
    expect(pillScroll({ x: 240, width: 60 }, 0, 300)).toBeNull()
  })

  it('moves only as far as the cut side asks, and never before the start', () => {
    expect(pillScroll({ x: 290, width: 60 }, 0, 300)).toBe(58)
    expect(pillScroll({ x: 100, width: 60 }, 120, 300)).toBe(92)
    expect(pillScroll({ x: 0, width: 60 }, 40, 300)).toBe(0)
  })
})
