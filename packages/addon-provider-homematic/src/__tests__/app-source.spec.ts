import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { AppDeclarationSchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildHomematicApps, HOMEMATIC_APP_ID, PLUGIN_HOST_API } from '../app-source.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: PLUGIN_HOST_API,
  version: '1.0.0+abc',
}

describe('homematic app-source', () => {
  it('is an admin-only rn-plugin app of the hub, as a valid declaration, with the Homematic logo', () => {
    const [app] = buildHomematicApps(ENTRY)
    expect(AppDeclarationSchema.parse(app)).toMatchObject({
      id: HOMEMATIC_APP_ID,
      adminOnly: true,
      reach: { kind: 'hub' },
      entry: { kind: 'rn-plugin', hostApi: 13 },
    })
    expect(app?.icon.kind).toBe('image')
    if (app?.icon.kind !== 'image') return
    expect(existsSync(resolve(__dirname, '../../', app.icon.asset))).toBe(true)
  })

  it('declares nothing while the plugin is not built, so a dev checkout keeps only the admin page', () => {
    expect(buildHomematicApps(null)).toEqual([])
  })
})
