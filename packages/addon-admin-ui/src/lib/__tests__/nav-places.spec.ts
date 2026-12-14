import { describe, expect, it } from 'vitest'
import { SYSTEM_PAGE_PATH } from '../system-page-url'
import { buildNavSections, type NavTranslate } from '../nav-items'

const t: NavTranslate = (key: string, defaultValue?: string) => defaultValue ?? key

function items(isAdmin: boolean) {
  return buildNavSections({ t, isAdmin }).flatMap((s) => s.items)
}

describe('Places and Areas navigation', () => {
  it('have no entry of their own: they are tabs of Settings', () => {
    const paths = items(true).map((i) => i.path)
    expect(paths).not.toContain('/system/places')
    expect(paths).not.toContain('/system/areas')
  })

  it('stay searchable through the Settings entry, for an admin only', () => {
    const settings = items(true).find((i) => i.path === SYSTEM_PAGE_PATH)
    expect(settings?.keywords).toEqual(expect.arrayContaining(['Luoghi', 'Mappa', 'Posizioni']))
    expect(items(false).map((i) => i.path)).not.toContain(SYSTEM_PAGE_PATH)
  })
})
