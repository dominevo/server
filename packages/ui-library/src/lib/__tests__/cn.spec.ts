import { describe, expect, it } from 'vitest'
import { cn, FONT_SIZE_TOKENS } from '../cn'

describe('cn with the type scale', () => {
  it('keeps a type-scale size next to a text colour', () => {
    expect(cn('text-label', 'text-foreground-muted')).toBe('text-label text-foreground-muted')
    expect(cn('text-foreground-muted', 'text-body-lg')).toBe('text-foreground-muted text-body-lg')
  })

  it('lets a later size replace an earlier one, token or Tailwind', () => {
    expect(cn('text-label', 'text-title')).toBe('text-title')
    expect(cn('text-sm', 'text-caption')).toBe('text-caption')
  })

  it('knows every token', () => {
    for (const name of FONT_SIZE_TOKENS) {
      expect(cn(`text-${name}`, 'text-danger')).toBe(`text-${name} text-danger`)
    }
  })
})
