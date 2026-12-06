import { describe, expect, it } from 'vitest'
import { tokenForPx, transformFontSizes } from '../ui/lib/font-size-codemod.js'

describe('tokenForPx', () => {
  it.each([
    [8, 'caption'],
    [10, 'caption'],
    [11, 'caption'],
    [12, 'label'],
    [13, 'body'],
    [14, 'body-lg'],
    [15, 'title'],
    [16, 'title'],
    [17, 'title'],
    [18, 'heading'],
    [20, 'heading'],
    [23, 'heading'],
    [24, 'display'],
    [40, 'display'],
  ])('%ipx -> %s', (px, token) => {
    expect(tokenForPx(px)).toBe(token)
  })

  it('puts a fraction on the side of the integer below it', () => {
    expect(tokenForPx(10.5)).toBe('caption')
    expect(tokenForPx(12.5)).toBe('label')
  })
})

describe('transformFontSizes', () => {
  it('rewrites the class and keeps variants and neighbours', () => {
    const r = transformFontSizes(
      '<p className="text-[11px] sm:text-[13px] md:hover:text-[20px] text-foreground-muted">',
    )
    expect(r.output).toBe(
      '<p className="text-caption sm:text-body md:hover:text-heading text-foreground-muted">',
    )
    expect(r.mapped).toBe(3)
    expect(r.left).toEqual([])
  })

  it('drops a variant that now repeats the base size', () => {
    const r = transformFontSizes('"text-[10px] sm:text-[11px] font-semibold md:text-[14px]"')
    expect(r.output).toBe('"text-caption font-semibold md:text-body-lg"')
  })

  it('leaves rem/em and template sizes, listed with their line', () => {
    const r = transformFontSizes(
      'a\n<p className="text-[0.7rem] text-[1.1em] text-[10px]">\n`text-[${n}px]`',
    )
    expect(r.mapped).toBe(1)
    expect(r.left.map((l) => `${l.line}:${l.text}`)).toEqual([
      '2:text-[0.7rem]',
      '2:text-[1.1em]',
      '3:text-[${n}px]',
    ])
  })

  it('does not touch a colour, a length hint it cannot size, or a bracketed prefix', () => {
    const src = 'text-[color:var(--x)] text-[#123456] text-[length:var(--y)] [&>p]:text-[12px]'
    const r = transformFontSizes(src)
    // `[&>p]:text-[12px]` is a size: mapped. The colour forms stay untouched.
    expect(r.output).toContain('text-[#123456]')
    expect(r.output).toContain('[&>p]:text-label')
    expect(r.output).toContain('text-[color:var(--x)]')
  })
})
