/**
 * The Areas page's two promises that a wrong tree would break silently: the parent
 * picker never offers a place that would make an area its own ancestor, and a
 * delete says what moves and where before the operator confirms.
 */
import type { Area } from '@dominevo/types'
import { selectRows } from '@dominevo/ui-library/testing'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { areaDeleteMessage, areaDeleteImpact, areaRows } from '../area-model'
import { AreaParentPicker } from '../AreaParentPicker'

const area = (id: string, name: string, parentId: string | null): Area => ({ id, name, parentId })

const AREAS: readonly Area[] = [
  area('casa', 'Casa', null),
  area('piano', 'Piano terra', 'casa'),
  area('cucina', 'Cucina', 'piano'),
  area('giardino', 'Giardino', null),
]

describe('AreaParentPicker', () => {
  const rowsFor = (areaId: string | null): readonly string[] => {
    render(
      <AreaParentPicker areas={AREAS} areaId={areaId} value={null} onChange={() => undefined} />,
    )
    return selectRows(screen.getByRole('combobox')).map((r) => r.label)
  }

  it('does not offer Casa itself or its descendants as a parent', () => {
    const labels = rowsFor('casa')
    expect(labels.some((l) => l.includes('Piano terra'))).toBe(false)
    expect(labels.some((l) => l.includes('Cucina'))).toBe(false)
    expect(labels).not.toContain('Casa')
    expect(labels).toContain('Giardino')
  })

  it('always offers the top level, first', () => {
    expect(rowsFor('casa')[0]).toMatch(/top level/i)
  })

  it('offers Casa and its path to a nested area, but not the area itself', () => {
    const labels = rowsFor('cucina')
    expect(labels).toContain('Casa / Piano terra')
    expect(labels).not.toContain('Casa / Piano terra / Cucina')
  })
})

describe('areaDeleteMessage', () => {
  it('names the moved areas, the moved devices and the parent that receives them', () => {
    const impact = areaDeleteImpact(
      AREAS,
      [{ areaId: 'piano' }, { areaId: 'piano' }, { areaId: 'cucina' }],
      'piano',
    )
    expect(impact).toEqual({ areas: 1, devices: 2, parentName: 'Casa' })
    const text = areaDeleteMessage(i18n.t.bind(i18n), 'Piano terra', impact)
    expect(text).toContain('Piano terra')
    expect(text).toContain('1 area')
    expect(text).toContain('2 devices')
    expect(text).toContain('Casa')
  })

  it('says top level when a root is deleted', () => {
    const impact = areaDeleteImpact(AREAS, [{ areaId: 'casa' }], 'casa')
    expect(impact.parentName).toBeNull()
    const text = areaDeleteMessage(i18n.t.bind(i18n), 'Casa', impact)
    expect(text).toMatch(/top level/i)
    expect(text).toMatch(/unassigned/i)
  })
})

describe('areaRows', () => {
  it('lists children under their parent and hides the children of a collapsed area', () => {
    const open = areaRows(AREAS, [], new Set())
    expect(open.map((r) => [r.area.id, r.depth])).toEqual([
      ['casa', 0],
      ['piano', 1],
      ['cucina', 2],
      ['giardino', 0],
    ])
    const collapsed = areaRows(AREAS, [], new Set(['casa']))
    expect(collapsed.map((r) => r.area.id)).toEqual(['casa', 'giardino'])
  })
})
