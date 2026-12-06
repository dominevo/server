import { describe, expect, it } from 'vitest'
import { PLACES_PAGE_PATH } from '../system-page-url'
import { buildNavSections, type NavTranslate } from '../nav-items'

const t: NavTranslate = (key: string, defaultValue?: string) => defaultValue ?? key

function paths(isAdmin: boolean): readonly string[] {
  return buildNavSections({ t, isAdmin }).flatMap((s) => s.items.map((i) => i.path))
}

describe('Places navigation entry', () => {
  it('is hidden from a non-admin and shown to an admin', () => {
    expect(paths(false)).not.toContain(PLACES_PAGE_PATH)
    expect(paths(true)).toContain(PLACES_PAGE_PATH)
  })
})
