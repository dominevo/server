import { describe, expect, it, vi } from 'vitest'
import { AppDeclarationSchema, type AppPluginEntry, type IAppSourceProvider } from '@dominevo/types'
import { buildHomematicApps } from '../../../addon-provider-homematic/src/app-source'
import {
  aggregateApps,
  type AppSourceEntry,
} from '../../../system/src/builtins/apps-aggregator/aggregate-apps.js'

// planning#734 / #909: the Homematic CCU is an admin-only app in the shell drawer, now the addon's own
// React Native plugin. These are the real declarations behind the aggregator.
const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  version: '0.0.0+test',
  hostApi: 13,
}
const sources: readonly AppSourceEntry[] = [
  { id: 'provider-homematic', listApps: async () => buildHomematicApps(ENTRY) },
]
const logger = { warn: vi.fn() }

describe('admin-only addon page apps', () => {
  it('offers the app to an admin, as the rn-plugin it is', async () => {
    const out = await aggregateApps(sources, { isAdmin: true }, logger)
    expect(out.map((i) => i.app.id)).toEqual(['homematic-ccu'])
    expect(out.map((i) => i.app.entry.kind)).toEqual(['rn-plugin'])
    for (const info of out) {
      expect(AppDeclarationSchema.safeParse(info.app).success).toBe(true)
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
