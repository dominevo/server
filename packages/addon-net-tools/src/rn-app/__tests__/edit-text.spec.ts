import { describe, expect, it } from 'vitest'
import { fromShown, toShown } from '../edit-text.js'

const roundTrip = (text: string): string => {
  const { shown, shape } = toShown(text)
  return fromShown(shape, shown)
}

describe('a text goes back exactly as it came', () => {
  it.each([
    ['', 'empty'],
    ['a\nb\n', 'unix'],
    ['a\r\nb\r\n', 'windows'],
    ['a\rb\r', 'old mac'],
    ['\ufeffa\r\nb', 'byte-order mark, no last line break'],
    ['a\r\nb\nc\r\n\r\nd\n', 'mixed'],
    ['\n\r\n\r', 'only breaks'],
  ])('%j (%s)', (text) => {
    expect(roundTrip(text)).toBe(text)
  })
  it('the person never sees the mark nor a carriage return', () => {
    expect(toShown('\ufeffa\r\nb\r').shown).toBe('a\nb\n')
  })
})

describe('an edited text keeps the endings of its lines', () => {
  it('a new line in a Windows file ends like the others', () => {
    const { shape } = toShown('a\r\nb\r\n')
    expect(fromShown(shape, 'a\nnew\nb\n')).toBe('a\r\nnew\r\nb\r\n')
  })
  it('in a mixed file the lines that were not touched keep their own', () => {
    const { shape } = toShown('a\r\nb\nc\r\nd\n')
    expect(fromShown(shape, 'a\nb\nCC\nd\n')).toBe('a\r\nb\nCC\r\nd\n')
  })
  it('text added after a last line with no break gets the ending of the file', () => {
    const { shape } = toShown('a\r\nb')
    expect(fromShown(shape, 'a\nb\nc')).toBe('a\r\nb\r\nc')
  })
  it('a file of one line gets a plain line break', () => {
    expect(fromShown(toShown('a').shape, 'a\nb')).toBe('a\nb')
  })
  it('an ending the text field put back is not written twice', () => {
    expect(fromShown(toShown('a\r\nb').shape, 'a\r\nbc')).toBe('a\r\nbc')
  })
})
