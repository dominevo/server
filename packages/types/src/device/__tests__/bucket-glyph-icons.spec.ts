import { describe, expect, it } from 'vitest'
import { BUCKET_GLYPHS } from '../../notification/buckets.js'
import { canonicalIconKey } from '../icon-catalog.js'

describe('notification bucket glyphs', () => {
  it.each(BUCKET_GLYPHS)('%s resolves to a catalog icon', (glyph) => {
    expect(canonicalIconKey(glyph)).toBeDefined()
  })

  it('maps the two names the catalog lacks to their icons', () => {
    expect(canonicalIconKey('alarm')).toBe('siren')
    expect(canonicalIconKey('door')).toBe('door-closed')
    expect(canonicalIconKey('gear')).toBe('cog')
  })
})
