/** A number in a sentence: the exact stored value, the locale's decimal separator, the unit. */
import { describe, expect, it } from 'vitest'
import { numberWithUnit } from '../command-phrase'

const NBSP = ' '

describe('numberWithUnit', () => {
  it('shows more than three fraction digits', () => {
    expect(numberWithUnit(0.12345, 'kg', 'en')).toBe(`0.12345${NBSP}kg`)
    expect(numberWithUnit(0.12345, 'kg', 'it')).toBe(`0,12345${NBSP}kg`)
  })
  it('does not group thousands', () => {
    expect(numberWithUnit(1234.56789, 'g', 'en')).toBe(`1234.56789${NBSP}g`)
    expect(numberWithUnit(1234.56789, 'g', 'it')).toBe(`1234,56789${NBSP}g`)
  })
  it('keeps the sign', () => {
    expect(numberWithUnit(-5.5, '°C', 'en')).toBe(`-5.5${NBSP}°C`)
    expect(numberWithUnit(-5.5, '°C', 'it')).toBe(`-5,5${NBSP}°C`)
  })
  it('writes percent tight in English and spaced in Italian', () => {
    expect(numberWithUnit(60, '%', 'en')).toBe('60%')
    expect(numberWithUnit(60, '%', 'it')).toBe(`60${NBSP}%`)
  })
  it('shows a bare number without a unit', () => {
    expect(numberWithUnit(3, undefined, 'en')).toBe('3')
  })
})
