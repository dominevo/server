import { describe, expect, it } from 'vitest'
import { newMarks } from '../edit-marks.js'

describe('marks a phone may have put in by itself', () => {
  it('finds curly quotes and dashes that were not in the file, and the line', () => {
    expect(newMarks('a: "x"\nb: 1', 'a: "x"\nb: \u201cy\u201d')).toEqual({
      marks: ['\u201c', '\u201d'],
      line: 2,
    })
    expect(newMarks('run', 'run \u2014all')).toEqual({ marks: ['\u2014'], line: 1 })
    expect(newMarks('', 'it\u2019s')).toMatchObject({ marks: ['\u2019'] })
  })
  it('says nothing of the ones the file had, moved or not', () => {
    expect(newMarks('\u201ca\u201d\nb', 'b\n\u201ca\u201d')).toBeNull()
    expect(newMarks('\u201ca\u201d', 'a')).toBeNull()
    expect(newMarks("it's", 'it"s -- ok')).toBeNull()
  })
  it('one more than the file had is new', () => {
    expect(newMarks('\u2019\nx', '\u2019\nx\u2019')).toEqual({ marks: ['\u2019'], line: 2 })
  })
})
