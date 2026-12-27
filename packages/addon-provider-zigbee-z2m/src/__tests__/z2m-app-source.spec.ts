import { AppDeclarationSchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { APP_ID, buildApp, PLUGIN_HOST_API } from '../app-source.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: PLUGIN_HOST_API,
  version: '1.0.0+abc',
}

describe('the Zigbee network app', () => {
  it('is an admin-only rn-plugin app of the hub, as a valid declaration', () => {
    const [app] = buildApp(ENTRY)
    expect(AppDeclarationSchema.parse(app)).toMatchObject({
      id: APP_ID,
      adminOnly: true,
      reach: { kind: 'hub' },
      entry: { kind: 'rn-plugin', hostApi: 13 },
    })
  })

  it('declares nothing while the plugin is not built, so a dev checkout keeps only the admin page', () => {
    expect(buildApp(null)).toEqual([])
  })
})
