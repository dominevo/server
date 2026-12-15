import { describe, expect, it } from 'vitest'
import { parseLaunch } from '../nc-launch.js'
import { KIT_RESERVED_SECTION_ID, kitSectionId, NC_SECTIONS, ncSectionIdOf, sectionsFor } from '../nc-model.js'

describe('the section ids handed to the kit', () => {
  it('never include the id the viewer reserves for its own Settings entry', () => {
    const ids = sectionsFor('admin').map((s) => kitSectionId(s.id))
    expect(ids).not.toContain(KIT_RESERVED_SECTION_ID)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(NC_SECTIONS.length)
  })

  it('a launch with section=settings selects the Settings section through the mapped id', () => {
    const launch = parseLaunch({ section: 'settings' }, { role: 'user', phone: false })
    const initial = kitSectionId(launch.section ?? 'history')
    const offered = sectionsFor('user').map((s) => kitSectionId(s.id))
    expect(initial).not.toBe(KIT_RESERVED_SECTION_ID)
    expect(offered).toContain(initial)
    expect(ncSectionIdOf(initial)).toBe('settings')
  })

  it('maps back every offered id and refuses an unknown one', () => {
    for (const s of NC_SECTIONS) expect(ncSectionIdOf(kitSectionId(s.id))).toBe(s.id)
    expect(ncSectionIdOf('nope')).toBeNull()
  })
})
