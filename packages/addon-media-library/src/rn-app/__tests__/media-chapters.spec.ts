import { describe, expect, it } from 'vitest'
import { chapterIndexAt, chapterName, chapterTicks, type PlayerChapter } from '../media-chapters.js'

const chapters: readonly PlayerChapter[] = [
  { startSec: 0, endSec: 60, title: 'Intro' },
  { startSec: 60, endSec: 300, title: null },
  { startSec: 300, endSec: 600, title: '  ' },
]

describe('chapterTicks', () => {
  it('skips the start and the end, giving fractions of the duration', () => {
    expect(chapterTicks(chapters, 600_000)).toEqual([0.1, 0.5])
  })
  it('is empty without a duration or chapters', () => {
    expect(chapterTicks(chapters, 0)).toEqual([])
    expect(chapterTicks([], 600_000)).toEqual([])
  })
  it('drops duplicates and sorts', () => {
    const odd: PlayerChapter[] = [
      { startSec: 300, endSec: 400, title: null },
      { startSec: 60, endSec: 300, title: null },
      { startSec: 60, endSec: 300, title: null },
    ]
    expect(chapterTicks(odd, 600_000)).toEqual([0.1, 0.5])
  })
})

describe('chapterIndexAt', () => {
  it('is the last chapter that has started', () => {
    expect(chapterIndexAt(chapters, 0)).toBe(0)
    expect(chapterIndexAt(chapters, 59_999)).toBe(0)
    expect(chapterIndexAt(chapters, 60_000)).toBe(1)
    expect(chapterIndexAt(chapters, 599_000)).toBe(2)
  })
  it('is -1 before the first chapter and past the last one', () => {
    expect(chapterIndexAt([{ startSec: 10, endSec: 20, title: null }], 5_000)).toBe(-1)
    expect(chapterIndexAt(chapters, 600_000)).toBe(-1)
  })
})

describe('chapterName', () => {
  const fallback = (n: number): string => `Chapter ${n}`
  it('uses the title, else the numbered fallback', () => {
    expect(chapterName(chapters, 0, fallback)).toBe('Intro')
    expect(chapterName(chapters, 1, fallback)).toBe('Chapter 2')
    expect(chapterName(chapters, 2, fallback)).toBe('Chapter 3')
    expect(chapterName(chapters, 9, fallback)).toBeNull()
  })
})
