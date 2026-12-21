import { describe, expect, it } from 'vitest'
import { NOTIFICATION_GLYPHS } from '../../notification/face.js'
import { canonicalIconKey } from '../icon-catalog.js'

describe('notification glyphs', () => {
  it.each(NOTIFICATION_GLYPHS)('%s resolves to a catalog icon', (glyph) => {
    expect(canonicalIconKey(glyph)).toBeDefined()
  })

  it('maps the two names the catalog lacks to their icons', () => {
    expect(canonicalIconKey('alarm')).toBe('siren')
    expect(canonicalIconKey('door')).toBe('door-closed')
    expect(canonicalIconKey('gear')).toBe('cog')
  })
})
