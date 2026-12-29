import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DashboardContentSchema } from '../../packages/types/src/schemas/dashboard.js'
import { dashboardEntries } from '../design/catalogue/dashboard-entries.js'
import { catalogueHome, cataloguePages } from '../design/catalogue/dashboard-home.js'
import { readDashboardManifest } from '../design/catalogue/dashboard-manifest.js'
import { sampleOf } from '../design/catalogue/dashboard-samples.js'
import { itRealTree } from './lib/real-tree.js'

const ROOT = resolve(import.meta.dirname, '../..')
const entries = dashboardEntries(readDashboardManifest(ROOT))
const pages = cataloguePages(entries)

describe('the dashboard the pictures are taken from (planning#1716)', () => {
  it('has a sample for every entry', () => {
    const without = entries.filter(({ variant }) => sampleOf(variant) === null)
    expect(without.map(({ entry }) => entry.id)).toEqual([])
  })

  it('names the variant that has none', () => {
    const [first] = entries
    if (!first) throw new Error('no entries')
    const unknown = { ...first, variant: { ...first.variant, widget: 'new-widget', kind: null } }
    expect(sampleOf(unknown.variant)).toBeNull()
    expect(() => catalogueHome([unknown])).toThrow(first.entry.id)
  })

  it('shows every entry once, on the page of its widget', () => {
    const shown = pages.flatMap(({ placed }) => placed.map(({ entry }) => entry.entry.id))
    expect(shown.toSorted()).toEqual(entries.map(({ entry }) => entry.id).toSorted())
  })

  itRealTree('is a dashboard the hub would keep, with every widget in its own size', () => {
    const home = catalogueHome(entries)
    expect(DashboardContentSchema.safeParse(home).error).toBeUndefined()
    const sizes = new Map(
      home.pages
        .flatMap(({ layouts }) => layouts.desktop?.sections ?? [])
        .flatMap(({ widgets }) => widgets)
        .map(({ id, w, h }) => [id, `${w}x${h}`]),
    )
    for (const { widgetId, entry } of pages.flatMap(({ placed }) => placed)) {
      expect(sizes.get(widgetId)).toBe(entry.variant.size)
    }
  })

  itRealTree('shows a device of the kind the entry says', async () => {
    // Loaded here: the demo devices are the admin UI's, and a change there must not stop this file.
    const { STYLE_TILES } = await import(
      '../../packages/addon-admin-ui/src/dashboards/__fixtures__/demo-styles.js'
    )
    const { styleSubjectOf } = await import(
      '../../packages/addon-admin-ui/src/dashboards/widgets/style/style-subject.js'
    )
    const { CATALOGUE_TILES } = await import('../design/catalogue/dashboard-tiles.js')
    for (const { entry, variant } of entries) {
      const [device] = sampleOf(variant)?.devices ?? []
      const tile =
        CATALOGUE_TILES.get(device ?? 0) ??
        STYLE_TILES.find(({ authority }) => authority === device)
      // Drawn otherwise, and still an alarm.
      const kind = variant.kind === 'alarm-many-modes' ? 'alarm' : variant.kind
      if (kind === null || variant.state !== null || !tile) continue
      expect(`${entry.id}: ${styleSubjectOf(tile)}`).toBe(`${entry.id}: ${kind}`)
    }
  })
})
