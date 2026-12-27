import { describe, expect, it } from 'vitest'
import { checkIcon } from '../check.js'
import { assembleIcon, bodyGradient, ICON_PALETTE, ringBack, styleBlock } from '../kit.js'
import type { IconLook } from '../types.js'

const BODY = '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>'
const good = assembleIcon({ label: 'Sample', body: BODY })

function codes(svg: string, level: 'error' | 'warn', look?: IconLook): readonly string[] {
  return checkIcon(svg, look)
    .findings.filter((f) => f.level === level)
    .map((f) => f.code)
}

const frame = (inner: string, viewBox = '0 0 64 64'): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" aria-label="Sample">${inner}</svg>`

describe('check_icon, family look', () => {
  it('accepts an icon made from the kit', () => {
    expect(checkIcon(good)).toEqual({ ok: true, look: 'family', findings: [] })
  })

  it('refuses another frame', () => {
    expect(codes(good.replace('0 0 64 64', '0 0 24 24'), 'error')).toEqual(['frame'])
  })

  it('refuses a colour outside the palette, in either theme', () => {
    expect(codes(good.replace(BODY, `${BODY}<circle r="4" fill="#00ff00"/>`), 'error')).toEqual([
      'colour-outside-family',
    ])
    const darkOnly = good.replace(`.o{stroke:${ICON_PALETTE.stoneOnDark}}`, '.o{stroke:#00ff00}')
    expect(codes(darkOnly, 'error')).toContain('colour-outside-family')
  })

  it('refuses an icon whose body has no orange gradient', () => {
    const flat = good.replace('fill="url(#dg)"', `fill="${ICON_PALETTE.orange}"`)
    expect(codes(flat, 'error')).toEqual(['no-body-gradient'])
  })

  it('refuses stone that stays dark on the dark background', () => {
    expect(codes(good.replace(styleBlock(), ''), 'error')).toEqual(['no-dark-theme'])
  })

  it('warns when the ring is missing or never comes in front', () => {
    const bare = `<defs>${bodyGradient()}</defs>${BODY}`
    expect(codes(frame(bare), 'warn')).toEqual(['no-ring'])
    expect(codes(frame(styleBlock() + ringBack() + bare), 'warn')).toEqual(['ring-behind-only'])
  })

  it('warns about a line that fades at 40 px, through the scales around it', () => {
    const line = (width: number): string =>
      good.replace(BODY, `${BODY}<path d="M20 20 H40" stroke="#fafaf9" stroke-width="${width}"/>`)
    expect(codes(line(2), 'warn')).toEqual([])
    // 1.65 units, drawn inside the frame's .94 scale.
    expect(codes(line(1.65), 'warn')).toEqual(['thin-stroke'])
  })

  it('warns about a line painted with a gradient that fits its own box: a straight one vanishes', () => {
    const stem = '<path d="M32 27 V17" stroke="url(#dg)" stroke-width="4"/>'
    const parts = { label: 'Sample', body: BODY + stem }
    expect(codes(assembleIcon(parts), 'warn')).toEqual(['gradient-on-line'])
    expect(codes(assembleIcon({ ...parts, severalParts: true }), 'warn')).toEqual([])
  })
})

describe('check_icon, brand look', () => {
  const brand = frame('<path d="M4 4 H20 V20 Z" fill="#0559c9"/>', '0 0 24 24')

  it('keeps the family rules away from an outside brand', () => {
    expect(checkIcon(brand, 'brand')).toEqual({ ok: true, look: 'brand', findings: [] })
    expect(checkIcon(brand).ok).toBe(false)
  })

  it('still refuses unsafe content', () => {
    expect(checkIcon(brand.replace('<path', '<path onload="x"'), 'brand').ok).toBe(false)
  })

  it('warns, and does not refuse, when the brand colour is lost on one background', () => {
    const black = frame('<path d="M4 4 H20 V20 Z"/>', '0 0 24 24')
    expect(checkIcon(black, 'brand').ok).toBe(true)
    expect(codes(black, 'warn', 'brand')).toEqual(['lost-on-dark'])
    expect(codes(black.replace('<path', '<path fill="#ffffff"'), 'warn', 'brand')).toEqual([
      'lost-on-light',
    ])
  })
})
