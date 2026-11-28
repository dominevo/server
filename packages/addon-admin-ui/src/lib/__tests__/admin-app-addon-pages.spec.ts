import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema, type AddonPageInfo } from '@dominevo/types'
import { buildAdminApp } from '../../server/admin-app'
import { buildAdminNavManifest } from '../nav-data'

function entry(id: string, over: { section?: string; sectionLabel?: string } = {}): AddonPageInfo {
  return {
    addonId: id,
    bundleUrl: `/bundles/${id}.js`,
    page: {
      id,
      label: `Page ${id}`,
      icon: 'puzzle',
      path: `/addon/${id}`,
      remoteName: `addon_${id}_page`,
      bundle: 'remoteEntry.js',
      ...over,
    },
  }
}

describe('Admin app declaration with addon pages', () => {
  it('keeps the built-in nav byte for byte when there are no pages', () => {
    expect(buildAdminApp([]).nav).toEqual(buildAdminNavManifest())
    expect(buildAdminApp().nav).toEqual(buildAdminNavManifest())
  })

  it('lists every addon page under the sidebar grouping, at the sidebar route', () => {
    const app = buildAdminApp([
      entry('benchmark', { section: 'detection' }),
      entry('model-studio', { section: 'studio', sectionLabel: 'Studio' }),
      entry('loose'),
    ])
    expect(AppDeclarationSchema.safeParse(app).success).toBe(true)
    const detection = app.nav.find((s) => s.id === 'detection')
    expect(detection?.items.at(-1)).toMatchObject({
      path: '/addon/benchmark',
      icon: 'puzzle',
      label: { fallback: 'Page benchmark' },
    })
    const studio = app.nav.find((s) => s.id === 'addon-section:studio')
    expect(studio?.label?.fallback).toBe('Studio')
    expect(studio?.items.map((i) => i.path)).toEqual(['/addon/model-studio'])
    const loose = app.nav.find((s) => s.id === 'addon-pages')
    expect(loose?.items.map((i) => i.path)).toEqual(['/addon/loose'])
  })
})
