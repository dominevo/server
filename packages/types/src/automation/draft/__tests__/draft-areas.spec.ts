/** A draft names an area by id; the area includes its descendants; an unknown id fails (planning#961). */
import { describe, expect, it } from 'vitest'
import type { DraftSite } from '../draft-types.js'
import { validateDraft } from '../validate-draft.js'
import { caseEntity, edited, SITE } from './draft-fixtures.js'

const AREAS: DraftSite['areas'] = [
  { id: 'casa', path: 'Casa', parentId: null },
  { id: 'piano-terra', path: 'Casa › Piano terra', parentId: 'casa' },
  {
    id: 'salone',
    path: 'Casa › Piano terra › Salone',
    parentId: 'piano-terra',
  },
  { id: 'garage', path: 'Garage', parentId: null },
]
/** Luce Salone (id 1, a switch) sits in the grandchild area. */
const SITE_WITH_AREAS: DraftSite = {
  ...SITE,
  areas: AREAS,
  devices: SITE.devices.map((d) => ({
    ...d,
    areaId: d.id === 1 ? 'salone' : null,
  })),
}

function withTarget(areaId: string): unknown {
  return edited(caseEntity('automation', 'auto-02'), (r) => {
    r['actions'] = [
      {
        kind: 'command',
        target: { kind: 'domain', areaId },
        actionId: 'switch.on',
      },
    ]
  })
}

describe('a draft target by area id', () => {
  it('accepts a parent area whose grandchild holds a device that can do the action', () => {
    expect(validateDraft('automation', withTarget('casa'), SITE_WITH_AREAS).ok).toBe(true)
  })

  it('refuses an area id the site does not have', () => {
    const verdict = validateDraft('automation', withTarget('gone'), SITE_WITH_AREAS)
    expect(verdict.ok).toBe(false)
    if (!verdict.ok) expect(verdict.issues.join(' ')).toContain('no area has id "gone"')
  })

  it('refuses a sibling area with no device that can do the action', () => {
    const verdict = validateDraft('automation', withTarget('garage'), SITE_WITH_AREAS)
    expect(verdict.ok).toBe(false)
  })
})
