import { describe, expect, it } from 'vitest'
import { fieldSpan, formGridClass, formSpanClass, formTracks, type FormColumns } from '../form-grid'

const WIDTHS = [320, 479, 480, 700, 879, 880, 1000, 1139, 1140, 1319, 1320, 1900]
const COLUMNS: readonly FormColumns[] = [undefined, 1, 2, 3, 4]

/** Evaluate a class string's `grid-cols-N` / `@[Wpx]:grid-cols-N` at a width. */
function tracksFromClass(cls: string, width: number): number {
  let tracks = 1
  let best = -1
  for (const token of cls.split(/\s+/)) {
    const m = /^(?:@\[(\d+)px\]:)?grid-cols-(\d)$/.exec(token)
    if (!m) continue
    const min = m[1] === undefined ? 0 : Number(m[1])
    if (width >= min && min > best) {
      best = min
      tracks = Number(m[2])
    }
  }
  return tracks
}

function spanFromClass(cls: string, width: number): number {
  let span = 1
  let best = -1
  for (const token of cls.split(/\s+/)) {
    const m = /^(?:@\[(\d+)px\]:)?col-span-(\d)$/.exec(token)
    if (!m) continue
    const min = m[1] === undefined ? 0 : Number(m[1])
    if (width >= min && min > best) {
      best = min
      span = Number(m[2])
    }
  }
  return span
}

describe('formGridClass', () => {
  it('agrees with formTracks at every container width', () => {
    for (const columns of COLUMNS) {
      for (const width of WIDTHS) {
        expect(tracksFromClass(formGridClass(columns), width), `${columns} @ ${width}`).toBe(
          formTracks(columns, width),
        )
      }
    }
  })

  it('unset gives 1, 2, 3, 4 tracks at 480, 880 and 1320', () => {
    expect([320, 480, 880, 1320].map((w) => formTracks(undefined, w))).toEqual([1, 2, 3, 4])
  })

  it('never exceeds the declared maximum', () => {
    for (const width of WIDTHS) {
      expect(formTracks(1, width)).toBe(1)
      expect(formTracks(2, width)).toBeLessThanOrEqual(2)
      expect(formTracks(3, width)).toBeLessThanOrEqual(3)
    }
  })

  it('caps a one-column grid and only that', () => {
    expect(formGridClass(1)).toContain('max-w-3xl')
    expect(formGridClass(undefined)).not.toContain('max-w-3xl')
  })
})

describe('formSpanClass', () => {
  it('never spans more tracks than the grid has', () => {
    for (const columns of COLUMNS) {
      for (const span of [1, 2, 3]) {
        for (const width of WIDTHS) {
          expect(
            spanFromClass(formSpanClass(span, columns), width),
            `${columns}/${span} @ ${width}`,
          ).toBeLessThanOrEqual(formTracks(columns, width))
        }
      }
    }
  })

  it('stays a single track below the first tier (no implicit column)', () => {
    expect(spanFromClass(formSpanClass(3, undefined), 400)).toBe(1)
  })

  it('span 4 is the whole row', () => {
    expect(formSpanClass(4, undefined)).toBe('col-span-full')
  })
})

describe('fieldSpan', () => {
  it.each([
    'textarea',
    'tags',
    'multiselect',
    'time-window',
    'widget',
    'group',
  ])('%s takes the full row by default', (type) => {
    expect(fieldSpan({ type })).toBe(4)
  })

  it('keeps ordinary kinds on one track', () => {
    expect(fieldSpan({ type: 'text' })).toBeUndefined()
    expect(fieldSpan({ type: 'select' })).toBeUndefined()
  })

  it('lets an explicit span win', () => {
    expect(fieldSpan({ type: 'textarea', span: 1 })).toBe(1)
  })
})
