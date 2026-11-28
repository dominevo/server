import { describe, expect, it, vi } from 'vitest'
import { AppDeclarationSchema, type IAppSourceProvider } from '@dominevo/types'
import { createHomematicAppSourceProvider } from '../../../addon-provider-homematic/src/app-source'
import {
  aggregateApps,
  type AppSourceEntry,
} from '../../../system/src/builtins/apps-aggregator/aggregate-apps.js'

// planning#734: the Homematic CCU page is an admin-only app
// in the shell drawer. This is the real provider behind the aggregator.
const sources: readonly AppSourceEntry[] = [
  { id: 'provider-homematic', ...createHomematicAppSourceProvider() },
]
const logger = { warn: vi.fn() }

describe('admin-only addon page apps', () => {
  it('offers the page to an admin, as the addon page it is today', async () => {
    const out = await aggregateApps(sources, { isAdmin: true }, logger)
    expect(out.map((i) => i.app.id)).toEqual(['homematic-ccu'])
    expect(out.map((i) => i.app.entry)).toEqual([
      { kind: 'addon-page', pageId: 'homematic-ccu' },
    ])
    for (const info of out) {
      expect(AppDeclarationSchema.safeParse(info.app).success).toBe(true)
      expect(info.app.nav.flatMap((s) => s.items.map((n) => n.path))).toEqual([
        `/addon/${info.app.id}`,
      ])
    }
  })

  it('offers it to no non-admin user', async () => {
    const out = await aggregateApps(sources, { isAdmin: false }, logger)
    expect(out).toEqual([])
  })

  it('declares the page adminOnly at the source, so the filter has something to act on', async () => {
    for (const source of sources) {
      const provider: IAppSourceProvider = source
      for (const app of await provider.listApps()) expect(app.adminOnly).toBe(true)
    }
  })
})
