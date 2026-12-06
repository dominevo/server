import { describe, expect, it } from 'vitest'
import type { AddonPageInfo } from '../../layouts/AddonPageLoader'
import { dockedPages, partitionAddonPages } from '../addon-page-sections'

function page(over: Partial<AddonPageInfo> & Pick<AddonPageInfo, 'id'>): AddonPageInfo {
  return {
    addonId: over.addonId ?? over.id,
    label: over.id,
    icon: 'puzzle',
    path: `/addon/${over.id}`,
    remoteName: `addon_${over.id}_page`,
    bundle: 'remoteEntry.js',
    bundleUrl: `/api/addon-pages/${over.id}/remoteEntry.js`,
    ...over,
  }
}

describe('partitionAddonPages', () => {
  it('docks the well-known ids into their groups and folds the legacy ids onto them', () => {
    const result = partitionAddonPages([
      page({ id: 'benchmark', section: 'cameras' }),
      page({ id: 'model-studio', section: 'detection' }),
      page({ id: 'matter', section: 'connections' }),
      page({ id: 'fleet', section: 'cluster' }),
      page({ id: 'admin-tool', section: 'administration' }),
      page({ id: 'plain-system', section: 'system' }),
    ])
    expect(result.known.get('cameras')?.map((p) => p.id)).toEqual(['benchmark', 'model-studio'])
    expect(result.known.get('connections')?.map((p) => p.id)).toEqual(['matter'])
    expect(result.known.get('system')?.map((p) => p.id)).toEqual([
      'fleet',
      'admin-tool',
      'plain-system',
    ])
    expect(result.custom).toEqual([])
    expect(result.ungrouped).toEqual([])
  })

  it('hands each built-in sidebar group exactly its own pages', () => {
    const parts = partitionAddonPages([
      page({ id: 'a', section: 'detection' }),
      page({ id: 'b', section: 'connections' }),
      page({ id: 'c', section: 'administration' }),
    ])
    expect(dockedPages(parts, 'cameras').map((p) => p.id)).toEqual(['a'])
    expect(dockedPages(parts, 'connections').map((p) => p.id)).toEqual(['b'])
    expect(dockedPages(parts, 'system').map((p) => p.id)).toEqual(['c'])
    expect(dockedPages(parts, 'top')).toEqual([])
  })

  it('creates custom sections (first sectionLabel wins, id fallback) in first-seen order', () => {
    const result = partitionAddonPages([
      page({ id: 'a', section: 'automation', sectionLabel: 'Automation' }),
      page({ id: 'b', section: 'automation', sectionLabel: 'Ignored Later Label' }),
      page({ id: 'c', section: 'tools' }),
    ])
    expect(result.custom.map((s) => ({ id: s.id, label: s.label, n: s.pages.length }))).toEqual([
      { id: 'automation', label: 'Automation', n: 2 },
      { id: 'tools', label: 'tools', n: 1 },
    ])
  })

  it('pages without a section (or blank) land in the legacy ungrouped bucket', () => {
    const result = partitionAddonPages([
      page({ id: 'plain' }),
      page({ id: 'blank', section: '  ' }),
    ])
    expect(result.ungrouped.map((p) => p.id)).toEqual(['plain', 'blank'])
    expect(result.known.size).toBe(0)
  })
})
